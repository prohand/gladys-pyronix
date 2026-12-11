// The client end to end against the fake cloud and panel: handshake, login
// dump, live updates, commands and their confirmation, failures.

import './helpers/quiet.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ERROR_CODES } from '../src/pyronix/errors.js';
import { AREA_STATUS } from '../src/pyronix/panelState.js';
import { FakeCloud } from './helpers/fakeCloud.js';
import { createClient, until } from './helpers/setup.js';

test('connect reads the whole login dump', async () => {
  const cloud = new FakeCloud();
  const client = createClient(cloud);
  const state = await client.connect();
  try {
    assert.equal(client.connected, true);
    assert.equal(state.panel.firmware, '10.26');
    assert.equal(state.areas.size, 4);
    assert.deepEqual(
      state.visibleAreas().map((area) => area.name),
      ['House', 'Garage'],
      'only the areas the user code may set or unset',
    );
    assert.equal(state.inputs.size, 3);
    assert.equal(state.outputs.get(1).name, 'Garage Door');
    assert.equal(state.user.name, 'Paul');
  } finally {
    await client.close();
  }
  assert.equal(cloud.last.goodbye, 'E', 'an encrypted goodbye frees the panel');
  assert.equal(client.connected, false);
  assert.equal(await client.closed, null);
});

test('the protocol variants work: split frames, announce extra bytes, compressed panel key', async () => {
  const cloud = new FakeCloud({
    chunked: true,
    announceExtra: Buffer.from([1, 2, 3, 4]),
    compressedKey: true,
  });
  const client = createClient(cloud);
  const state = await client.connect();
  assert.equal(state.dumpComplete, true);
  await client.close();
});

test('the panel pushes changes, emitted as updates', async () => {
  const cloud = new FakeCloud();
  const client = createClient(cloud);
  await client.connect();
  const updates = [];
  client.on('update', (state, change) => updates.push(change));
  cloud.pushInput(0, { V: 1 });
  await until(() => updates.length > 0);
  assert.deepEqual(updates[0], { kind: 'input', ids: [0] });
  assert.equal(client.state.inputs.get(0).state, 1);
  // The cloud heartbeat is answered with an encrypted panel heartbeat.
  cloud.heartbeat();
  await until(() => cloud.last.received.some((payload) => payload[0] === 0x20));
  await client.close();
});

test('arming resolves once the panel reports the area setting, then set', async () => {
  const cloud = new FakeCloud();
  const client = createClient(cloud);
  await client.connect();
  const result = await client.setAreas([0]);
  assert.deepEqual(result, [{ id: 0, status: AREA_STATUS.SETTING }]);
  assert.deepEqual(cloud.lastSet, { areas: [0], force: false }, 'not forced by default');
  await client.waitUntilSettled([0], 1000);
  assert.equal(client.state.areas.get(0).status, AREA_STATUS.SET);
  assert.deepEqual(await client.unsetAreas([0]), [{ id: 0, status: AREA_STATUS.UNSET }]);
  await client.setAreas([1], { force: true });
  assert.deepEqual(cloud.lastSet, { areas: [1], force: true });
  await client.close();
});

test('arming is refused before sending when the area is not ready or not allowed', async () => {
  const cloud = new FakeCloud();
  cloud.area(0).V = AREA_STATUS.CAN_OVERRIDE;
  cloud.area(0).Faults = { Q: 1, List: [{ I: 'Front Door Open' }] };
  const client = createClient(cloud);
  await client.connect();
  await assert.rejects(client.setAreas([0]), (err) => {
    assert.equal(err.code, ERROR_CODES.SET_REFUSED);
    assert.deepEqual(err.details.faults, ['Front Door Open']);
    return true;
  });
  await assert.rejects(client.setAreas([2]), { code: ERROR_CODES.NOT_PERMITTED });
  await assert.rejects(client.setAreas([9]), { code: ERROR_CODES.UNKNOWN_AREA });
  assert.equal(cloud.lastSet, undefined, 'nothing was sent');
  await client.close();
});

test('a set refused by the panel, or never confirmed, rejects', async () => {
  const refusing = new FakeCloud({ setBehaviour: 'refuse' });
  const client = createClient(refusing);
  await client.connect();
  await assert.rejects(client.setAreas([0]), { code: ERROR_CODES.SET_REFUSED });
  await client.close();

  const silent = new FakeCloud({ setBehaviour: 'ignore' });
  const other = createClient(silent);
  await other.connect();
  await assert.rejects(other.setAreas([0]), { code: ERROR_CODES.TIMEOUT });
  assert.equal(other.connected, true, 'an unconfirmed command does not end the session');
  await other.close();
});

test('outputs are switched and confirmed', async () => {
  const cloud = new FakeCloud();
  const client = createClient(cloud);
  await client.connect();
  assert.deepEqual(await client.operateOutput(1, true), { confirmed: true });
  assert.equal(client.state.outputs.get(1).on, true);
  assert.deepEqual(
    await client.operateOutput(7, true),
    { confirmed: false },
    'an unknown output stays unconfirmed',
  );
  await client.close();
});

test('connection failures carry a precise code', async () => {
  const cases = [
    [{ cloudError: 'n' }, {}, ERROR_CODES.PANEL_OFFLINE],
    [{ cloudError: 'a' }, {}, ERROR_CODES.ACCESS_DENIED],
    [{ cloudError: 'i' }, {}, ERROR_CODES.SUBSCRIPTION_EXPIRED],
    [{ userCode: '9999' }, {}, ERROR_CODES.WRONG_USER_CODE],
    [{ appPassword: 'not-the-same' }, {}, ERROR_CODES.WRONG_APP_PASSWORD],
    [{ announcedPanelId: 'ZZ99ZZ99' }, {}, ERROR_CODES.HANDSHAKE],
    [{ silentLogin: true }, { timeouts: { connect: 200 } }, ERROR_CODES.TIMEOUT],
  ];
  for (const [cloudOptions, clientOptions, code] of cases) {
    const cloud = new FakeCloud(cloudOptions);
    const client = createClient(cloud, clientOptions);
    await assert.rejects(client.connect(), (err) => err.code === code, `expected ${code}`);
    assert.equal(client.connected, false);
    await until(() => cloud.open.length === 0);
  }
});

test('a session the cloud drops ends with a network error', async () => {
  const cloud = new FakeCloud();
  const client = createClient(cloud);
  await client.connect();
  cloud.last.close();
  const error = await client.closed;
  assert.equal(error.code, ERROR_CODES.NETWORK);
  await assert.rejects(client.unsetAreas([0]), { code: ERROR_CODES.NOT_CONNECTED });
});

test('a silent cloud ends the session', async () => {
  const cloud = new FakeCloud();
  const client = createClient(cloud, { timeouts: { silence: 100 } });
  await client.connect();
  const error = await client.closed;
  assert.equal(error.code, ERROR_CODES.TIMEOUT);
});

test('the user code and the app password never reach the logs', async (t) => {
  const lines = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
    t.mock.method(console, method, (...args) => lines.push(args.join(' ')));
  }
  // Recorded, then passed on: the test runner reports the previous test on
  // this stdout, and swallowing it would drop that result from the run.
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream);
    t.mock.method(stream, 'write', (chunk, ...rest) => {
      lines.push(String(chunk));
      return write(chunk, ...rest);
    });
  }
  const cloud = new FakeCloud({ userCode: '9999' });
  const client = createClient(cloud);
  await assert.rejects(client.connect(), (err) => {
    assert.ok(!err.message.includes('1234'));
    assert.ok(!err.message.includes('secret12'));
    return true;
  });
  t.mock.restoreAll();
  assert.ok(lines.every((line) => !line.includes('secret12') && !line.includes(',1234')));
});
