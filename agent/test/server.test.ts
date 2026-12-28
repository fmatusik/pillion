import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { PublicState } from '../src/assistant.ts';
import { temporaryDirectory } from './helpers.ts';

const script = (name: string) => new URL(`../src/${name}`, import.meta.url).pathname;

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  return port;
}

function launch(t: TestContext, env: Record<string, string>): { child: ChildProcess; output: () => string } {
  const child = spawn(process.execPath, [script('server.ts')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  t.after(() => child.kill('SIGKILL'));
  return { child, output: () => output };
}

async function ready(url: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const response = await fetch(`${url}/healthz`).catch(() => null);
    if (response?.ok) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail('the server did not start');
}

test('the real server: login link, message, approval, phone, SIGTERM, restart', async (t) => {
  const directory = join(temporaryDirectory(t), 'data');
  const port = await freePort();
  const url = `http://localhost:${port}`;
  const env = { FAKE_MODEL: '1', PORT: String(port), DATA_DIR: directory };
  assert.throws(() => execFileSync(process.execPath, [script('owner-link.ts')], { env, stdio: 'pipe' }), /No owner\.json/);
  assert.equal(existsSync(directory), false);

  const first = launch(t, env);
  await ready(url);
  const link = execFileSync(process.execPath, [script('owner-link.ts')], { env, encoding: 'utf8' }).trim();
  assert.match(link, new RegExp(`^${url}/login#[\\w-]{43}$`));

  const json = { 'Content-Type': 'application/json', Origin: url };
  const login = await fetch(`${url}/api/login`, { method: 'POST', headers: json, body: JSON.stringify({ token: link.split('#')[1] }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
  assert.match(cookie, /^session=/);
  const post = (path: string, body: object) =>
    fetch(url + path, { method: 'POST', headers: { ...json, Cookie: cookie }, body: JSON.stringify(body) });

  await (await post('/api/messages', { text: 'Gdy jadę, odbieraj od żony, a resztę tylko pokazuj' })).text();
  const answered = await (await post('/api/messages', { text: 'Ania' })).text();
  const { state } = JSON.parse(answered.trim().split('\n').at(-1) ?? '') as { state: PublicState };
  assert.equal(state.demo, true);
  assert.equal(state.messages[1]?.from === 'agent' && state.messages[1].question, true);
  assert.equal(state.proposal?.changes.drafts.length, 2);
  assert.equal((await post('/api/proposal/approve', { proposalId: state.proposal.id })).status, 200);
  const { code } = (await (await post('/api/pairing-code', {})).json()) as { code: string };
  const { token } = (await (await post('/api/pair', { code })).json()) as { token: string };

  first.child.kill('SIGTERM');
  assert.deepEqual(await once(first.child, 'exit'), [0, null]);
  assert.doesNotMatch(first.output(), new RegExp(`Ania|żon|${code}|${token}`));

  launch(t, env);
  await ready(url);
  const rules = await fetch(`${url}/api/rules`, { headers: { Authorization: `Bearer ${token}` } });
  const body = (await rules.json()) as { revision: number; rules: unknown[] };
  assert.deepEqual([body.revision, body.rules.length], [1, 2]);
});

test('the server does not start with a damaged data file', async (t) => {
  const directory = temporaryDirectory(t);
  const path = join(directory, 'state.json');
  writeFileSync(path, '{"format":1,');
  const { child, output } = launch(t, { FAKE_MODEL: '1', PORT: String(await freePort()), DATA_DIR: directory });
  assert.deepEqual(await once(child, 'close'), [1, null]);
  assert.match(output(), /is damaged\. It was not changed/);
  assert.equal(readFileSync(path, 'utf8'), '{"format":1,');
});

test('the server does not start with a model that is not free', async (t) => {
  const { child, output } = launch(t, {
    OPENROUTER_BASE_URL: 'http://127.0.0.1:1',
    OPENROUTER_MODELS: 'openai/gpt-5',
    DATA_DIR: temporaryDirectory(t),
  });
  assert.deepEqual(await once(child, 'close'), [1, null]);
  assert.match(output(), /only ids ending in ":free"/);
});
