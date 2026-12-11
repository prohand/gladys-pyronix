// Test wiring: a service talking to the fake cloud, mirrored into the SDK's
// fake Gladys. No network, short delays.

import './quiet.js';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { createApp } from '../../src/app.js';
import { normalizeConfig } from '../../src/config.js';
import { PyronixClient } from '../../src/pyronix/client.js';
import { APP_PASSWORD, FakeCloud, PANEL_ID, USER_CODE } from './fakeCloud.js';

export const FAST_TIMEOUTS = { connect: 2000, dump: 100, confirm: 300, output: 100, silence: 2000 };

export const IDENTITY = {
  appUser: 'Gladys',
  panelId: PANEL_ID,
  appPassword: APP_PASSWORD,
  deviceId: '0123456789abcdef',
  pushId: 'gladys-pyronix',
  systemName: 'Gladys',
};

export function createClient(cloud, overrides = {}) {
  return new PyronixClient({
    identity: { ...IDENTITY, ...overrides.identity },
    userCode: overrides.userCode ?? USER_CODE,
    openSocket: cloud.openSocket,
    timeouts: { ...FAST_TIMEOUTS, ...overrides.timeouts },
  });
}

export function testConfig(overrides = {}) {
  return normalizeConfig({
    panel_id: PANEL_ID,
    app_password: APP_PASSWORD,
    user_code: USER_CODE,
    ...overrides,
  });
}

export function createService({ cloudOptions, options } = {}) {
  const cloud = new FakeCloud(cloudOptions);
  const gladys = createFakeGladys();
  // The handlers registered like in production, on the fake Gladys.
  const service = createApp(gladys, {
    createClient: (clientOptions) =>
      new PyronixClient({
        ...clientOptions,
        openSocket: cloud.openSocket,
        timeouts: FAST_TIMEOUTS,
      }),
    notPollingDelayMs: 1,
    reconnectMinMs: 5,
    reconnectMaxMs: 20,
    settleMs: 200,
    ...options,
  });
  return { cloud, gladys, service };
}

/** Resolve once `predicate()` is truthy (checked on every event loop turn). */
export async function until(predicate, timeoutMs = 2000) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('condition not reached in time');
    }
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}
