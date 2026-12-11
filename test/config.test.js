import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, DEFAULT_CONFIG, configProblems, isConfigured } from '../src/config.js';

test('normalizeConfig returns the defaults when called with no argument', () => {
  assert.deepEqual(normalizeConfig(), DEFAULT_CONFIG);
});

test('normalizeConfig cleans what a form sends', () => {
  const config = normalizeConfig({
    panel_id: ' ab12 cd34 ',
    app_password: 'Secret',
    user_code: ' 1234 ',
    device_name: '  ',
    poll_frequency: '600',
    force_arm: 'true',
  });
  assert.equal(config.panel_id, 'AB12CD34');
  assert.equal(config.app_password, 'Secret', 'a password is kept as typed');
  assert.equal(config.user_code, '1234');
  assert.equal(config.device_name, 'Gladys');
  assert.equal(config.poll_frequency, 600);
  assert.equal(config.force_arm, true);
});

test('the refresh interval stays within the manifest bounds', () => {
  assert.equal(normalizeConfig({ poll_frequency: 5 }).poll_frequency, 60);
  assert.equal(normalizeConfig({ poll_frequency: 99999 }).poll_frequency, 3600);
  assert.equal(normalizeConfig({ poll_frequency: 'abc' }).poll_frequency, 120);
});

test('an unknown connection mode falls back to on demand', () => {
  assert.equal(normalizeConfig({ connection_mode: 'persistent' }).connection_mode, 'persistent');
  assert.equal(normalizeConfig({ connection_mode: 'other' }).connection_mode, 'on_demand');
});

test('isConfigured and configProblems check the credentials without echoing them', () => {
  assert.equal(isConfigured(normalizeConfig()), false);
  const good = normalizeConfig({ panel_id: 'AB12CD34', app_password: 'pw', user_code: '1234' });
  assert.equal(isConfigured(good), true);
  assert.deepEqual(configProblems(good), []);
  const bad = normalizeConfig({ panel_id: 'AB12', app_password: 'p<w', user_code: '12x4' });
  const problems = configProblems(bad);
  assert.equal(problems.length, 3);
  assert.ok(problems.every((problem) => !problem.includes('p<w') && !problem.includes('12x4')));
});
