import './helpers/quiet.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEVICE_FEATURE_CATEGORIES, DEVICE_FEATURE_TYPES } from '@gladysassistant/integration-sdk';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import {
  AREA_TYPE,
  INPUT_TYPE,
  OUTPUT_TYPE,
  PANEL_TYPE,
  buildDiscoveredDevices,
  buildStates,
  routeDevice,
} from '../src/devices/index.js';
import { inputCategory } from '../src/devices/input.js';
import { faultsText } from '../src/devices/panel.js';
import { PanelState } from '../src/pyronix/panelState.js';
import { FakeCloud } from './helpers/fakeCloud.js';
import { testConfig } from './helpers/setup.js';

const gladys = createFakeGladys();
const config = testConfig();

function dumpState() {
  const state = new PanelState();
  for (const document of new FakeCloud().dump()) {
    state.apply(document);
  }
  return state;
}

test('Gladys accepts the discovery payload', async () => {
  // The SDK fake checks it like the host API does: external_id prefix, known
  // category/type, and on every feature name, min, max, read_only, has_feedback.
  const fresh = createFakeGladys();
  const devices = buildDiscoveredDevices(fresh, config, dumpState());
  await fresh.publishDiscoveredDevices(devices);
  assert.equal(fresh.fake.discoveredDevices.length, 7);
});

test('every feature carries the columns Gladys needs to create it', () => {
  for (const device of buildDiscoveredDevices(gladys, config, dumpState())) {
    for (const feature of device.features) {
      const where = `${device.name} / ${feature.name ?? feature.external_id}`;
      assert.ok(typeof feature.name === 'string' && feature.name.length > 0, `${where}: name`);
      assert.ok(Number.isFinite(feature.min), `${where}: min must be a finite number`);
      assert.ok(Number.isFinite(feature.max), `${where}: max must be a finite number`);
      assert.ok(feature.min <= feature.max, `${where}: min must not exceed max`);
      assert.equal(typeof feature.read_only, 'boolean', `${where}: read_only`);
      assert.equal(typeof feature.has_feedback, 'boolean', `${where}: has_feedback`);
    }
  }
});

test('no device is polled by Gladys: the service refreshes the whole panel at once', () => {
  for (const device of buildDiscoveredDevices(gladys, config, dumpState())) {
    assert.equal(device.poll_frequency, undefined, device.name);
  }
});

test('external ids are built from the System ID and the panel numbers', () => {
  const devices = buildDiscoveredDevices(gladys, config, dumpState());
  assert.deepEqual(
    devices.map((device) => device.external_id),
    [
      'ext:test-integration:panel:AB12CD34',
      'ext:test-integration:area:AB12CD34-0',
      'ext:test-integration:area:AB12CD34-1',
      'ext:test-integration:input:AB12CD34-0',
      'ext:test-integration:input:AB12CD34-1',
      'ext:test-integration:input:AB12CD34-2',
      'ext:test-integration:output:AB12CD34-1',
    ],
  );
  const area = devices[1];
  assert.deepEqual(
    area.features.map((feature) => [
      feature.external_id,
      feature.category,
      feature.type,
      feature.read_only,
    ]),
    [
      [
        `${area.external_id}:armed`,
        DEVICE_FEATURE_CATEGORIES.SWITCH,
        DEVICE_FEATURE_TYPES.SWITCH.BINARY,
        false,
      ],
      [
        `${area.external_id}:status`,
        DEVICE_FEATURE_CATEGORIES.TEXT,
        DEVICE_FEATURE_TYPES.TEXT.TEXT,
        true,
      ],
    ],
  );
});

test('routeDevice finds the panel item behind a device', () => {
  const devices = buildDiscoveredDevices(gladys, config, dumpState());
  assert.deepEqual(routeDevice(gladys, config, devices[0].external_id), {
    type: PANEL_TYPE,
    id: null,
  });
  assert.deepEqual(routeDevice(gladys, config, devices[2].external_id), { type: AREA_TYPE, id: 1 });
  assert.deepEqual(routeDevice(gladys, config, devices[5].external_id), {
    type: INPUT_TYPE,
    id: 2,
  });
  assert.deepEqual(routeDevice(gladys, config, devices[6].external_id), {
    type: OUTPUT_TYPE,
    id: 1,
  });
  assert.equal(
    routeDevice(gladys, config, 'ext:test-integration:area:ZZ99ZZ99-1'),
    null,
    'another panel',
  );
  assert.equal(routeDevice(gladys, config, 'ext:test-integration:area:AB12CD34-x'), null);
});

test('input categories are guessed from the type and the name', () => {
  const guess = (type, name) => inputCategory({ type, name });
  assert.equal(guess('Fire', 'Hall'), DEVICE_FEATURE_CATEGORIES.SMOKE_SENSOR);
  assert.equal(guess('Intruder', 'Lounge PIR'), DEVICE_FEATURE_CATEGORIES.MOTION_SENSOR);
  assert.equal(guess('Intruder', 'Landing DT'), DEVICE_FEATURE_CATEGORIES.MOTION_SENSOR);
  assert.equal(guess('Intruder', 'Détecteur salon'), DEVICE_FEATURE_CATEGORIES.MOTION_SENSOR);
  assert.equal(guess('Final Exit', 'Front Door'), DEVICE_FEATURE_CATEGORIES.OPENING_SENSOR);
  assert.equal(guess('Intruder', 'Kitchen window'), DEVICE_FEATURE_CATEGORIES.OPENING_SENSOR);
});

test('states follow the panel: armed, status text, open, fault, output, faults', () => {
  const state = dumpState();
  state.apply({ type: 'area', Detail: [{ R: 1, V: 3 }] });
  state.apply({
    type: 'input',
    Detail: [
      { R: 1, V: 1 },
      { R: 2, V: 2 },
    ],
  });
  state.apply({ type: 'output', Detail: [{ R: 1, E: 1 }] });
  state.apply({ type: 'fault', Detail: [{ I: 'Mains Fail' }, { I: 'Battery Low' }] });
  const states = Object.fromEntries(
    buildStates(gladys, config, state).map((s) => [
      s.device_feature_external_id.split(':').slice(2).join(':'),
      s.state ?? s.text,
    ]),
  );
  assert.deepEqual(states, {
    'panel:AB12CD34:faults': 'Mains Fail, Battery Low',
    'area:AB12CD34-0:armed': 0,
    'area:AB12CD34-0:status': 'Disarmed',
    'area:AB12CD34-1:armed': 1,
    'area:AB12CD34-1:status': 'Arming',
    'input:AB12CD34-0:open': 0,
    'input:AB12CD34-0:fault': 0,
    'input:AB12CD34-1:open': 1,
    'input:AB12CD34-1:fault': 0,
    'input:AB12CD34-2:open': 0,
    'input:AB12CD34-2:fault': 1,
    'output:AB12CD34-1:on': 1,
  });
});

test('Gladys accepts the states', async () => {
  const fresh = createFakeGladys();
  await fresh.publishStates(buildStates(fresh, config, dumpState()));
  assert.equal(fresh.fake.states.length, 12);
});

test('a long fault list is shortened', () => {
  const state = new PanelState();
  state.apply({
    type: 'fault',
    Detail: Array.from({ length: 40 }, (_, i) => ({ I: `Fault number ${i}` })),
  });
  assert.equal(faultsText(state).length, 250);
  assert.equal(faultsText(new PanelState()), 'None');
});
