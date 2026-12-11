// -----------------------------------------------------------------------------
// A fake Pyronix Cloud relay and panel, in memory: plays the other side of the
// protocol (cloud stages, announce, ECDH, encrypted documents, commands) so
// the client and the service are tested end to end without any network.
// -----------------------------------------------------------------------------

import { deriveSessionKey, fixedKey, generateKeyPair } from '../../src/pyronix/crypto.js';
import {
  FrameReassembler,
  buildFrame,
  headerSeq,
  openFrame,
  wrap,
} from '../../src/pyronix/frames.js';

export const PANEL_ID = 'AB12CD34';
export const APP_PASSWORD = 'secret12';
export const USER_CODE = '1234';

/** The login dump of a small panel, as the documents travel on the wire. */
export function defaultDocuments() {
  return {
    panel: {
      type: 'panel',
      Panel: PANEL_ID,
      SiteName: 'Maison ',
      Areas: 4,
      Inputs: 76,
      Outputs: 30,
      VersionHi: 10,
      VersionLo: 26,
      Options: 1,
    },
    areas: [
      {
        R: 0,
        C: 'A',
        N: 'House ',
        S: 'Unset',
        V: 0,
        LastSet: { U: 'Paul', D: '04/11/26 08:00:00' },
        LastUnSet: { U: 'Paul', D: '04/11/26 17:30:00' },
        Faults: { Q: 0 },
      },
      { R: 1, C: 'B', N: 'Garage', S: 'Unset', V: 0, Faults: { Q: 0 } },
      { R: 2, C: 'C', N: ' ', S: 'Cannot Set', V: 4 },
      { R: 3, C: 'D', N: ' ', S: 'Cannot Set', V: 4 },
    ],
    faults: [],
    inputs: [
      { R: 0, T: 'Final Exit', N: 'Front Door ', L: 'Hall', A: { Q: 1, R: [0] }, V: 0, O: 1, B: 0 },
      { R: 1, T: 'Intruder', N: 'Lounge PIR', L: 'Lounge', A: { Q: 1, R: [0] }, V: 0, O: 1, B: 0 },
      { R: 2, T: 'Fire', N: 'Hall Smoke', L: 'Hall', A: { Q: 1, R: [0] }, V: 0, O: 0, B: 0 },
    ],
    outputs: [{ R: 1, N: 'Garage Door', T: 'User', P: 0, S: 'Off', E: 0 }],
    user: {
      U: 'Paul',
      SetAreas: { Q: 2, R: [0, 1] },
      UnsetAreas: { Q: 2, R: [0, 1] },
      Flexiset: 1,
    },
  };
}

function decodeCloudMessage(text) {
  const inner = text.trim().replace(/^\(/, '').replace(/\)$/, '');
  return inner.startsWith('<p>') ? inner : Buffer.from(inner, 'base64').toString('utf8');
}

class FakeConnection {
  constructor(cloud, url) {
    this.cloud = cloud;
    this.url = url;
    this.stage = 'cloud';
    this.reassembler = new FrameReassembler();
    this.panelSeq = 0;
    this.key = null;
    this.closed = false;
    this.goodbye = null;
    this.requests = [];
    this.received = [];
    this.socket = {
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
      send: (text) => this.receive(text),
      close: () => this.close(),
    };
    setImmediate(() => this.socket.onopen?.());
  }

  close() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    setImmediate(() => this.socket.onclose?.(1000));
  }

  deliver(text) {
    if (this.closed) {
      return;
    }
    setImmediate(() => {
      if (!this.closed) {
        this.socket.onmessage?.(text);
      }
    });
  }

  // Send panel frames, optionally split across WebSocket messages like the
  // real cloud does (several frames per message, a frame cut in two).
  sendFrames(frames) {
    const text = frames.map((frame) => wrap(frame)).join('');
    if (!this.cloud.options.chunked) {
      this.deliver(` ${text}`);
      return;
    }
    for (let i = 0; i < text.length; i += 37) {
      this.deliver(text.slice(i, i + 37));
    }
  }

  frame(type, payload) {
    this.panelSeq += 1;
    return buildFrame(type, this.panelSeq, payload, this.key);
  }

  sendDocuments(documents) {
    this.sendFrames(
      documents.map((doc) => this.frame('d', Buffer.from(JSON.stringify(doc), 'utf8'))),
    );
  }

  receive(text) {
    if (this.closed) {
      return;
    }
    if (this.stage === 'cloud') {
      this.onCloudMessage(text);
      return;
    }
    for (const raw of this.reassembler.feed(Buffer.from(text, 'utf8'))) {
      this.onPanelFrame(raw);
    }
  }

  onCloudMessage(text) {
    const xml = decodeCloudMessage(text);
    this.requests.push(xml);
    const { cloudError } = this.cloud.options;
    if (xml.includes('<w>')) {
      this.deliver(cloudError ? `<e>${cloudError} </e>` : '<e>j </e>');
    } else if (xml.includes('<z>') && !text.startsWith('(<p>')) {
      this.deliver('<e>u</e>');
    } else if (text.startsWith('(<p>')) {
      this.stage = 'panel';
    }
  }

  onPanelFrame(raw) {
    const type = String.fromCharCode(raw[0]);
    const { options } = this.cloud;
    // A NACKed announce is sent again, like the panel does.
    if (type === 'A' || (type === 'C' && !this.key)) {
      const extra = options.announceExtra ?? Buffer.alloc(0);
      const payload = Buffer.alloc(26);
      payload[1] = extra.length > 0 ? 0x83 : 0x60;
      Buffer.from(options.announcedPanelId ?? PANEL_ID).copy(payload, 2);
      extra.copy(payload, 10);
      this.sendFrames([this.frame('a', payload)]);
      return;
    }
    if (type === 'B') {
      const appPublicKey = raw.subarray(6, 6 + 65);
      const keys = generateKeyPair();
      const fixed = fixedKey(options.appPassword ?? APP_PASSWORD, PANEL_ID);
      const extra = options.announceExtra ?? Buffer.alloc(0);
      const panelKey = options.compressedKey ? compress(keys.publicKey) : keys.publicKey;
      const reply = this.frame('b', Buffer.concat([Buffer.from([1]), panelKey]));
      this.key = deriveSessionKey(fixed, keys.sharedSecret(appPublicKey), extra);
      this.sendFrames([reply]);
      return;
    }
    if (type === 'E' || type === 'F') {
      this.goodbye = type;
      return;
    }
    if (type !== 'D') {
      return;
    }
    const frame = openFrame(raw, this.key, headerSeq(raw));
    if (!frame) {
      // Wrong app password: the panel cannot verify the frame.
      this.panelSeq += 1;
      this.sendFrames([buildFrame('c', this.panelSeq, Buffer.from(raw.subarray(0, 5)), null)]);
      return;
    }
    this.onCommand(frame.payload);
  }

  onCommand(payload) {
    const { cloud } = this;
    if (payload[0] === 0x2c /* , */) {
      const code = payload.toString('ascii').slice(1).trim();
      if (code !== (cloud.options.userCode ?? USER_CODE)) {
        this.sendFrames([this.frame('e', Buffer.alloc(0))]);
        return;
      }
      if (cloud.options.silentLogin) {
        return;
      }
      this.sendDocuments(cloud.dump());
      return;
    }
    this.received.push([...payload]);
    if (payload[0] === 0x20) {
      this.sendFrames([this.frame('d', Buffer.from(' '))]);
    } else if (payload[0] === 0x2d) {
      const force = (payload[1] & 0x80) !== 0;
      const areas = [...payload.subarray(2)];
      cloud.onSet(this, areas, force);
    } else if (payload[0] === 0x2f) {
      const areas = [...payload.subarray(2)];
      cloud.onUnset(this, areas);
    } else if (payload[0] === 0x31) {
      cloud.onOutput(this, payload[1], payload[2] === 1);
    }
  }
}

// SEC1 compression of an uncompressed P-256 point.
function compress(publicKey) {
  const prefix = publicKey[64] % 2 === 0 ? 2 : 3;
  return Buffer.concat([Buffer.from([prefix]), publicKey.subarray(1, 33)]);
}

export class FakeCloud {
  /**
   * @param {object} [options]
   *   cloudError: letter answered to the subscription ('n', 'a'...)
   *   appPassword / userCode: what the PANEL expects
   *   chunked: split the panel frames across messages
   *   announceExtra: Buffer of extra announce bytes mixed into the key
   *   compressedKey: send the panel key compressed
   *   silentLogin: never send the dump
   *   setBehaviour: 'arm' (default: setting then set), 'refuse', 'ignore'
   */
  constructor(options = {}) {
    this.options = options;
    this.documents = defaultDocuments();
    this.connections = [];
    this.setDelayMs = 5;
  }

  /** The socket factory the client takes. */
  openSocket = (url) => {
    const connection = new FakeConnection(this, url);
    this.connections.push(connection);
    return connection.socket;
  };

  get last() {
    return this.connections.at(-1);
  }

  get open() {
    return this.connections.filter((connection) => !connection.closed);
  }

  dump() {
    const docs = this.documents;
    return [
      docs.panel,
      { type: 'applevel', level: 1, lang: 'GB', panel: 'Rev V10.26c' },
      { type: 'area', isnew: 1, Areas: 2, SetType: 'Area', Detail: docs.areas.slice(0, 2) },
      { type: 'area', isnew: 1, Areas: 2, SetType: 'Area', Detail: docs.areas.slice(2) },
      { type: 'fault', Faults: docs.faults.length, Detail: docs.faults },
      { type: 'input', isnew: 1, Inputs: docs.inputs.length, Detail: docs.inputs },
      { type: 'output', isnew: 1, Outputs: docs.outputs.length, Detail: docs.outputs },
      { type: 'user', ...docs.user },
    ];
  }

  area(id) {
    return this.documents.areas.find((area) => area.R === id);
  }

  /** Change an area and push it to every open session. */
  pushArea(id, changes) {
    Object.assign(this.area(id), changes);
    for (const connection of this.open.filter((c) => c.key)) {
      connection.sendDocuments([{ type: 'area', isnew: 0, Areas: 1, Detail: [this.area(id)] }]);
    }
  }

  pushInput(id, changes) {
    const input = this.documents.inputs.find((item) => item.R === id);
    Object.assign(input, changes);
    for (const connection of this.open.filter((c) => c.key)) {
      connection.sendDocuments([{ type: 'input', isnew: 0, Inputs: 1, Detail: [input] }]);
    }
  }

  pushFaults(faults) {
    this.documents.faults = faults;
    for (const connection of this.open.filter((c) => c.key)) {
      connection.sendDocuments([{ type: 'fault', Faults: faults.length, Detail: faults }]);
    }
  }

  /** The cloud heartbeat, a single space. */
  heartbeat() {
    for (const connection of this.open) {
      connection.deliver(' ');
    }
  }

  onSet(connection, areas, force) {
    const behaviour = this.options.setBehaviour ?? 'arm';
    if (behaviour === 'ignore') {
      return;
    }
    for (const id of areas) {
      if (behaviour === 'refuse') {
        this.pushArea(id, { V: 6, S: 'Set Cancelled' });
        continue;
      }
      this.pushArea(id, { V: 3, S: 'Setting' });
      setTimeout(
        () => this.pushArea(id, { V: 1, S: 'Set', LastSet: { U: 'Paul', D: '05/11/26 08:00:00' } }),
        this.setDelayMs,
      );
    }
    this.lastSet = { areas, force };
  }

  onUnset(connection, areas) {
    for (const id of areas) {
      this.pushArea(id, { V: 0, S: 'Unset', LastUnSet: { U: 'Paul', D: '05/11/26 18:00:00' } });
    }
  }

  onOutput(connection, id, on) {
    const output = this.documents.outputs.find((item) => item.R === id);
    if (!output) {
      return;
    }
    output.E = on ? 1 : 0;
    for (const c of this.open.filter((item) => item.key)) {
      c.sendDocuments([{ type: 'output', isnew: 0, Outputs: 1, Detail: [output] }]);
    }
  }
}
