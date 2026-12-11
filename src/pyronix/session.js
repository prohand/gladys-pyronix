// -----------------------------------------------------------------------------
// Sans-I/O protocol session: from the cloud relay stages to the encrypted panel
// data mode (PROTOCOL.md §3, §4, §7).
//
// `receive(message)` takes one inbound WebSocket message and resolves the
// messages to send and the events, in order; it does no I/O, so the whole
// protocol is testable against a fake panel. It never logs: requests carry the
// app password and the login frame the user code.
// -----------------------------------------------------------------------------

import { CLOUD_REQUESTS, buildRequest, isHeartbeat, parseReply } from './cloud.js';
import { deriveSessionKey, fixedKey, generateKeyPair } from './crypto.js';
import {
  FrameReassembler,
  HEADER_LEN,
  acceptPanelSeq,
  buildFrame,
  headerSeq,
  openFrame,
  wrap,
} from './frames.js';
import { CLOUD_ERROR_LETTERS, ERROR_CODES, PyronixError } from './errors.js';
import { heartbeat, login } from './commands.js';

export const STAGES = Object.freeze({
  IDLE: 'idle',
  SUBSCRIBING: 'subscribing',
  REQUESTING_PASSWORD: 'requesting_password',
  CONNECTING_PANEL: 'connecting_panel',
  HANDSHAKE: 'handshake',
  LOGGING_IN: 'logging_in',
  READY: 'ready',
  CLOSED: 'closed',
});

const PANEL_STAGES = new Set([STAGES.HANDSHAKE, STAGES.LOGGING_IN, STAGES.READY]);

// Cloud reply letter -> next stage and request (§3.4). `o` and `x` only
// acknowledge.
const NEXT_STEP = {
  w: [STAGES.REQUESTING_PASSWORD, CLOUD_REQUESTS.REQ_PWD],
  m: [STAGES.REQUESTING_PASSWORD, CLOUD_REQUESTS.REQ_PWD],
  j: [STAGES.CONNECTING_PANEL, CLOUD_REQUESTS.CONN_TO_CLOUD],
  u: [STAGES.HANDSHAKE, CLOUD_REQUESTS.CONN_TO_PANEL],
};
const ACK_LETTERS = new Set(['o', 'x']);

const LINK = Object.freeze({
  IDLE: 'idle',
  AWAIT_ANNOUNCE: 'await_announce',
  AWAIT_KEY: 'await_key',
  DATA: 'data',
  CLOSED: 'closed',
});

// Consecutive NACKs tolerated in either direction (MAX_CONSECUTIVE_NACK).
const MAX_NACKS = 3;

function cloudError(letter) {
  const code = CLOUD_ERROR_LETTERS[letter];
  if (code) {
    return new PyronixError(code, `the cloud answered "${letter}" (${code})`);
  }
  return new PyronixError(ERROR_CODES.UNKNOWN_REPLY, `unknown cloud reply "${letter}"`);
}

export class ProtocolSession {
  /**
   * @param {object} identity { appUser, panelId, appPassword, deviceId, pushId, systemName }
   * @param {string} userCode keypad user code (1 to 8 digits)
   * @param {object} [options] { keyPairFactory } for the tests
   */
  constructor(identity, userCode, { keyPairFactory = generateKeyPair } = {}) {
    this.identity = identity;
    this.loginPayload = login(userCode);
    this.keyPairFactory = keyPairFactory;
    this.fixed = fixedKey(identity.appPassword, identity.panelId);
    this.panelIdBytes = Buffer.from(identity.panelId, 'utf8');
    this.reassembler = new FrameReassembler();
    this.stage = STAGES.IDLE;
    // Panel link.
    this.link = LINK.IDLE;
    this.key = null;
    this.keyPair = null;
    this.announceExtra = Buffer.alloc(0);
    this.txSeq = 0;
    this.rxSeq = 0;
    this.lastSent = null;
    this.nacksSent = 0;
    this.nacksReceived = 0;
    this.dataVerified = false;
  }

  /** Send the subscription request. */
  start() {
    if (this.stage !== STAGES.IDLE) {
      throw new Error('protocol session already started');
    }
    return this.advance(STAGES.SUBSCRIBING, CLOUD_REQUESTS.SUBSCRIPTION);
  }

  /** Handle one inbound WebSocket message (string or bytes). */
  receive(message) {
    if (this.stage === STAGES.IDLE || this.stage === STAGES.CLOSED) {
      return { outbound: [], events: [] };
    }
    const inPanel = PANEL_STAGES.has(this.stage);
    let text = message;
    if (typeof message !== 'string') {
      if (inPanel) {
        return this.onPanelBytes(Buffer.from(message));
      }
      text = Buffer.from(message).toString('utf8');
    }
    if (isHeartbeat(text)) {
      return this.onCloudHeartbeat();
    }
    const reply = parseReply(text);
    if (reply) {
      return this.onReply(reply, inPanel);
    }
    if (!inPanel) {
      return { outbound: [], events: [] };
    }
    return this.onPanelBytes(Buffer.from(text, 'utf8'));
  }

  /** Send an application command; only in the READY stage. */
  sendCommand(payload) {
    if (this.stage !== STAGES.READY) {
      throw new PyronixError(ERROR_CODES.NOT_CONNECTED, `cannot send a command in ${this.stage}`);
    }
    return { outbound: [wrap(this.seal('D', payload))], events: [] };
  }

  /** End the session: `E` in data mode, `F` during the handshake. Idempotent. */
  close() {
    if (this.stage === STAGES.CLOSED) {
      return { outbound: [], events: [] };
    }
    let type = null;
    if (this.link === LINK.DATA) {
      type = 'E';
    } else if (this.link === LINK.AWAIT_ANNOUNCE || this.link === LINK.AWAIT_KEY) {
      type = 'F';
    }
    const outbound = type ? [wrap(this.seal(type, Buffer.alloc(0)))] : [];
    this.link = LINK.CLOSED;
    this.key = null;
    this.keyPair = null;
    this.stage = STAGES.CLOSED;
    return { outbound, events: [{ type: 'stage', stage: STAGES.CLOSED }] };
  }

  // --- Cloud stages ----------------------------------------------------------

  advance(stage, request) {
    this.stage = stage;
    return {
      outbound: [buildRequest(this.identity, request)],
      events: [{ type: 'stage', stage }],
    };
  }

  onCloudHeartbeat() {
    // Answered with an encrypted panel heartbeat, like the app.
    if (this.stage !== STAGES.READY) {
      return { outbound: [], events: [] };
    }
    return this.sendCommand(heartbeat());
  }

  onReply(reply, inPanel) {
    const isError = reply.letter in CLOUD_ERROR_LETTERS;
    if (inPanel) {
      // Past the cloud stages only the error letters matter.
      if (isError) {
        throw cloudError(reply.letter);
      }
      return { outbound: [], events: [] };
    }
    if (isError || !(reply.letter in NEXT_STEP || ACK_LETTERS.has(reply.letter))) {
      throw cloudError(reply.letter);
    }
    if (ACK_LETTERS.has(reply.letter)) {
      return { outbound: [], events: [] };
    }
    const output = this.advance(...NEXT_STEP[reply.letter]);
    if (this.stage === STAGES.HANDSHAKE) {
      this.link = LINK.AWAIT_ANNOUNCE;
      output.outbound.push(wrap(this.seal('A', Buffer.alloc(0))));
    }
    return output;
  }

  // --- Panel link ------------------------------------------------------------

  seal(type, payload) {
    this.txSeq = (this.txSeq + 1) % 2 ** 32;
    const raw = buildFrame(type, this.txSeq, payload, this.key);
    if (type !== 'C') {
      this.lastSent = raw;
    }
    return raw;
  }

  onPanelBytes(data) {
    const outbound = [];
    const events = [];
    let frames;
    try {
      frames = this.reassembler.feed(data);
    } catch (err) {
      throw new PyronixError(ERROR_CODES.PROTOCOL, err.message);
    }
    for (const raw of frames) {
      if (this.stage === STAGES.CLOSED) {
        break;
      }
      const result = this.receiveFrame(raw);
      outbound.push(...result.outbound.map((frame) => wrap(frame)));
      for (const event of result.events) {
        this.onLinkEvent(event, outbound, events);
      }
    }
    return { outbound, events };
  }

  receiveFrame(raw) {
    if (this.link === LINK.IDLE || this.link === LINK.CLOSED) {
      return { outbound: [], events: [] };
    }
    let frame = null;
    if (raw.length >= HEADER_LEN + 16) {
      const seqFull = acceptPanelSeq(this.rxSeq, headerSeq(raw));
      if (seqFull !== null) {
        frame = openFrame(raw, this.key, seqFull);
        if (frame) {
          this.rxSeq = seqFull;
        }
      }
    }
    if (frame) {
      return this.dispatch(frame, raw);
    }
    if (this.link === LINK.AWAIT_ANNOUNCE) {
      // Like the app: no NACK for a bad frame before the announce.
      return { outbound: [], events: [] };
    }
    return this.nack(raw);
  }

  nackLimitError() {
    if (this.link === LINK.DATA && !this.dataVerified) {
      // No encrypted panel frame ever verified: the keys differ, which only
      // the app password can explain.
      return new PyronixError(ERROR_CODES.WRONG_APP_PASSWORD, 'the panel rejected the session key');
    }
    if (this.link === LINK.DATA) {
      return new PyronixError(ERROR_CODES.PROTOCOL, 'too many rejected frames');
    }
    return new PyronixError(ERROR_CODES.HANDSHAKE, 'too many rejected frames in the handshake');
  }

  nack(raw) {
    this.nacksSent += 1;
    if (this.nacksSent > MAX_NACKS) {
      throw this.nackLimitError();
    }
    if (this.rxSeq > 0) {
      this.rxSeq -= 1;
    }
    const header = Buffer.alloc(HEADER_LEN);
    Buffer.from(raw.subarray(0, HEADER_LEN)).copy(header);
    return { outbound: [this.seal('C', header)], events: [] };
  }

  dispatch(frame, raw) {
    const { type } = frame;
    if (type === 'c') {
      return this.panelNacked();
    }
    if (this.link === LINK.DATA && (type === 'd' || type === 'g')) {
      this.nacksSent = 0;
      this.nacksReceived = 0;
      this.dataVerified = true;
      return {
        outbound: [],
        events: [{ type: type === 'd' ? 'data' : 'photo', payload: frame.payload }],
      };
    }
    if (this.link === LINK.DATA && (type === 'e' || type === 'f')) {
      this.link = LINK.CLOSED;
      this.key = null;
      return { outbound: [], events: [{ type: 'goodbye', frameType: type }] };
    }
    if (type === 'f') {
      this.link = LINK.CLOSED;
      throw new PyronixError(
        ERROR_CODES.HANDSHAKE,
        'the panel closed the link during the handshake',
      );
    }
    if (this.link === LINK.AWAIT_ANNOUNCE && type === 'a') {
      return this.onAnnounce(frame.payload, raw);
    }
    if (this.link === LINK.AWAIT_KEY && type === 'b') {
      return this.onKey(frame.payload);
    }
    return this.nack(raw);
  }

  panelNacked() {
    this.nacksReceived += 1;
    if (this.nacksReceived > MAX_NACKS) {
      throw this.nackLimitError();
    }
    if (this.link === LINK.AWAIT_ANNOUNCE) {
      return { outbound: [this.seal('A', Buffer.alloc(0))], events: [] };
    }
    if (this.link === LINK.AWAIT_KEY) {
      return { outbound: [this.sendKey()], events: [] };
    }
    return { outbound: this.lastSent ? [this.lastSent] : [], events: [] };
  }

  onAnnounce(payload, raw) {
    // p[2..9] is the System ID; with bit 7 of p[1] set, up to 4 extra bytes
    // after it are mixed into the session key (§4.4).
    if (!payload.subarray(2, 10).equals(this.panelIdBytes)) {
      return this.nack(raw);
    }
    const flags = payload.length > 1 ? payload[1] : 0;
    const extraLength = Math.min(raw.length - 42, 4);
    this.announceExtra =
      flags & 0x80 && extraLength > 0
        ? Buffer.from(payload.subarray(10, 10 + extraLength))
        : Buffer.alloc(0);
    this.link = LINK.AWAIT_KEY;
    this.nacksSent = 0;
    this.nacksReceived = 0;
    return { outbound: [this.sendKey()], events: [{ type: 'announce', modemFlags: flags }] };
  }

  sendKey() {
    if (!this.keyPair) {
      this.keyPair = this.keyPairFactory();
    }
    // payload = WhichKey (1) ‖ 04 ‖ X ‖ Y
    return this.seal('B', Buffer.concat([Buffer.from([1]), this.keyPair.publicKey]));
  }

  onKey(payload) {
    const keyPair = this.keyPair ?? this.keyPairFactory();
    let shared;
    try {
      shared = keyPair.sharedSecret(payload.subarray(1));
    } catch {
      throw new PyronixError(
        ERROR_CODES.HANDSHAKE,
        'the panel public key is not a valid P-256 point',
      );
    }
    this.key = deriveSessionKey(this.fixed, shared, this.announceExtra);
    this.keyPair = null;
    this.link = LINK.DATA;
    this.nacksSent = 0;
    this.nacksReceived = 0;
    return { outbound: [], events: [{ type: 'key-agreed' }] };
  }

  // --- Panel stages ----------------------------------------------------------

  onLinkEvent(event, outbound, events) {
    if (event.type === 'key-agreed') {
      this.stage = STAGES.LOGGING_IN;
      events.push({ type: 'stage', stage: STAGES.LOGGING_IN });
      outbound.push(wrap(this.seal('D', this.loginPayload)));
      return;
    }
    if (event.type === 'goodbye') {
      if (this.stage === STAGES.LOGGING_IN) {
        this.stage = STAGES.CLOSED;
        throw new PyronixError(ERROR_CODES.WRONG_USER_CODE, 'the panel refused the user code');
      }
      this.stage = STAGES.CLOSED;
      events.push(
        { type: 'stage', stage: STAGES.CLOSED },
        { type: 'ended', reason: 'panel goodbye' },
      );
      return;
    }
    if (event.type !== 'data') {
      return;
    }
    const text = event.payload.toString('utf8');
    if (text === ' ') {
      events.push({ type: 'panel-heartbeat' });
      return;
    }
    if (!text.startsWith('{')) {
      return;
    }
    let document;
    try {
      document = JSON.parse(text);
    } catch {
      return;
    }
    if (this.stage === STAGES.LOGGING_IN) {
      this.stage = STAGES.READY;
      events.push({ type: 'stage', stage: STAGES.READY });
    }
    events.push({ type: 'document', document });
  }
}
