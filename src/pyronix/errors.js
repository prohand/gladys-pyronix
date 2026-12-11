// -----------------------------------------------------------------------------
// Errors of the Pyronix client. Every error carries a stable `code`, used to
// pick the message shown to the user (src/messages.js) and the `reason` of the
// `connection_lost` scene trigger: never rename a code.
// -----------------------------------------------------------------------------

export const ERROR_CODES = Object.freeze({
  // Cloud relay replies (PROTOCOL.md §3.4).
  ACCESS_DENIED: 'access_denied',
  PANEL_BUSY: 'panel_busy',
  SUBSCRIPTION_EXPIRED: 'subscription_expired',
  PANEL_OFFLINE: 'panel_offline',
  UNKNOWN_REPLY: 'unknown_reply',
  // Panel session.
  WRONG_APP_PASSWORD: 'wrong_app_password',
  WRONG_USER_CODE: 'wrong_user_code',
  HANDSHAKE: 'handshake',
  PROTOCOL: 'protocol',
  TIMEOUT: 'timeout',
  NETWORK: 'network',
  NOT_CONNECTED: 'not_connected',
  // Commands.
  NOT_PERMITTED: 'not_permitted',
  SET_REFUSED: 'set_refused',
  UNKNOWN_AREA: 'unknown_area',
  // Configuration.
  NOT_CONFIGURED: 'not_configured',
  INVALID_CONFIG: 'invalid_config',
});

export class PyronixError extends Error {
  /**
   * @param {string} code one of ERROR_CODES
   * @param {string} message English, safe to log: never a credential
   * @param {object} [details] extra data (e.g. the faults of a refused set)
   */
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'PyronixError';
    this.code = code;
    this.details = details;
  }
}

// Cloud letters that end the connection attempt.
export const CLOUD_ERROR_LETTERS = Object.freeze({
  a: ERROR_CODES.ACCESS_DENIED,
  b: ERROR_CODES.PANEL_BUSY,
  i: ERROR_CODES.SUBSCRIPTION_EXPIRED,
  n: ERROR_CODES.PANEL_OFFLINE,
});
