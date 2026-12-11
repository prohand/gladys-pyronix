// -----------------------------------------------------------------------------
// Pyronix service: owns the sessions with the panel and mirrors the panel in
// Gladys (devices, states, scene events, connection status).
//
// Two connection modes (config `connection_mode`):
//   - on demand (default): a short session for every refresh (every
//     `poll_frequency` seconds) and for every command. The panel accepts ONE
//     remote session at a time: between two sessions the HomeControl app stays
//     usable;
//   - persistent: one permanent session, the panel pushes every change within
//     a second; the HomeControl app cannot log in meanwhile. Reconnects with a
//     back-off (5 s doubling up to 5 min).
//
// Every session and command runs one after the other (`exclusive`): the panel
// would refuse a second session anyway.
// -----------------------------------------------------------------------------

import { createHash } from 'node:crypto';
import { createLogger } from '@gladysassistant/integration-sdk';
import { CONNECTION_MODES, configProblems, isConfigured } from './config.js';
import {
  AREA_TYPE,
  OUTPUT_TYPE,
  buildDiscoveredDevices,
  buildStates,
  discoverySignature,
  routeDevice,
} from './devices/index.js';
import { AREA_FEATURES, areaIds, areaName } from './devices/area.js';
import { OUTPUT_FEATURES } from './devices/output.js';
import { connectionLostReason, errorMessage } from './messages.js';
import { PyronixClient } from './pyronix/client.js';
import { ERROR_CODES, PyronixError } from './pyronix/errors.js';
import { AREA_STATUS, areaStatusKey, INPUT_STATE, isArmed } from './pyronix/panelState.js';
import { WIDGET_KEYS } from './widgetKeys.js';

const logger = createLogger({ name: 'pyronix' });

// Scene trigger keys, as declared in the manifest `scene_triggers`. Scenes
// store them: never rename one.
export const SCENE_TRIGGERS = Object.freeze({
  ALARM_TRIGGERED: 'alarm_triggered',
  AREA_STATUS_CHANGED: 'area_status_changed',
  PANEL_FAULT: 'panel_fault',
  CONNECTION_LOST: 'connection_lost',
});

export const DEFAULT_OPTIONS = Object.freeze({
  // Right after a session ends, the cloud may answer "not polling" for about
  // 35 s: the CONNECTION is retried (never a command, it was not sent yet).
  notPollingRetries: 4,
  notPollingDelayMs: 10_000,
  reconnectMinMs: 5_000,
  reconnectMaxMs: 300_000,
  // On demand, a session that armed an area stays open through the exit
  // delay (at most this long) so the final state is read.
  settleMs: 60_000,
  // A status change caused by a command sent from Gladys fires no
  // `area_status_changed` event within this delay: a scene reacting to it
  // would loop through the integration.
  ownCommandMs: 120_000,
  // Re-send an unchanged state this often, so it stays recently dated.
  heartbeatMs: 30 * 60 * 1000,
});

export class PyronixService {
  /**
   * @param {object} gladys the SDK client (or the fake Gladys of the tests)
   * @param {object} [options] overrides of DEFAULT_OPTIONS, plus
   *   `createClient(options)` to inject a client (tests)
   */
  constructor(gladys, { createClient, ...options } = {}) {
    this.gladys = gladys;
    this.createClient = createClient ?? ((clientOptions) => new PyronixClient(clientOptions));
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.config = null;
    this.state = null;
    this.previous = null;
    this.signature = null;
    this.status = { connected: false, error: null, lastUpdate: null };
    this.queue = Promise.resolve();
    this.publishChain = Promise.resolve();
    this.generation = 0;
    this.running = false;
    this.client = null;
    this.loop = null;
    this.sleepers = new Set();
    this.sessions = new Set();
    this.ownCommands = new Map();
  }

  // --- Lifecycle ---------------------------------------------------------------

  /**
   * (Re)start with a configuration. Called again with the same one (Gladys
   * reconnection), it keeps the session and only re-publishes everything.
   */
  async start(config) {
    if (this.running && JSON.stringify(config) === JSON.stringify(this.config)) {
      await this.republish();
      return;
    }
    await this.stop();
    this.config = config;
    this.state = null;
    this.previous = null;
    this.signature = null;
    this.status = { connected: false, error: null, lastUpdate: null };
    if (!isConfigured(config)) {
      await this.reportStatus(false, errorMessage({ code: ERROR_CODES.NOT_CONFIGURED }));
      return;
    }
    const problems = configProblems(config);
    if (problems.length > 0) {
      logger.warn(`Invalid configuration: ${problems.join('; ')}`);
      await this.reportStatus(false, errorMessage({ code: ERROR_CODES.INVALID_CONFIG }));
      return;
    }
    this.running = true;
    const generation = this.generation;
    logger.info(`Starting in ${config.connection_mode} mode`);
    this.loop =
      config.connection_mode === CONNECTION_MODES.PERSISTENT
        ? this.runPersistent(generation)
        : this.runOnDemand(generation);
  }

  /** Stop the loops and close the open session (goodbye to the panel). */
  async stop() {
    this.running = false;
    this.generation += 1;
    for (const sleeper of this.sleepers) {
      clearTimeout(sleeper.timer);
      sleeper.resolve();
    }
    this.sleepers.clear();
    this.client = null;
    // Close every session now, even one lingering through an exit delay or
    // still connecting: the container has a few seconds to stop.
    await Promise.all([...this.sessions].map((client) => client.close()));
    await this.loop;
    this.loop = null;
  }

  isCurrent(generation) {
    return this.running && generation === this.generation;
  }

  sleep(ms) {
    return new Promise((resolve) => {
      const sleeper = { resolve };
      sleeper.timer = setTimeout(() => {
        this.sleepers.delete(sleeper);
        resolve();
      }, ms);
      sleeper.timer.unref?.();
      this.sleepers.add(sleeper);
    });
  }

  async runOnDemand(generation) {
    while (this.isCurrent(generation)) {
      try {
        await this.refresh();
      } catch {
        // Already reported (connection status, logs).
      }
      if (!this.isCurrent(generation)) {
        break;
      }
      await this.sleep(this.config.poll_frequency * 1000);
    }
  }

  async runPersistent(generation) {
    let delay = this.options.reconnectMinMs;
    while (this.isCurrent(generation)) {
      try {
        const client = await this.openClient();
        if (!this.isCurrent(generation)) {
          await client.close();
          break;
        }
        this.client = client;
        delay = this.options.reconnectMinMs;
        const error = await client.closed;
        if (this.client === client) {
          this.client = null;
        }
        if (error && this.isCurrent(generation)) {
          await this.reportFailure(error);
        }
      } catch {
        // Already reported by openClient.
      }
      if (!this.isCurrent(generation)) {
        break;
      }
      await this.sleep(delay);
      delay = Math.min(delay * 2, this.options.reconnectMaxMs);
    }
  }

  // --- Sessions ----------------------------------------------------------------

  /** Stable client id: the cloud lists the client under it, and an installer may approve it once. */
  deviceId() {
    return createHash('sha256')
      .update(`${this.gladys.externalId('client')}:${this.config.panel_id}`)
      .digest('hex')
      .slice(0, 16);
  }

  clientOptions() {
    return {
      identity: {
        appUser: this.config.device_name,
        panelId: this.config.panel_id,
        appPassword: this.config.app_password,
        deviceId: this.deviceId(),
        pushId: 'gladys-pyronix',
        systemName: this.config.device_name,
      },
      userCode: this.config.user_code,
    };
  }

  requireReady() {
    if (!this.config || !isConfigured(this.config)) {
      throw new PyronixError(ERROR_CODES.NOT_CONFIGURED, 'the integration is not configured');
    }
    if (configProblems(this.config).length > 0) {
      throw new PyronixError(ERROR_CODES.INVALID_CONFIG, 'the configuration is invalid');
    }
  }

  /** Open a session, retrying while the cloud says the panel is not polling. */
  async openClient() {
    for (let attempt = 0; ; attempt += 1) {
      const client = this.createClient(this.clientOptions());
      client.on('update', (state) => this.onUpdate(state));
      this.sessions.add(client);
      client.closed.then(() => this.sessions.delete(client));
      try {
        await client.connect();
        await this.reportConnected();
        this.onUpdate(client.state);
        return client;
      } catch (err) {
        await client.close();
        if (!this.running) {
          // Closed by stop(): nothing to report.
          throw err;
        }
        if (
          err.code === ERROR_CODES.PANEL_OFFLINE &&
          attempt < this.options.notPollingRetries &&
          this.running
        ) {
          logger.info('The cloud says the panel is not polling: retrying shortly');
          await this.sleep(this.options.notPollingDelayMs);
          continue;
        }
        await this.reportFailure(err);
        throw err;
      }
    }
  }

  /** Run tasks one after the other, whatever their outcome. */
  exclusive(task) {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => {});
    return run;
  }

  /**
   * Run `work(client, linger)` with a session: the open one in persistent
   * mode, a new one closed afterwards on demand. `linger(promise)` keeps an
   * on-demand session open until `promise` settles, after `work` resolved.
   */
  withSession(work) {
    try {
      this.requireReady();
    } catch (err) {
      return Promise.reject(err);
    }
    return new Promise((resolve, reject) => {
      this.exclusive(async () => {
        const persistent = this.config.connection_mode === CONNECTION_MODES.PERSISTENT;
        let client = null;
        let lingering = null;
        try {
          if (persistent) {
            client = this.client;
            if (!client?.connected) {
              throw new PyronixError(
                ERROR_CODES.NOT_CONNECTED,
                'the session with the panel is not open yet',
              );
            }
          } else {
            client = await this.openClient();
          }
          resolve(
            await work(client, (promise) => {
              lingering = promise;
            }),
          );
          if (lingering && !persistent) {
            await lingering;
          }
        } catch (err) {
          reject(err);
        } finally {
          if (!persistent && client) {
            await client.close();
          }
        }
      });
    });
  }

  // --- Commands ----------------------------------------------------------------

  /** Read the panel now (a session on demand; the live state in persistent mode). */
  refresh() {
    return this.withSession(async (client) => client.state);
  }

  /** Arm (set) one area. Resolves `{ status, armed }` once the panel confirmed. */
  arm(areaId, { force } = {}) {
    const forced = force ?? this.config?.force_arm ?? false;
    return this.withSession(async (client, linger) => {
      logger.info(`Arming area ${areaId}${forced ? ' (forced)' : ''}`);
      this.markOwnCommand(areaId);
      const [result] = await client.setAreas([areaId], { force: forced });
      if (result.status === AREA_STATUS.SETTING) {
        linger(client.waitUntilSettled([areaId], this.options.settleMs));
      }
      return { status: areaStatusKey(result.status), armed: true };
    });
  }

  /** Disarm (unset) one area. Resolves `{ status, disarmed }` once confirmed. */
  disarm(areaId) {
    return this.withSession(async (client) => {
      logger.info(`Disarming area ${areaId}`);
      this.markOwnCommand(areaId);
      const [result] = await client.unsetAreas([areaId]);
      return { status: areaStatusKey(result.status), disarmed: true };
    });
  }

  /** Switch a user output on or off. */
  setOutput(outputId, on) {
    return this.withSession(async (client) => {
      logger.info(`Switching output ${outputId} ${on ? 'on' : 'off'}`);
      return client.operateOutput(outputId, on);
    });
  }

  markOwnCommand(areaId) {
    this.ownCommands.set(areaId, Date.now() + this.options.ownCommandMs);
  }

  isOwnCommand(areaId) {
    const until = this.ownCommands.get(areaId);
    if (until === undefined) {
      return false;
    }
    if (until < Date.now()) {
      this.ownCommands.delete(areaId);
      return false;
    }
    return true;
  }

  /** A Gladys command on a device feature (onSetValue). */
  async setValue(device, feature, value) {
    const route = this.config ? routeDevice(this.gladys, this.config, device.external_id) : null;
    if (!route) {
      throw new Error(`Unknown device ${device.external_id}`);
    }
    try {
      if (route.type === AREA_TYPE && feature.external_id.endsWith(`:${AREA_FEATURES.ARMED}`)) {
        await (Number(value) === 1 ? this.arm(route.id) : this.disarm(route.id));
        return;
      }
      if (route.type === OUTPUT_TYPE && feature.external_id.endsWith(`:${OUTPUT_FEATURES.ON}`)) {
        await this.setOutput(route.id, Number(value) === 1);
        return;
      }
    } catch (err) {
      // The dashboard may show the requested value: put the real one back.
      await this.republishStates().catch(() => {});
      throw err;
    }
    throw new Error(`The feature ${feature.external_id} cannot be controlled`);
  }

  /** Route a scene/widget `area` field (a device external_id) to an area number. */
  areaIdOf(externalId) {
    const route = this.config ? routeDevice(this.gladys, this.config, externalId) : null;
    if (route?.type !== AREA_TYPE) {
      throw new PyronixError(ERROR_CODES.UNKNOWN_AREA, 'the chosen device is not a Pyronix area');
    }
    return route.id;
  }

  // --- Publication -------------------------------------------------------------

  onUpdate(state) {
    this.state = state;
    this.status.lastUpdate = new Date();
    this.publishChain = this.publishChain
      .then(() => this.publish(state))
      .catch((err) => logger.error(`Publication to Gladys failed: ${err.message}`));
    return this.publishChain;
  }

  async publish(state) {
    const signature = discoverySignature(this.gladys, this.config, state);
    if (signature !== this.signature) {
      await this.gladys.publishDiscoveredDevices(
        buildDiscoveredDevices(this.gladys, this.config, state),
      );
      this.signature = signature;
    }
    await this.gladys.publishChangedStates(buildStates(this.gladys, this.config, state), {
      heartbeat: this.options.heartbeatMs,
    });
    const previous = this.previous;
    this.previous = state.clone();
    if (previous) {
      await this.fireSceneEvents(previous, state);
    }
    this.refreshWidgets();
  }

  /** Publish the devices and every state again (Gladys reconnection, scan). */
  async republish() {
    this.signature = null;
    if (this.state) {
      this.gladys.forgetPublishedStates();
      await this.onUpdate(this.state);
    }
    if (this.status.connected) {
      await this.reportStatus(true);
    } else if (this.status.error) {
      await this.reportStatus(false, errorMessage({ code: this.status.error }));
    }
  }

  /** Publish every state again (a device was just created, a command failed). */
  async republishStates() {
    if (!this.state) {
      return;
    }
    this.gladys.forgetPublishedStates();
    await this.gladys.publishChangedStates(buildStates(this.gladys, this.config, this.state), {
      heartbeat: this.options.heartbeatMs,
    });
  }

  async publishEvent(key, data) {
    try {
      await this.gladys.publishSceneEvent(key, data);
    } catch (err) {
      logger.warn(`Scene event ${key} refused: ${err.message}`);
    }
  }

  async fireSceneEvents(previous, state) {
    for (const area of state.visibleAreas()) {
      const before = previous.areas.get(area.id);
      if (!before || before.status === area.status || area.status === null) {
        continue;
      }
      const common = {
        area: areaIds(this.gladys, this.config, area.id).device,
        area_name: areaName(area),
        area_letter: area.letter,
      };
      if (area.status === AREA_STATUS.ALARMED) {
        await this.publishEvent(SCENE_TRIGGERS.ALARM_TRIGGERED, common);
      }
      if (!this.isOwnCommand(area.id)) {
        const last = isArmed(area.status) ? area.lastSet : area.lastUnset;
        await this.publishEvent(SCENE_TRIGGERS.AREA_STATUS_CHANGED, {
          ...common,
          status: areaStatusKey(area.status),
          previous_status: areaStatusKey(before.status),
          user: last?.user ?? '',
        });
      }
    }
    const known = new Set(previous.faults.map((fault) => fault.text));
    for (const fault of state.faults) {
      if (!known.has(fault.text)) {
        await this.publishEvent(SCENE_TRIGGERS.PANEL_FAULT, {
          fault: fault.text,
          fault_count: state.faults.length,
        });
      }
    }
  }

  async reportStatus(connected, message) {
    try {
      await this.gladys.setConnectionStatus(connected, message);
    } catch (err) {
      logger.warn(`Connection status not published: ${err.message}`);
    }
    this.refreshWidgets();
  }

  async reportConnected() {
    const changed = !this.status.connected;
    this.status.connected = true;
    this.status.error = null;
    if (changed) {
      logger.info('Connected to the panel through Pyronix Cloud');
      await this.reportStatus(true);
    }
  }

  async reportFailure(error) {
    logger.warn(`Pyronix session failed (${error.code ?? 'error'}): ${error.message}`);
    const wasConnected = this.status.connected;
    const changed = wasConnected || this.status.error !== error.code;
    this.status.connected = false;
    this.status.error = error.code ?? ERROR_CODES.PROTOCOL;
    if (changed) {
      await this.reportStatus(false, errorMessage(error));
    }
    if (wasConnected) {
      await this.publishEvent(SCENE_TRIGGERS.CONNECTION_LOST, {
        reason: connectionLostReason(error),
      });
    }
  }

  refreshWidgets() {
    for (const key of WIDGET_KEYS) {
      this.gladys.requestWidgetRefresh(key);
    }
  }

  /** What the dashboard widget shows. */
  summary() {
    const state = this.state;
    const areas = state ? state.visibleAreas().sort((a, b) => a.id - b.id) : [];
    return {
      configured: Boolean(this.config && isConfigured(this.config)),
      connected: this.status.connected,
      error: this.status.error,
      lastUpdate: this.status.lastUpdate,
      hasData: Boolean(state),
      areas: areas.map((area) => ({
        id: area.id,
        name: areaName(area),
        status: areaStatusKey(area.status),
        armed: isArmed(area.status),
      })),
      openInputs: state
        ? [...state.inputs.values()].filter((i) => i.state === INPUT_STATE.OPEN).length
        : 0,
      faults: state ? state.faults.length : 0,
    };
  }
}
