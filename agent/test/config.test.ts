import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigError, readConfig } from '../src/config.ts';

const base = { OPENROUTER_BASE_URL: 'http://sprite.internal/v1/gateway/openrouter/abc/' };

test('defaults', () => {
  const config = readConfig(base);
  assert.equal(config.port, 8080);
  assert.equal(config.dailyModelLimit, 45);
  assert.equal(config.demoModelLimit, null);
  assert.equal(config.publicUrl.origin, 'http://localhost:8080');
  assert.ok(config.model.kind === 'openrouter');
  assert.equal(config.model.baseUrl, 'http://sprite.internal/v1/gateway/openrouter/abc');
  assert.equal(config.model.models.length, 3);
});

test('models are separated by commas or spaces', () => {
  const { model } = readConfig({ ...base, OPENROUTER_MODELS: ' a/b:free, c/d:free e/f:free ' });
  assert.ok(model.kind === 'openrouter');
  assert.deepEqual(model.models, ['a/b:free', 'c/d:free', 'e/f:free']);
});

const refused: [string, Record<string, string>][] = [
  ['a paid model', { ...base, OPENROUTER_MODELS: 'openai/gpt-5' }],
  ['one paid model among free ones', { ...base, OPENROUTER_MODELS: 'a/b:free,openai/gpt-5' }],
  ['a model that only looks free', { ...base, OPENROUTER_MODELS: 'a/b:free:nitro' }],
  ['a paid model after a space', { ...base, OPENROUTER_MODELS: 'a/b:free openai/gpt-5' }],
  ['no models', { ...base, OPENROUTER_MODELS: ' , ' }],
  ['no base URL', {}],
  ['credentials in the base URL', { OPENROUTER_BASE_URL: 'https://user:key@openrouter.ai/api/v1' }],
  ['another protocol', { OPENROUTER_BASE_URL: 'file:///etc/passwd' }],
  ['a bad port', { ...base, PORT: '80a' }],
  ['a public URL with a path', { ...base, PUBLIC_URL: 'https://example.org/app' }],
  ['a fake model in production', { FAKE_MODEL: '1', NODE_ENV: 'production' }],
];
for (const [name, env] of refused) {
  test(`refuses ${name}`, () => {
    assert.throws(() => readConfig(env), ConfigError);
  });
}

test('the fake model needs no base URL', () => {
  assert.equal(readConfig({ FAKE_MODEL: '1' }).model.kind, 'demo');
});

test('the public demo can have no model calls', () => {
  assert.equal(readConfig({ ...base, DEMO_MODEL_LIMIT: '0' }).demoModelLimit, 0);
  assert.equal(readConfig({ ...base, DEMO_MODEL_LIMIT: '25' }).demoModelLimit, 25);
  assert.throws(() => readConfig({ ...base, DAILY_MODEL_LIMIT: '0' }), ConfigError);
});
