// Protocol building blocks: crypto, frames, sequence rules, cloud messages,
// panel documents. The vectors below come from an independent Python port of
// the protocol specification (PROTOCOL.md §11), so both implementations agree
// byte for byte.

import './helpers/quiet.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cfbDecrypt, fixedKey, generateKeyPair, deriveSessionKey } from '../src/pyronix/crypto.js';
import {
  FrameReassembler,
  acceptPanelSeq,
  androidBase64,
  buildFrame,
  openFrame,
  wrap,
} from '../src/pyronix/frames.js';
import {
  CLOUD_REQUESTS,
  buildRequest,
  isHeartbeat,
  parseReply,
  validateIdentity,
} from '../src/pyronix/cloud.js';
import { login, operateOutput, setAreas, unsetAreas } from '../src/pyronix/commands.js';
import { AREA_STATUS, PanelState, isArmed } from '../src/pyronix/panelState.js';
import { ProtocolSession, STAGES } from '../src/pyronix/session.js';
import { ERROR_CODES } from '../src/pyronix/errors.js';
import { IDENTITY } from './helpers/setup.js';

const KEY = fixedKey('secret12', 'AB12CD34');

test('the fixed key matches the reference vectors', () => {
  assert.equal(KEY.toString('hex'), 'e66a79958c623314c59236be61669e0c');
  // Long passwords: only decimal digits count, a-f are 0 (the app's radix-10 quirk).
  assert.equal(
    fixedKey('12345678901234567890abcdef1234567890', 'AB12CD34').toString('hex'),
    '12345678901234567890000000123456',
  );
});

test('frames match the reference vectors, plain and encrypted', () => {
  assert.equal(
    buildFrame('A', 1, Buffer.alloc(0)).toString('hex'),
    '4101000000893f906a3fe7be414e533ba58227978c',
  );
  assert.equal(
    buildFrame('D', 3, Buffer.from(',1234\n'), KEY).toString('hex'),
    '440300060030769d234f9730594e25902d1b39ef63f786ad665540',
  );
  // A sequence number above 16 bits: the header holds the low 16, the nonce all 32.
  const long = buildFrame('D', 70000, Buffer.from([...Array(200).keys()]), KEY);
  assert.equal(long.subarray(0, 5).toString('hex'), '447011c800');
  assert.equal(long.subarray(5, 21).toString('hex'), '5c6cf6789bb249541c3fc88e7ab5071d');
});

test('an encrypted frame opens with the right key and seq only', () => {
  const raw = buildFrame('d', 5, Buffer.from('{"type":"user"}'), KEY);
  assert.equal(openFrame(raw, KEY, 5).payload.toString(), '{"type":"user"}');
  assert.equal(openFrame(raw, KEY, 6), null, 'the seq is part of the nonce');
  assert.equal(openFrame(raw, fixedKey('other', 'AB12CD34'), 5), null);
  const tampered = Buffer.from(raw);
  tampered[8] ^= 1;
  assert.equal(openFrame(tampered, KEY, 5), null);
  assert.equal(
    cfbDecrypt(KEY, 0x64, 15, 5, raw.subarray(5)).subarray(0, 15).toString(),
    '{"type":"user"}',
  );
});

test('the ECDH key agreement gives both sides the same session key', () => {
  const app = generateKeyPair();
  const panel = generateKeyPair();
  const extra = Buffer.from([1, 2, 3, 4]);
  assert.deepEqual(
    deriveSessionKey(KEY, app.sharedSecret(panel.publicKey), extra),
    deriveSessionKey(KEY, panel.sharedSecret(app.publicKey), extra),
  );
  assert.equal(app.publicKey.length, 65);
  assert.equal(app.publicKey[0], 4);
});

test('panel sequence numbers follow the app rules, read unsigned', () => {
  assert.equal(acceptPanelSeq(0, 1), 1);
  assert.equal(acceptPanelSeq(0, 127), 127);
  assert.equal(acceptPanelSeq(0, 128), null, 'the first frame carries 1..127');
  assert.equal(acceptPanelSeq(0, 0), null);
  assert.equal(acceptPanelSeq(5, 6), 6);
  assert.equal(acceptPanelSeq(5, 5), null, 'a replayed frame is refused');
  assert.equal(acceptPanelSeq(5, 4), null);
  assert.equal(acceptPanelSeq(5, 133), null, 'at most 127 ahead');
  assert.equal(acceptPanelSeq(200, 201), 201, 'a low byte >= 0x80 is fine');
  assert.equal(acceptPanelSeq(65500, 3), 65536 + 3, 'the 16-bit wrap extends the seq');
  assert.equal(acceptPanelSeq(1000, 3), null);
});

test('frames are base64-wrapped like Android does', () => {
  assert.equal(androidBase64(Buffer.alloc(0)), '');
  const text = androidBase64(Buffer.alloc(100, 7));
  assert.ok(text.endsWith('\n'));
  assert.equal(text.split('\n')[0].length, 76, 'a newline every 76 characters');
  assert.match(wrap(Buffer.from('abc')), /^\(YWJj\n\)$/);
});

test('the reassembler splits, joins and skips across messages', () => {
  const one = buildFrame('a', 1, Buffer.from('first'));
  const two = buildFrame('b', 2, Buffer.from('second'));
  const reassembler = new FrameReassembler();
  const text = ` ${wrap(one)}${wrap(two)}`;
  const cut = text.length - 10;
  assert.deepEqual(reassembler.feed(Buffer.from(text.slice(0, cut))), [one]);
  assert.deepEqual(reassembler.feed(Buffer.from(text.slice(cut))), [two]);
  // A raw binary frame works too.
  assert.deepEqual(reassembler.feed(Buffer.concat([Buffer.from(' '), one])), [one]);
  assert.throws(() => reassembler.feed(Buffer.from(`(${'A'.repeat(70 * 1024)}`)), /buffered/);
});

test('cloud requests carry the identity, and the password only where needed', () => {
  const decode = (text) => Buffer.from(text.slice(1, -1), 'base64').toString();
  const subscription = decode(buildRequest(IDENTITY, CLOUD_REQUESTS.SUBSCRIPTION));
  assert.match(
    subscription,
    /^<p><n>Gladys<\/n><u>gladys-pyronix<\/u><w>AB12CD34<\/w><i>0123456789abcdef<\/i>/,
  );
  assert.match(subscription, /<l>6\.03\.001<\/l><t>16<\/t><m>Android<\/m>.*<lang>uk<\/lang><\/p>$/);
  assert.ok(!subscription.includes(IDENTITY.appPassword));
  assert.match(decode(buildRequest(IDENTITY, CLOUD_REQUESTS.CONN_TO_CLOUD)), /<z>secret12<\/z>/);
  // CONN_TO_PANEL travels raw.
  assert.match(
    buildRequest(IDENTITY, CLOUD_REQUESTS.CONN_TO_PANEL),
    /^\(<p>.*<a>AB12CD34<\/a>.*\)$/,
  );
  assert.throws(() => validateIdentity({ ...IDENTITY, appUser: 'a<b' }), /appUser/);
  assert.throws(() => validateIdentity({ ...IDENTITY, panelId: '' }), /panelId/);
});

test('cloud replies are parsed from <e>, short forms included', () => {
  assert.deepEqual(parseReply('<e>j </e>'), { letter: 'j', data: '' });
  assert.deepEqual(parseReply('<e>u</e>'), { letter: 'u', data: '' });
  assert.deepEqual(parseReply('xx<e>w data</e>'), { letter: 'w', data: 'data' });
  assert.equal(parseReply('(YQE=)'), null);
  assert.equal(isHeartbeat(' '), true);
  assert.equal(isHeartbeat(')'), false, 'a split-off frame end is data');
});

test('command payloads follow the opcodes', () => {
  assert.deepEqual([...login('1234')], [0x2c, 0x31, 0x32, 0x33, 0x34, 0x0a]);
  assert.throws(() => login('12a4'));
  assert.throws(() => login('123456789'));
  assert.deepEqual([...setAreas([1, 0])], [0x2d, 2, 0, 1]);
  assert.deepEqual([...setAreas([2], { force: true })], [0x2d, 0x81, 2]);
  assert.deepEqual([...unsetAreas([0])], [0x2f, 1, 0]);
  assert.deepEqual([...operateOutput(3, true)], [0x31, 3, 1]);
  assert.throws(() => setAreas([]));
  assert.throws(() => setAreas([1, 1]));
  assert.throws(() => setAreas([256]));
});

test('the session walks the cloud stages and fails on an error letter', () => {
  const session = new ProtocolSession(IDENTITY, '1234');
  assert.equal(session.start().outbound.length, 1);
  assert.equal(session.stage, STAGES.SUBSCRIBING);
  session.receive('<e>j </e>');
  assert.equal(session.stage, STAGES.CONNECTING_PANEL);
  const toPanel = session.receive('<e>u</e>');
  assert.equal(session.stage, STAGES.HANDSHAKE);
  assert.equal(toPanel.outbound.length, 2, 'CONN_TO_PANEL then the announce frame');
  assert.equal(session.close().outbound.length, 1, 'a plain goodbye during the handshake');

  for (const [letter, code] of [
    ['n', ERROR_CODES.PANEL_OFFLINE],
    ['a', ERROR_CODES.ACCESS_DENIED],
    ['b', ERROR_CODES.PANEL_BUSY],
    ['i', ERROR_CODES.SUBSCRIPTION_EXPIRED],
    ['z', ERROR_CODES.UNKNOWN_REPLY],
  ]) {
    const other = new ProtocolSession(IDENTITY, '1234');
    other.start();
    assert.throws(
      () => other.receive(`<e>${letter} </e>`),
      (err) => err.code === code,
    );
  }
  assert.throws(() => new ProtocolSession(IDENTITY, 'abcd'), /digits/);
  assert.throws(() => new ProtocolSession(IDENTITY, '1234').sendCommand(Buffer.from([0x20])), {
    code: ERROR_CODES.NOT_CONNECTED,
  });
});

test('the panel state normalizes the documents', () => {
  const state = new PanelState();
  state.apply({ type: 'panel', SiteName: ' ', VersionHi: 10, VersionLo: 6, Areas: 4 });
  assert.equal(state.panel.firmware, '10.06');
  state.apply({
    type: 'area',
    SetType: 'Level',
    Detail: [
      {
        R: 0,
        C: 'A',
        N: 'House  ',
        V: 5,
        Faults: { Q: 1, List: [{ I: 'Landing DT Open ' }] },
        LastSet: { U: 'Paul', D: '00/00/00 00:00:00' },
      },
    ],
  });
  const area = state.areas.get(0);
  assert.equal(area.name, 'House');
  assert.deepEqual(area.faults, ['Landing DT Open']);
  assert.equal(area.lastSet.date, null, '00/00/00 means never');
  assert.equal(state.setType, 'Level');
  // An update keeps what it does not carry.
  state.apply({ type: 'area', Detail: [{ R: 0, V: 1 }] });
  assert.equal(state.areas.get(0).name, 'House');
  assert.equal(isArmed(state.areas.get(0).status), true);
  state.apply({ type: 'input', Detail: [{ R: 3, N: 'Door', V: 1, O: 1, B: 0, A: { R: [0] } }] });
  assert.deepEqual(state.inputs.get(3), {
    id: 3,
    name: 'Door',
    location: '',
    type: '',
    state: 1,
    canOmit: true,
    omitted: false,
    areas: [0],
  });
  assert.equal(state.apply({ type: 'applevel' }), null);
  assert.equal(state.dumpComplete, false);
  state.apply({ type: 'user', U: 'Paul', SetAreas: { R: [0] }, UnsetAreas: { R: [0, 1] } });
  assert.equal(state.dumpComplete, true);
  assert.equal(state.canSet(1), false);
  assert.equal(state.canUnset(1), true);
  const copy = state.clone();
  state.apply({ type: 'area', Detail: [{ R: 0, V: AREA_STATUS.UNSET }] });
  assert.equal(copy.areas.get(0).status, AREA_STATUS.SET, 'a clone is independent');
});
