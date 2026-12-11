import './helpers/quiet.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { ALARM_OVERVIEW_WIDGET, buildOverview } from '../src/widgets.js';
import { createService, testConfig, until } from './helpers/setup.js';

test('the widget shows the areas, the inputs, the faults and the connection', async () => {
  const { gladys, service, cloud } = createService();
  await service.start(testConfig({ connection_mode: 'persistent' }));
  try {
    await until(() => service.client?.connected);
    cloud.pushInput(1, { V: 1 });
    cloud.pushArea(1, { V: 2 });
    await until(
      () => service.state.areas.get(1).status === 2 && service.state.inputs.get(1).state === 1,
    );
    const ack = await gladys.fake.widgetGet(ALARM_OVERVIEW_WIDGET, {
      settings: {},
      language: 'fr',
      units: 'metric',
    });
    assert.equal(ack.success, true);
    const content = ack.data.content;
    // [] = rendered exactly as sent: nothing dropped, truncated or trimmed.
    assert.deepEqual(validateWidgetContent(content), []);
    const values = content.components.filter((c) => c.type === 'value').map((c) => c.value);
    assert.deepEqual(values, ['1/2', 1, 0]);
    const status = content.components.find((c) => c.type === 'status');
    assert.deepEqual(
      status.items.map((item) => [item.label.en ?? item.label, item.value.en, item.color]),
      [
        ['Pyronix Cloud', 'Connected', 'success'],
        ['House (A)', 'Disarmed', 'success'],
        ['Garage (B)', 'Alarm', 'danger'],
      ],
    );
    assert.ok(
      gladys.fake.widgetRefreshes.includes(ALARM_OVERVIEW_WIDGET),
      'changes nudge the widget',
    );
  } finally {
    await service.stop();
  }
});

test('the refresh button reads the panel and answers with a toast', async () => {
  const { gladys, service, cloud } = createService();
  await service.start(testConfig({ poll_frequency: 3600 }));
  try {
    await until(() => service.state);
    await until(() => cloud.open.length === 0);
    const sessions = cloud.connections.length;
    const ack = await gladys.fake.widgetAction(
      ALARM_OVERVIEW_WIDGET,
      'refresh',
      {},
      { settings: {} },
    );
    assert.equal(ack.success, true);
    assert.equal(ack.data.message.es, 'Estado de la central actualizado.');
    assert.equal(cloud.connections.length, sessions + 1);
    const unknown = await gladys.fake.widgetAction(
      ALARM_OVERVIEW_WIDGET,
      'arm',
      {},
      { settings: {} },
    );
    assert.equal(unknown.success, false);
  } finally {
    await service.stop();
  }
});

test('before any data, the widget explains what is missing', () => {
  const unconfigured = buildOverview({
    configured: false,
    connected: false,
    error: null,
    hasData: false,
    areas: [],
    openInputs: 0,
    faults: 0,
  });
  assert.deepEqual(validateWidgetContent(unconfigured), []);
  assert.match(unconfigured.components[0].text.en, /System ID/);
  assert.equal(
    unconfigured.components.some((c) => c.type === 'button'),
    false,
  );

  const failing = buildOverview({
    configured: true,
    connected: false,
    error: 'wrong_user_code',
    hasData: false,
    areas: [],
    openInputs: 0,
    faults: 0,
  });
  assert.deepEqual(validateWidgetContent(failing), []);
  assert.match(failing.components[0].text.de, /Benutzercode/);
});

test('a panel with many areas stays within the status budget', () => {
  const areas = Array.from({ length: 16 }, (_, id) => ({
    id,
    name: `Area ${id}`,
    status: 'set',
    armed: true,
  }));
  const content = buildOverview({
    configured: true,
    connected: true,
    error: null,
    hasData: true,
    areas,
    openInputs: 0,
    faults: 2,
  });
  assert.deepEqual(validateWidgetContent(content), []);
  assert.equal(content.components.find((c) => c.type === 'status').items.length, 10);
});
