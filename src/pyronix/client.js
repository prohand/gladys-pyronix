// -----------------------------------------------------------------------------
// Pyronix cloud client: one WebSocket session to the panel through PyronixCloud.
//
// `connect()` opens the session and resolves once the login dump is complete;
// then the panel pushes every change, emitted as `update`. Commands (set,
// unset, outputs) resolve once the panel CONFIRMS them through a pushed state,
// never on a mere send: a timeout does not prove a command failed, and no
// command is ever repeated automatically.
//
// The panel accepts one remote session at a time: while this client is
// connected, the HomeControl app cannot log in. Always `close()`.
// -----------------------------------------------------------------------------

import { EventEmitter } from 'node:events';
import { LIVE_URL, validateIdentity } from './cloud.js';
import { operateOutput, setAreas, unsetAreas } from './commands.js';
import { ERROR_CODES, PyronixError } from './errors.js';
import { AREA_STATUS, PanelState } from './panelState.js';
import { ProtocolSession, STAGES } from './session.js';

export const DEFAULT_TIMEOUTS = Object.freeze({
  // From the WebSocket opening to the end of the login dump.
  connect: 30_000,
  // Once in data mode, how long to wait for the `user` document closing the
  // dump before settling for what arrived (at least the areas).
  dump: 10_000,
  // A set or unset not confirmed by the panel within this delay is reported
  // as uncertain.
  confirm: 25_000,
  // An output command without a pushed output state.
  output: 10_000,
  // No message at all (the cloud heartbeat comes every ~51 s): dead session.
  silence: 130_000,
});

// Statuses that confirm a set: the area left the unset state.
const SET_CONFIRMED = new Set([AREA_STATUS.SETTING, AREA_STATUS.SET, AREA_STATUS.ALARMED]);
// Statuses refusing a set without force: refused before sending.
const NOT_READY = new Set([AREA_STATUS.CANNOT_SET, AREA_STATUS.CAN_OVERRIDE]);
// Statuses a panel pushes when it refuses a set.
const REFUSED = new Set([...NOT_READY, AREA_STATUS.SET_CANCELLED]);
// A forced set overrides "can override" itself.
const FORCE_REFUSED = new Set([AREA_STATUS.CANNOT_SET, AREA_STATUS.SET_CANCELLED]);

/** Adapter over the global WebSocket of Node 22+ (no dependency). */
export function openWebSocket(url) {
  const ws = new WebSocket(url);
  ws.binaryType = 'arraybuffer';
  const socket = {
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    send: (text) => ws.send(text),
    close: () => {
      try {
        ws.close(1000, 'User disconnect');
      } catch {
        // Already closed.
      }
    },
  };
  ws.addEventListener('open', () => socket.onopen?.());
  ws.addEventListener('message', (event) =>
    socket.onmessage?.(typeof event.data === 'string' ? event.data : Buffer.from(event.data)),
  );
  ws.addEventListener('close', (event) => socket.onclose?.(event.code));
  ws.addEventListener('error', () => socket.onerror?.(new Error('WebSocket error')));
  return socket;
}

function refusedSetError(area) {
  const faults = area.faults.length > 0 ? `: ${area.faults.join(', ')}` : '';
  return new PyronixError(
    ERROR_CODES.SET_REFUSED,
    `area ${area.letter} (${area.name}) cannot be set${faults}`,
    { area: area.id, faults: area.faults },
  );
}

export class PyronixClient extends EventEmitter {
  /**
   * @param {object} options
   * @param {object} options.identity { appUser, panelId, appPassword, deviceId, pushId, systemName }
   * @param {string} options.userCode keypad user code
   * @param {string} [options.url] cloud relay URL
   * @param {Function} [options.openSocket] socket factory (tests)
   * @param {object} [options.timeouts] overrides of DEFAULT_TIMEOUTS
   * @param {Function} [options.keyPairFactory] ECDH key pair factory (tests)
   */
  constructor({
    identity,
    userCode,
    url = LIVE_URL,
    openSocket = openWebSocket,
    timeouts,
    keyPairFactory,
  }) {
    super();
    validateIdentity(identity);
    this.identity = identity;
    this.userCode = userCode;
    this.url = url;
    this.openSocket = openSocket;
    this.timeouts = { ...DEFAULT_TIMEOUTS, ...timeouts };
    this.keyPairFactory = keyPairFactory;
    this.state = new PanelState();
    this.session = null;
    this.socket = null;
    this.waiters = new Set();
    this.timers = new Set();
    this.ended = false;
    this.ready = false;
    this.closing = false;
    this.closedPromise = new Promise((resolve) => {
      this.resolveClosed = resolve;
    });
  }

  /** Whether the session is in data mode with its dump read. */
  get connected() {
    return this.ready && !this.ended;
  }

  /** Resolves when the session ends: `null` after close(), the error otherwise. */
  get closed() {
    return this.closedPromise;
  }

  /** Open the session; resolves the panel state once the login dump is read. */
  connect() {
    if (this.session) {
      return Promise.reject(new Error('the client is single-use: create another one'));
    }
    const options = this.keyPairFactory ? { keyPairFactory: this.keyPairFactory } : {};
    this.session = new ProtocolSession(this.identity, this.userCode, options);
    const connected = this.waitFor(
      () => (this.ready ? this.state : undefined),
      this.timeouts.connect,
      () => new PyronixError(ERROR_CODES.TIMEOUT, 'the panel did not answer in time'),
    );
    try {
      this.socket = this.openSocket(this.url);
    } catch (err) {
      this.end(
        new PyronixError(ERROR_CODES.NETWORK, `cannot open the cloud connection: ${err.message}`),
      );
      return connected;
    }
    this.socket.onopen = () => this.handle(() => this.session.start());
    this.socket.onmessage = (message) => this.handle(() => this.session.receive(message));
    this.socket.onerror = (err) =>
      this.end(new PyronixError(ERROR_CODES.NETWORK, `cloud connection error: ${err.message}`));
    this.socket.onclose = () =>
      this.end(
        this.closing
          ? null
          : new PyronixError(ERROR_CODES.NETWORK, 'the cloud closed the connection'),
      );
    this.armSilenceTimer();
    // A failed connection never leaves a half-open session behind.
    return connected.catch((err) => {
      this.end(err);
      throw err;
    });
  }

  /**
   * Arm (set) areas. Refused before sending when the user may not set one of
   * them or, without `force`, when one is not ready (an input open). Resolves
   * once every area reports setting, set or alarmed.
   */
  async setAreas(areaIds, { force = false } = {}) {
    this.requireConnected();
    for (const id of areaIds) {
      const area = this.state.areas.get(id);
      if (!area) {
        throw new PyronixError(ERROR_CODES.UNKNOWN_AREA, `unknown area ${id}`);
      }
      if (!this.state.canSet(id)) {
        throw new PyronixError(
          ERROR_CODES.NOT_PERMITTED,
          `the user may not set area ${area.letter}`,
        );
      }
      if (!force && NOT_READY.has(area.status)) {
        throw refusedSetError(area);
      }
    }
    const before = this.state.clone();
    const refused = force ? FORCE_REFUSED : REFUSED;
    this.send(setAreas(areaIds, { force }));
    return this.waitFor(
      () => {
        for (const id of areaIds) {
          const area = this.state.areas.get(id);
          // A refusal already shown before the command is not new.
          if (refused.has(area.status) && before.areas.get(id)?.status !== area.status) {
            throw refusedSetError(area);
          }
        }
        return areaIds.every((id) => SET_CONFIRMED.has(this.state.areas.get(id).status))
          ? this.areaStatuses(areaIds)
          : undefined;
      },
      this.timeouts.confirm,
      () =>
        new PyronixError(
          ERROR_CODES.TIMEOUT,
          'the panel did not confirm the set: check it before trying again',
        ),
    );
  }

  /** Disarm (unset) areas; resolves once every area reports unset. */
  async unsetAreas(areaIds) {
    this.requireConnected();
    for (const id of areaIds) {
      const area = this.state.areas.get(id);
      if (!area) {
        throw new PyronixError(ERROR_CODES.UNKNOWN_AREA, `unknown area ${id}`);
      }
      if (!this.state.canUnset(id)) {
        throw new PyronixError(
          ERROR_CODES.NOT_PERMITTED,
          `the user may not unset area ${area.letter}`,
        );
      }
    }
    this.send(unsetAreas(areaIds));
    return this.waitFor(
      () =>
        areaIds.every((id) => this.state.areas.get(id).status === AREA_STATUS.UNSET)
          ? this.areaStatuses(areaIds)
          : undefined,
      this.timeouts.confirm,
      () =>
        new PyronixError(
          ERROR_CODES.TIMEOUT,
          'the panel did not confirm the unset: check it before trying again',
        ),
    );
  }

  /**
   * Switch a user output. Resolves `{ confirmed }`: an output the panel does
   * not report back (a pulsed one) stays unconfirmed, it is not an error.
   */
  async operateOutput(outputId, on) {
    this.requireConnected();
    this.send(operateOutput(outputId, on));
    try {
      await this.waitFor(
        () => (this.state.outputs.get(outputId)?.on === on ? true : undefined),
        this.timeouts.output,
        () => new PyronixError(ERROR_CODES.TIMEOUT, 'output not confirmed'),
      );
      return { confirmed: true };
    } catch (err) {
      if (err.code === ERROR_CODES.TIMEOUT && this.connected) {
        return { confirmed: false };
      }
      throw err;
    }
  }

  /**
   * Wait while one of the areas runs its exit delay (setting), so the state
   * read before closing is the final one. Never rejects.
   */
  async waitUntilSettled(areaIds, timeoutMs) {
    try {
      await this.waitFor(
        () =>
          areaIds.every((id) => this.state.areas.get(id)?.status !== AREA_STATUS.SETTING)
            ? true
            : undefined,
        timeoutMs,
        () => new PyronixError(ERROR_CODES.TIMEOUT, 'still setting'),
      );
    } catch {
      // Still setting, or the session ended: the next read tells.
    }
  }

  /** Say goodbye to the panel and close the WebSocket. Idempotent. */
  async close() {
    if (this.ended) {
      return;
    }
    this.closing = true;
    if (this.session && this.socket) {
      for (const message of this.session.close().outbound) {
        try {
          this.socket.send(message);
        } catch {
          // The socket is already gone.
        }
      }
      this.socket.close();
    }
    this.end(null);
  }

  // --- Internals ---------------------------------------------------------------

  areaStatuses(areaIds) {
    return areaIds.map((id) => ({ id, status: this.state.areas.get(id).status }));
  }

  requireConnected() {
    if (!this.connected) {
      throw new PyronixError(ERROR_CODES.NOT_CONNECTED, 'no session with the panel');
    }
  }

  send(payload) {
    this.handle(() => this.session.sendCommand(payload));
  }

  // Run one session step: send its messages, apply its events, end the
  // session on a protocol error.
  handle(step) {
    if (this.ended) {
      return;
    }
    let output;
    try {
      output = step();
    } catch (err) {
      this.end(
        err instanceof PyronixError ? err : new PyronixError(ERROR_CODES.PROTOCOL, err.message),
      );
      return;
    }
    this.armSilenceTimer();
    for (const message of output.outbound) {
      this.socket.send(message);
    }
    for (const event of output.events) {
      this.onEvent(event);
    }
    this.checkWaiters();
  }

  onEvent(event) {
    if (event.type === 'stage' && event.stage === STAGES.READY) {
      // Settle for a partial dump if the closing `user` document never comes.
      this.startTimer(this.timeouts.dump, () => {
        if (!this.ready && this.state.areas.size > 0) {
          this.ready = true;
          this.checkWaiters();
        }
      });
    } else if (event.type === 'document') {
      const change = this.state.apply(event.document);
      if (change) {
        if (!this.ready && this.state.dumpComplete) {
          this.ready = true;
        }
        if (this.ready) {
          this.emit('update', this.state, change);
        }
      }
    } else if (event.type === 'ended') {
      this.end(new PyronixError(ERROR_CODES.NETWORK, 'the panel ended the session'));
    }
  }

  armSilenceTimer() {
    if (this.silenceTimer) {
      clearTimeout(this.silenceTimer);
      this.timers.delete(this.silenceTimer);
    }
    this.silenceTimer = this.startTimer(this.timeouts.silence, () =>
      this.end(new PyronixError(ERROR_CODES.TIMEOUT, 'no message from the cloud')),
    );
  }

  // Not unref'd: someone awaits each of these timers (a command confirmation,
  // the connect, the silence watchdog behind `closed`). Unref'd, an awaited
  // timeout would never fire when nothing else holds the event loop, leaving
  // the promise pending forever. They are bounded and end() clears them all.
  startTimer(ms, callback) {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      callback();
    }, ms);
    this.timers.add(timer);
    return timer;
  }

  /**
   * Resolve with the first defined value of `check` (re-run after every
   * message), reject with what it throws, the session error or `timeoutError()`.
   */
  waitFor(check, timeoutMs, timeoutError) {
    return new Promise((resolve, reject) => {
      const waiter = { check, resolve, reject };
      waiter.timer = this.startTimer(timeoutMs, () => {
        this.waiters.delete(waiter);
        reject(timeoutError());
      });
      this.waiters.add(waiter);
      if (this.ended) {
        this.settle(waiter, this.endError);
      } else {
        this.checkWaiters();
      }
    });
  }

  settle(waiter, error, value) {
    this.waiters.delete(waiter);
    clearTimeout(waiter.timer);
    this.timers.delete(waiter.timer);
    if (error) {
      waiter.reject(error);
    } else {
      waiter.resolve(value);
    }
  }

  checkWaiters() {
    for (const waiter of [...this.waiters]) {
      try {
        const value = waiter.check();
        if (value !== undefined) {
          this.settle(waiter, null, value);
        }
      } catch (err) {
        this.settle(waiter, err);
      }
    }
  }

  end(error) {
    if (this.ended) {
      return;
    }
    this.ended = true;
    this.endError = error ?? new PyronixError(ERROR_CODES.NOT_CONNECTED, 'the session is closed');
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();
    for (const waiter of [...this.waiters]) {
      this.settle(waiter, this.endError);
    }
    if (error && this.socket) {
      if (this.session) {
        try {
          for (const message of this.session.close().outbound) {
            this.socket.send(message);
          }
        } catch {
          // Best effort: the socket may already be gone.
        }
      }
      this.socket.close();
    }
    this.resolveClosed(error);
    this.emit('closed', error);
  }
}
