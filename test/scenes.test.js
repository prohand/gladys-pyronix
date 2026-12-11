// Scene actions run through the fake Gladys (gladys.fake.sceneAction), and the
// manifest action of the Configuration screen.

import './helpers/quiet.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { areaIds } from '../src/devices/area.js';
import { inputIds } from '../src/devices/input.js';
import { SCENE_ACTIONS } from '../src/scenes.js';
import { createService, testConfig, until } from './helpers/setup.js';

const manifest = JSON.parse(
  await readFile(new URL('../gladys-assistant-integration.json', import.meta.url), 'utf8'),
);
const declarationOf = (key) => manifest.scene_actions.find((entry) => entry.key === key);
const outputKeys = (key) =>
  declarationOf(key)
    .outputs.map((output) => output.key)
    .sort();

async function started(options = {}) {
  const setup = createService(options);
  const config = testConfig(options.config);
  await setup.service.start(config);
  await until(() => setup.service.state);
  return { ...setup, config };
}

test('every scene action resolves exactly its declared outputs', async () => {
  const { gladys, service, config } = await started();
  try {
    const area = areaIds(gladys, config, 0).device;
    const results = {
      arm_area: await gladys.fake.sceneAction('arm_area', { area, force: false }),
      disarm_area: await gladys.fake.sceneAction('disarm_area', { area }),
      refresh_panel: await gladys.fake.sceneAction('refresh_panel', {}),
    };
    for (const [key, ack] of Object.entries(results)) {
      assert.equal(ack.success, true, `${key}: ${ack.error}`);
      assert.deepEqual(Object.keys(ack.data.outputs).sort(), outputKeys(key), key);
    }
    assert.deepEqual(results.arm_area.data.outputs, { armed: true, status: 'setting', error: '' });
    assert.deepEqual(results.disarm_area.data.outputs, {
      disarmed: true,
      status: 'unset',
      error: '',
    });
    assert.deepEqual(results.refresh_panel.data.outputs, {
      armed_areas: 0,
      open_inputs: 0,
      faults: 0,
    });
    assert.deepEqual(
      Object.keys(SCENE_ACTIONS).sort(),
      manifest.scene_actions.map((a) => a.key).sort(),
    );
  } finally {
    await service.stop();
  }
});

test('a refused arm is an outcome the scene can test, not a failure', async () => {
  const { gladys, service, config, cloud } = await started();
  try {
    cloud.area(0).V = 5;
    cloud.area(0).Faults = { Q: 1, List: [{ I: 'Front Door Open' }] };
    const ack = await gladys.fake.sceneAction('arm_area', {
      area: areaIds(gladys, config, 0).device,
    });
    assert.equal(ack.success, true);
    assert.deepEqual(ack.data.outputs, { armed: false, status: 'not_ready', error: 'set_refused' });
    // Forced, the panel omits the open input.
    const forced = await gladys.fake.sceneAction('arm_area', {
      area: areaIds(gladys, config, 0).device,
      force: true,
    });
    assert.equal(forced.data.outputs.armed, true);
    assert.deepEqual(cloud.lastSet, { areas: [0], force: true });
  } finally {
    await service.stop();
  }
});

test('an area field pointing at another device is refused as an outcome', async () => {
  const { gladys, service, config } = await started();
  try {
    const ack = await gladys.fake.sceneAction('disarm_area', {
      area: inputIds(gladys, config, 0).device,
    });
    assert.deepEqual(ack.data.outputs, {
      disarmed: false,
      status: 'unknown',
      error: 'unknown_area',
    });
  } finally {
    await service.stop();
  }
});

test('an unreachable panel fails the scene action', async () => {
  const { gladys, service, config, cloud } = await started();
  try {
    cloud.options.cloudError = 'a';
    const ack = await gladys.fake.sceneAction('refresh_panel', {});
    assert.equal(ack.success, false);
    assert.equal(gladys.fake.connectionStatus.connected, false);
    assert.ok(areaIds(gladys, config, 0));
  } finally {
    await service.stop();
  }
});

test('the "Test the connection" action reports the panel, or why it failed', async () => {
  const { gladys, service, cloud } = await started();
  try {
    const ok = await gladys.fake.action('test_connection', {});
    assert.equal(ok.success, true);
    assert.match(
      ok.data.message.en,
      /Maison \(firmware 10\.26\): 2 area\(s\), 3 input\(s\), 1 output\(s\)/,
    );
    assert.ok(ok.data.message.fr && ok.data.message.de && ok.data.message.es);
    cloud.options.cloudError = 'i';
    const expired = await gladys.fake.action('test_connection', {});
    assert.match(expired.data.message.fr, /abonnement/i);
  } finally {
    await service.stop();
  }
});

test('a scan publishes the devices of the panel', async () => {
  const { gladys, service } = createService();
  await service.start(testConfig({ poll_frequency: 3600 }));
  await gladys.fake.scanRequest();
  assert.equal(gladys.fake.discoveredDevices.length, 7);
  await service.stop();
});

test('the Gladys connection starts the service with the stored configuration', async () => {
  const { gladys, service } = createService();
  gladys.fake.config = testConfig();
  await gladys.connect();
  await until(() => service.state);
  await service.publishChain;
  assert.equal(gladys.fake.discoveredDevices.length, 7);
  // A configuration change restarts it.
  await gladys.fake.configUpdated(testConfig({ user_code: '' }));
  assert.equal(service.running, false);
  await service.stop();
  await gladys.disconnect();
});
