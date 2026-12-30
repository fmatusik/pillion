export interface Config {
  port: number;
  dataDir: string;
  publicUrl: URL;
  dailyModelLimit: number;
  /** Model calls a day that all visitors of the public demo share. 0 is a demo with the script only, null no demo. */
  demoModelLimit: number | null;
  model: { kind: 'demo' } | { kind: 'openrouter'; baseUrl: string; models: string[] };
}

export class ConfigError extends Error {}

/** Free models that called a tool correctly through the connector on 29 December 2026. */
const DEFAULT_MODELS = 'nvidia/nemotron-3.5-super-vl:free recursive/flint-v1.1:free nvidia/nemotron-3.5-lightning:free';

type Environment = Record<string, string | undefined>;

export function readConfig(env: Environment): Config {
  const port = wholeNumber(env, 'PORT', 8080, 65_535);
  return {
    port,
    dataDir: dataDir(env),
    publicUrl: publicUrl(env, port),
    dailyModelLimit: wholeNumber(env, 'DAILY_MODEL_LIMIT', 45, 100_000),
    demoModelLimit: env['DEMO_MODEL_LIMIT'] ? wholeNumber(env, 'DEMO_MODEL_LIMIT', 0, 100_000, 0) : null,
    model: modelConfig(env),
  };
}

export function dataDir(env: Environment): string {
  return env['DATA_DIR'] || 'data';
}

export function publicUrl(env: Environment, port = wholeNumber(env, 'PORT', 8080, 65_535)): URL {
  const url = httpUrl('PUBLIC_URL', env['PUBLIC_URL'] || `http://localhost:${port}`);
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    throw new ConfigError('PUBLIC_URL must be only an origin, such as https://example.org');
  }
  return url;
}

function modelConfig(env: Environment): Config['model'] {
  if (env['FAKE_MODEL'] === '1') {
    if (env['NODE_ENV'] === 'production') throw new ConfigError('FAKE_MODEL is not allowed when NODE_ENV=production');
    return { kind: 'demo' };
  }
  const models = (env['OPENROUTER_MODELS'] || DEFAULT_MODELS)
    // `sprite-env` splits the values of --env at commas, so spaces work too.
    .split(/[\s,]+/)
    .filter((model) => model !== '');
  const paid = models.filter((model) => !/^\S+:free$/.test(model));
  if (paid.length > 0) throw new ConfigError(`OPENROUTER_MODELS: only ids ending in ":free" are allowed, not ${paid.join(', ')}`);
  if (models.length === 0) throw new ConfigError('OPENROUTER_MODELS is empty');

  const base = env['OPENROUTER_BASE_URL'];
  if (!base) throw new ConfigError('OPENROUTER_BASE_URL is not set (or set FAKE_MODEL=1 to try the page without a model)');
  const url = httpUrl('OPENROUTER_BASE_URL', base);
  if (url.search !== '' || url.hash !== '') throw new ConfigError('OPENROUTER_BASE_URL must not have a query or fragment');
  return { kind: 'openrouter', baseUrl: url.href.replace(/\/+$/, ''), models };
}

function httpUrl(name: string, value: string): URL {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url === null || !['http:', 'https:'].includes(url.protocol)) throw new ConfigError(`${name} is not an http(s) URL`);
  if (url.username !== '' || url.password !== '') throw new ConfigError(`${name} must not contain credentials`);
  return url;
}

function wholeNumber(env: Environment, name: string, fallback: number, max: number, min = 1): number {
  const text = env[name];
  if (!text) return fallback;
  const value = Number(text);
  if (!/^\d+$/.test(text) || value < min || value > max) throw new ConfigError(`${name} must be a whole number from ${min} to ${max}`);
  return value;
}
