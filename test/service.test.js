// The service against the SDK's fake Gladys and the fake panel: devices and
// states mirrored into Gladys, commands, scene events, connection status,
// both connection modes.

import './helpers/quiet.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { areaIds } from '../src/devices/area.js';
import { inputIds } from '../src/devices/input.js';
import { outputIds } from '../src/devices/output.js';
import { panelIds } from '../src/devices/panel.js';
import { ERROR_CODES } from '../src/pyronix/errors.js';
import { SCENE_TRIGGERS } from '../src/service.js';
import { createService, testConfig, until } from './helpers/setup.js';

async function startedService({ config, ...rest } = {}) {
  const setup = createService(rest);
  const cfg = testConfig(config);
  await setup.service.start(cfg);
  await until(() => setup.service.state);
  await setup.service.publishChain;
  return { ...setup, config: cfg };
}

test('the first read publishes every device and its states', async () => {
  const { gladys, service, config, cloud } = await startedService();
  try {
    const names = gladys.fake.discoveredDevices.map((device) => device.name);
    assert.deepEqual(names, [
      'Pyronix Maison',
      'Pyronix House (A)',
      'Pyronix Garage (B)',
      'Front Door',
      'Lounge PIR',
      'Hall Smoke',
      'Garage Door',
    ]);
    const area = areaIds(gladys, config, 0);
    assert.equal(gladys.fake.lastState(area.feature('armed')), 0);
    assert.deepEqual(
      gladys.fake.states.find((s) => s.device_feature_external_id === area.feature('status')).text,
      'Disarmed',
    );
    assert.equal(gladys.fake.lastState(inputIds(gladys, config, 0).feature('open')), 0);
    assert.equal(gladys.fake.lastState(outputIds(gladys, config, 1).feature('on')), 0);
    assert.equal(
      gladys.fake.states.find(
        (s) => s.device_feature_external_id === panelIds(gladys, config).feature('faults'),
      ).text,
      'None',
    );
    assert.equal(gladys.fake.connectionStatus.connected, true);
    await until(() => cloud.open.length === 0);
    assert.equal(cloud.last.goodbye, 'E', 'on demand, the session is closed after the read');
  } finally {
    await service.stop();
  }
});

test('the client is identified by a stable device id and the configured name', async () => {
  const { service, cloud } = await startedService({ config: { device_name: 'Maison Gladys' } });
  await service.stop();
  const subscription = cloud.last.requests[0];
  assert.match(subscription, /<n>Maison Gladys<\/n>/);
  const deviceId = subscription.match(/<i>([0-9a-f]+)<\/i>/)[1];
  assert.equal(deviceId.length, 16);
  assert.equal(deviceId, service.deviceId(), 'the same id at every session');
});

test('arming from Gladys reaches the panel and publishes the confirmed state', async () => {
  const { gladys, service, config, cloud } = await startedService();
  try {
    const area = areaIds(gladys, config, 0);
    const ack = await gladys.fake.setValue(
      { external_id: area.device },
      { external_id: area.feature('armed') },
      1,
    );
    assert.equal(ack.success, true);
    assert.deepEqual(cloud.lastSet, { areas: [0], force: false });
    await until(() => gladys.fake.lastState(area.feature('armed')) === 1);
    // On demand, the session stays open through the exit delay, then closes.
    await until(() => service.state.areas.get(0).status === 1);
    await until(() => cloud.open.length === 0);
    const disarm = await gladys.fake.setValue(
      { external_id: area.device },
      { external_id: area.feature('armed') },
      0,
    );
    assert.equal(disarm.success, true);
    await until(() => gladys.fake.lastState(area.feature('armed')) === 0);
  } finally {
    await service.stop();
  }
});

test('force arming follows the configuration', async () => {
  const { service, cloud } = await startedService({ config: { force_arm: true } });
  try {
    await service.arm(1);
    assert.deepEqual(cloud.lastSet, { areas: [1], force: true });
    await service.arm(0, { force: false });
    assert.deepEqual(cloud.lastSet, { areas: [0], force: false });
  } finally {
    await service.stop();
  }
});

test('a refused arm fails the command and puts the real state back', async () => {
  const { gladys, service, config } = await startedService({
    cloudOptions: { setBehaviour: 'refuse' },
  });
  try {
    const area = areaIds(gladys, config, 0);
    const ack = await gladys.fake.setValue(
      { external_id: area.device },
      { external_id: area.feature('armed') },
      1,
    );
    assert.equal(ack.success, false);
    assert.match(ack.error, /cannot be set/);
    assert.equal(gladys.fake.lastState(area.feature('armed')), 0);
  } finally {
    await service.stop();
  }
});

test('outputs are switched from Gladys', async () => {
  const { gladys, service, config } = await startedService();
  try {
    const out = outputIds(gladys, config, 1);
    const ack = await gladys.fake.setValue(
      { external_id: out.device },
      { external_id: out.feature('on') },
      1,
    );
    assert.equal(ack.success, true);
    await until(() => gladys.fake.lastState(out.feature('on')) === 1);
    const readOnly = inputIds(gladys, config, 0);
    const refused = await gladys.fake.setValue(
      { external_id: readOnly.device },
      { external_id: readOnly.feature('open') },
      1,
    );
    assert.equal(refused.success, false);
    const unknown = await gladys.fake.setValue(
      { external_id: 'ext:other' },
      { external_id: 'ext:other:x' },
      1,
    );
    assert.equal(unknown.success, false);
  } finally {
    await service.stop();
  }
});

test('persistent mode mirrors the pushed changes and fires the scene events', async () => {
  const { gladys, service, config, cloud } = await startedService({
    config: { connection_mode: 'persistent' },
  });
  try {
    await until(() => service.client?.connected);
    const area = areaIds(gladys, config, 0);
    // Someone opens the front door, then the alarm goes off.
    cloud.pushInput(0, { V: 1 });
    await until(() => gladys.fake.lastState(inputIds(gladys, config, 0).feature('open')) === 1);
    cloud.pushArea(0, { V: 1, LastSet: { U: 'Marie', D: '05/11/26 08:00:00' } });
    await until(() => gladys.fake.sceneEvents.length >= 1);
    cloud.pushArea(0, { V: 2 });
    await until(() => gladys.fake.sceneEvents.length >= 3);
    const [setEvent, alarm, alarmChange] = gladys.fake.sceneEvents;
    assert.deepEqual(setEvent, {
      key: SCENE_TRIGGERS.AREA_STATUS_CHANGED,
      data: {
        area: area.device,
        area_name: 'House (A)',
        area_letter: 'A',
        status: 'set',
        previous_status: 'unset',
        user: 'Marie',
      },
    });
    assert.deepEqual(alarm, {
      key: SCENE_TRIGGERS.ALARM_TRIGGERED,
      data: { area: area.device, area_name: 'House (A)', area_letter: 'A' },
    });
    assert.equal(alarmChange.data.status, 'alarmed');
    // A new fault.
    cloud.pushFaults([{ I: 'Mains Fail', A: { Q: 1, R: [0] } }]);
    await until(() =>
      gladys.fake.sceneEvents.some((event) => event.key === SCENE_TRIGGERS.PANEL_FAULT),
    );
    assert.deepEqual(gladys.fake.sceneEvents.at(-1).data, { fault: 'Mains Fail', fault_count: 1 });
    assert.equal(
      gladys.fake.states.findLast(
        (s) => s.device_feature_external_id === panelIds(gladys, config).feature('faults'),
      ).text,
      'Mains Fail',
    );
    assert.equal(cloud.open.length, 1, 'one session, kept open');
  } finally {
    await service.stop();
  }
  assert.equal(cloud.open.length, 0, 'stop says goodbye');
});

test('a change ordered from Gladys fires no area_status_changed event', async () => {
  const { gladys, service } = await startedService({ config: { connection_mode: 'persistent' } });
  try {
    await until(() => service.client?.connected);
    await service.arm(0);
    await until(() => service.state.areas.get(0).status === 1);
    await service.publishChain;
    assert.deepEqual(gladys.fake.sceneEvents, []);
  } finally {
    await service.stop();
  }
});

test('persistent mode reconnects after a drop and reports the lost connection', async () => {
  const { gladys, service, cloud } = await startedService({
    config: { connection_mode: 'persistent' },
  });
  try {
    await until(() => service.client?.connected);
    cloud.options.cloudError = 'n';
    cloud.last.close();
    await until(() =>
      gladys.fake.sceneEvents.some((e) => e.key === SCENE_TRIGGERS.CONNECTION_LOST),
    );
    const lost = gladys.fake.sceneEvents.find((e) => e.key === SCENE_TRIGGERS.CONNECTION_LOST);
    assert.deepEqual(lost.data, { reason: 'communication' });
    assert.equal(gladys.fake.connectionStatus.connected, false);
    cloud.options.cloudError = undefined;
    await until(() => service.client?.connected);
    await until(() => gladys.fake.connectionStatus.connected === true);
  } finally {
    await service.stop();
  }
});

test('"not polling" right after a session is retried, then reported', async () => {
  const { gladys, service, cloud } = createService({ cloudOptions: { cloudError: 'n' } });
  await service.start(testConfig());
  await until(() => service.status.error === ERROR_CODES.PANEL_OFFLINE);
  await service.stop();
  assert.equal(cloud.connections.length, 5, 'one try and 4 retries');
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.connectionStatus.message.en, /not connected to Pyronix Cloud/);
  assert.equal(gladys.fake.sceneEvents.length, 0, 'never connected: nothing was lost');
});

test('an incomplete or invalid configuration is reported, without any session', async () => {
  const { gladys, service, cloud } = createService();
  await service.start(testConfig({ user_code: '' }));
  assert.match(gladys.fake.connectionStatus.message.fr, /code utilisateur/);
  await service.start(testConfig({ panel_id: 'ABC' }));
  assert.match(gladys.fake.connectionStatus.message.en, /System ID/);
  await assert.rejects(service.refresh(), { code: ERROR_CODES.INVALID_CONFIG });
  assert.equal(cloud.connections.length, 0);
  await service.stop();
});

test('restarting with the same configuration keeps the session and republishes', async () => {
  const { gladys, service, cloud } = await startedService({
    config: { connection_mode: 'persistent' },
  });
  try {
    await until(() => service.client?.connected);
    const published = gladys.fake.states.length;
    await service.start(testConfig({ connection_mode: 'persistent' }));
    assert.equal(cloud.connections.length, 1, 'no new session');
    assert.ok(gladys.fake.states.length > published, 'the states were sent again');
  } finally {
    await service.stop();
  }
});

test('Gladys accepts the discovery payload and every feature carries its columns', async () => {
  const { gladys, service } = await startedService();
  await service.stop();
  for (const device of gladys.fake.discoveredDevices) {
    for (const feature of device.features) {
      const where = `${device.name} / ${feature.name}`;
      assert.ok(feature.name, `${where}: name`);
      assert.ok(Number.isFinite(feature.min) && Number.isFinite(feature.max), `${where}: min/max`);
      assert.ok(feature.min <= feature.max, `${where}: min <= max`);
      assert.equal(typeof feature.read_only, 'boolean', `${where}: read_only`);
      assert.equal(typeof feature.has_feedback, 'boolean', `${where}: has_feedback`);
    }
  }
  const ids = gladys.fake.discoveredDevices.map((device) => device.external_id);
  assert.equal(new Set(ids).size, ids.length, 'unique external ids');
});

test('stop closes a session lingering through the exit delay at once', async () => {
  const { service, cloud } = await startedService({ options: { settleMs: 60_000 } });
  await until(() => cloud.open.length === 0);
  cloud.setDelayMs = 1500;
  await service.arm(0);
  assert.equal(cloud.open.length, 1, 'the session waits for the end of the exit delay');
  const started = Date.now();
  await service.stop();
  assert.ok(Date.now() - started < 1000);
  assert.equal(cloud.open.length, 0);
  assert.equal(cloud.last.goodbye, 'E');
});
