// -----------------------------------------------------------------------------
// Integration configuration.
//
// Filled in by the user from the `config_schema` of
// `gladys-assistant-integration.json`; this module provides the defaults and
// normalizes the received object, so the rest of the code never deals with
// `undefined` or a number typed as a string.
// -----------------------------------------------------------------------------

import { isValidUserCode } from './pyronix/commands.js';

export const CONNECTION_MODES = Object.freeze({
  // Short sessions: one per refresh and per command. The HomeControl app
  // stays usable between them.
  ON_DEMAND: 'on_demand',
  // One permanent session: instant updates, but the HomeControl app cannot log
  // in while it is open (the panel accepts one remote session at a time).
  PERSISTENT: 'persistent',
});

// Defaults: they MUST match the `default` values of the manifest config_schema.
export const DEFAULT_CONFIG = {
  panel_id: '',
  app_password: '',
  user_code: '',
  // The "Device name" the panel and the Pyronix Cloud portal list this client
  // under (the app's "User Name" setting).
  device_name: 'Gladys',
  connection_mode: CONNECTION_MODES.ON_DEMAND,
  // Seconds between two reads in on-demand mode.
  poll_frequency: 120,
  // Arm even when an input is open, omitting it (what the HomeControl app does).
  force_arm: false,
};

const MIN_POLL = 60;
const MAX_POLL = 3600;

/**
 * Merge the user config with the defaults.
 * @param {Record<string, unknown>} raw config returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  const pollFrequency = Number(raw.poll_frequency ?? DEFAULT_CONFIG.poll_frequency);
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    // The System ID is upper-case in the app; a pasted one may carry spaces.
    panel_id: String(raw.panel_id ?? '')
      .replace(/\s+/g, '')
      .toUpperCase(),
    app_password: String(raw.app_password ?? ''),
    user_code: String(raw.user_code ?? '').trim(),
    device_name: String(raw.device_name ?? '').trim() || DEFAULT_CONFIG.device_name,
    connection_mode: Object.values(CONNECTION_MODES).includes(raw.connection_mode)
      ? raw.connection_mode
      : DEFAULT_CONFIG.connection_mode,
    poll_frequency: Number.isFinite(pollFrequency)
      ? Math.min(Math.max(pollFrequency, MIN_POLL), MAX_POLL)
      : DEFAULT_CONFIG.poll_frequency,
    force_arm: raw.force_arm === true || raw.force_arm === 'true',
  };
}

/** Whether the credentials needed to reach the panel are all filled in. */
export function isConfigured(config) {
  return Boolean(config.panel_id && config.app_password && config.user_code);
}

/**
 * Problems of a filled-in configuration, as English sentences naming the field
 * (never its value). Empty when the configuration is usable.
 */
export function configProblems(config) {
  const problems = [];
  if (!/^[A-Z0-9]{8}$/.test(config.panel_id)) {
    problems.push('the System ID must be 8 letters or digits');
  }
  if (!isValidUserCode(config.user_code)) {
    problems.push('the user code must be 1 to 8 digits');
  }
  for (const [key, value] of [
    ['app password', config.app_password],
    ['device name', config.device_name],
  ]) {
    if (/[<>&]/.test(value)) {
      problems.push(`the ${key} must not contain <, > or &`);
    }
  }
  return problems;
}
