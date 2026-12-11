// -----------------------------------------------------------------------------
// Cloud relay control language (PROTOCOL.md §3.3–3.4).
//
// Requests are `<p>…</p>` envelopes with the app identity and a few
// type-specific tags, sent base64-wrapped (raw for CONN_TO_PANEL). Replies are
// plain text `<e>{letter}{separator}{data}</e>`. The app password travels in
// `<z>` (the cloud relays the session and needs it): never log a request.
// -----------------------------------------------------------------------------

import { wrap } from './frames.js';

export const LIVE_URL = 'wss://app.pyronixcloud.com:443';

// The app identity the HomeControl 2.0 Android app sends (§2).
export const APP_PROFILE = Object.freeze({
  appVersion: '6.03.001',
  appType: 16,
  osName: 'Android',
  osVersion: '14',
  networkType: 'Wifi',
  appLang: 'uk',
});

export const CLOUD_REQUESTS = Object.freeze({
  SUBSCRIPTION: 'subscription',
  REQ_PWD: 'req_pwd',
  CONN_TO_CLOUD: 'conn_to_cloud',
  CONN_TO_PANEL: 'conn_to_panel',
});

// The protocol does no XML escaping: refuse what would break the envelope.
const FORBIDDEN = /[<>&]/;

/**
 * Check the identity fields once, before any connection. Throws an Error
 * naming the field, never its value.
 */
export function validateIdentity(identity) {
  for (const key of ['appUser', 'panelId', 'deviceId', 'pushId', 'systemName', 'appPassword']) {
    const value = identity[key];
    if (typeof value !== 'string' || value.length === 0) {
      throw new Error(`${key} must not be empty`);
    }
    if (FORBIDDEN.test(value)) {
      throw new Error(`${key} must not contain '<', '>' or '&'`);
    }
  }
}

function typeTags(identity, kind) {
  if (kind === CLOUD_REQUESTS.SUBSCRIPTION) {
    return `<w>${identity.panelId}</w>`;
  }
  if (kind === CLOUD_REQUESTS.REQ_PWD) {
    return `<j>${identity.panelId}</j>`;
  }
  return `<a>${identity.panelId}</a><b>${identity.systemName}</b><z>${identity.appPassword}</z>`;
}

/** Build the WebSocket text of a cloud request. Contains the app password. */
export function buildRequest(identity, kind) {
  const p = APP_PROFILE;
  const xml =
    `<p><n>${identity.appUser}</n><u>${identity.pushId}</u>${typeTags(identity, kind)}` +
    `<i>${identity.deviceId}</i><l>${p.appVersion}</l><t>${p.appType}</t>` +
    `<m>${p.osName}</m><v>${p.osVersion}</v><c>${p.networkType}</c>` +
    `<lang>${p.appLang}</lang></p>`;
  if (kind === CLOUD_REQUESTS.CONN_TO_PANEL) {
    return `(${xml})`;
  }
  return wrap(Buffer.from(xml, 'utf8'));
}

/** The cloud heartbeat is a single whitespace character, nothing else. */
export function isHeartbeat(message) {
  return message.length === 1 && /\s/.test(message);
}

/**
 * Parse a `<e>` reply from wherever it starts; tolerates the short forms seen
 * live (`<e>u</e>`, `<e>j </e>`). Resolves `null` for a message without one.
 */
export function parseReply(message) {
  const start = message.indexOf('<e>');
  if (start < 0) {
    return null;
  }
  const bodyStart = start + 3;
  const end = message.indexOf('</e>', bodyStart);
  const body = end < 0 ? message.slice(bodyStart) : message.slice(bodyStart, end);
  return { letter: body.slice(0, 1), data: body.slice(2) };
}
