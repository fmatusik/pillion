import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Access } from '../src/access.ts';
import { Assistant, type PublicState } from '../src/assistant.ts';
import { DailyCalls } from '../src/daily-calls.ts';
import { Demo } from '../src/demo.ts';
import { createApp } from '../src/http/app.ts';
import { DemoModel } from '../src/model/demo.ts';
import { ModelUnavailable, type Model } from '../src/model/model.ts';
import { OwnerToken } from '../src/owner.ts';
import type { Decision } from '../src/rules/rule.ts';
import { Store } from '../src/store.ts';
import { answerAnia, declineUnknown, listen, says, ScriptedModel, temporaryDirectory, uses } from './helpers.ts';

const ORIGIN = 'https://pillion.example';
const HOUR = 60 * 60_000;

async function start(t: TestContext, ai: { model: Model; limit: number } | null = null) {
  const directory = temporaryDirectory(t);
  let time = Date.UTC(2026, 11, 30, 12);
  const now = () => time;
  const log: string[] = [];
  const shared = { origin: ORIGIN, now, log: (event: string) => log.push(event) };
  const store = new Store(directory);
  const owner = new OwnerToken(directory);
  const ownerToken = owner.rotate();
  const calls = new DailyCalls(store, 15, now);
  const assistant = new Assistant(store, () => ({ model: new ScriptedModel(), scripted: false, calls }), shared);
  const counter = new Store(join(directory, 'demo'));
  const demo = new Demo({
    ...shared,
    ai: ai && { model: ai.model, calls: new DailyCalls(counter, ai.limit, now) },
    script: new DemoModel(0),
  });
  const access = new Access(store, owner, now);
  const url = await listen(t, createApp({ store, access, assistant, demo, publicUrl: new URL(ORIGIN), log: shared.log }));

  const browser = () => {
    let cookie = '';
    const request = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const response = await fetch(url + path, {
        method,
        redirect: 'manual',
        headers: { ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }), Cookie: cookie, ...headers },
        ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
      });
      cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      return response;
    };
    const state = async () => (await (await request('GET', '/demo/api/state')).json()) as PublicState;
    const send = async (text: string) => {
      const response = await request('POST', '/demo/api/messages', { text });
      await response.text();
      return response.status;
    };
    const approve = async (confirmDecline?: boolean) =>
      (await request('POST', '/demo/api/proposal/approve', { proposalId: (await state()).proposal?.id, confirmDecline })).status;
    const call = async (callerName: string, riding = true) =>
      (await (await request('POST', '/demo/api/call', { callerName, riding })).json()) as Decision;
    const enter = async () => assert.equal((await request('POST', '/demo/api/start')).status, 200);
    return { request, state, send, approve, call, enter };
  };
  return { browser, store, directory, ownerToken, log, demo, pass: (ms: number) => (time += ms) };
}

test('demo: from a request to a test call', async (t) => {
  const visitor = (await start(t)).browser();
  assert.equal((await visitor.request('GET', '/demo')).status, 200);
  assert.equal((await visitor.request('GET', '/demo/api/state')).status, 401);
  await visitor.enter();

  assert.equal(await visitor.send('When I ride, answer Anna after 5 seconds'), 200);
  assert.deepEqual((await visitor.state()).rules, []);
  assert.equal((await visitor.call('Anna')).action, 'show');
  assert.equal(await visitor.approve(), 200);
  assert.deepEqual({ ...(await visitor.call('anna')), ruleId: '' }, { action: 'answer', delaySeconds: 5, ruleId: '' });
  assert.equal((await visitor.call('Anna', false)).action, 'show');
  assert.equal((await visitor.call('Mark')).action, 'show');
});

test('demo: declining needs the separate confirmation here too', async (t) => {
  const visitor = (await start(t)).browser();
  await visitor.enter();
  await visitor.send('Decline unknown numbers when I ride');
  assert.equal(await visitor.approve(), 400);
  assert.equal(await visitor.approve(true), 200);
  assert.equal((await visitor.call('')).action, 'decline');
});

test('demo: visitors do not see each other, the owner, or anything private', async (t) => {
  const server = await start(t);
  const [first, second] = [server.browser(), server.browser()];
  await first.enter();
  await second.enter();
  await first.send('Answer "Secret"');
  await first.approve();

  const other = await second.state();
  assert.deepEqual([other.rules, other.messages, other.phones], [[], [], []]);
  assert.deepEqual(server.store.state.rules, []);
  assert.deepEqual(server.store.state.messages, []);
  for (const path of ['/api/state', '/api/rules']) assert.equal((await first.request('GET', path)).status, 401, path);
  for (const path of ['/api/messages', '/api/pairing-code', '/api/login-code', '/api/proposal/approve']) {
    assert.equal((await first.request('POST', path)).status, 401, path);
  }
  for (const path of ['/demo/api/pairing-code', '/demo/api/login-code', '/demo/api/pair']) {
    assert.equal((await first.request('POST', path)).status, 404, path);
  }
  assert.equal((await first.request('GET', '/')).headers.get('location'), '/login');
  // Not even an empty file: what visitors do is never written to disk.
  assert.deepEqual(readdirSync(server.directory), ['owner.json']);
  assert.doesNotMatch(server.log.join('\n'), /Secret/);
});

test('demo: the session of the owner is not a sandbox', async (t) => {
  const server = await start(t);
  const browser = server.browser();
  assert.equal((await browser.request('POST', '/api/login', { token: server.ownerToken })).status, 200);
  assert.equal((await browser.request('GET', '/api/state')).status, 200);
  assert.equal((await browser.request('POST', '/demo/api/messages', { text: 'a' })).status, 401);
});

test('demo: only JSON from the same origin', async (t) => {
  const visitor = (await start(t)).browser();
  assert.equal((await visitor.request('POST', '/demo/api/start', {}, { Origin: 'https://evil.example' })).status, 403);
  await visitor.enter();
  assert.equal((await visitor.request('POST', '/demo/api/messages', { text: 'a' }, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await visitor.request('POST', '/demo/api/call', {}, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await visitor.request('POST', '/demo/api/call', { callerName: 'x'.repeat(101), riding: true })).status, 400);
  assert.equal((await visitor.request('POST', '/demo/api/call', { callerName: 'x', riding: 1 })).status, 400);
});

test('demo: a sandbox ends after two idle hours and when starting over', async (t) => {
  const server = await start(t);
  const visitor = server.browser();
  await visitor.enter();
  await visitor.send('Answer "Anna"');
  server.pass(1.9 * HOUR);
  assert.equal((await visitor.state()).messages.length, 2);
  server.pass(1.9 * HOUR);
  assert.equal((await visitor.state()).messages.length, 2);
  await visitor.enter();
  assert.equal((await visitor.state()).messages.length, 0);
  server.pass(2.1 * HOUR);
  assert.equal((await visitor.request('GET', '/demo/api/state')).status, 401);
});

test('demo: at most 200 sandboxes; the one unused for longest goes first', async (t) => {
  const { demo } = await start(t);
  const [first, second] = [demo.open(), demo.open()];
  demo.find(first);
  for (let i = 0; i < 199; i++) demo.open();
  assert.notEqual(demo.find(first), null);
  assert.equal(demo.find(second), null);
});

test('demo: a visitor can send 60 messages', async (t) => {
  const visitor = (await start(t)).browser();
  await visitor.enter();
  for (let i = 0; i < 60; i++) assert.equal(await visitor.send('Answer "Anna"'), 200);
  assert.equal(await visitor.send('Answer "Anna"'), 429);
});

test('demo: the shared AI calls are counted apart from the owner, then the script answers', async (t) => {
  const model = new ScriptedModel(uses(['propose_rule', answerAnia]), says('Gotowe.'), says('Hej.'));
  const server = await start(t, { model, limit: 8 });
  const [first, second] = [server.browser(), server.browser()];
  await first.enter();
  await second.enter();
  assert.equal((await first.state()).demo, false);
  await first.send('Gdy jadę, odbieraj od „Ania”');
  assert.equal(model.requests.length, 2);
  assert.equal(server.store.state.usage.calls, 0);

  // Six calls are left, enough for one more message.
  assert.equal((await second.state()).demo, false);
  await second.send('hej');
  assert.equal(model.requests.length, 3);
  assert.equal((await second.state()).demo, true);
  await second.send('Answer "Anna"');
  assert.equal(model.requests.length, 3);
  assert.notEqual((await second.state()).proposal, null);

  server.pass(12 * HOUR);
  await second.enter();
  assert.equal((await second.state()).demo, false);
});

test('demo: one visitor cannot use all AI calls in one sandbox', async (t) => {
  const model = new ScriptedModel(...Array.from({ length: 30 }, () => says('Hej.')));
  const visitor = (await start(t, { model, limit: 1000 })).browser();
  await visitor.enter();
  for (let i = 0; i < 20; i++) await visitor.send('hej');
  assert.equal(model.requests.length, 13);
  assert.equal((await visitor.state()).demo, true);
});

test('demo: after the models fail the script answers for ten minutes', async (t) => {
  const model = new ScriptedModel(new ModelUnavailable());
  const server = await start(t, { model, limit: 100 });
  const visitor = server.browser();
  await visitor.enter();
  await visitor.send('Answer "Anna"');
  const message = (await visitor.state()).messages.at(-1);
  assert.equal(message?.from === 'server' && message.notice, 'model_unavailable');
  assert.equal((await visitor.state()).demo, true);
  await visitor.send('Answer "Anna"');
  assert.notEqual((await visitor.state()).proposal, null);
  server.pass(10 * 60_000);
  assert.equal((await visitor.state()).demo, false);
});

test('demo: the model cannot confirm declining', async (t) => {
  const model = new ScriptedModel(uses(['propose_rule', declineUnknown]), says('Done.'));
  const visitor = (await start(t, { model, limit: 100 })).browser();
  await visitor.enter();
  await visitor.send('Decline unknown numbers');
  assert.equal((await visitor.state()).proposal?.needsDeclineConfirmation, true);
  assert.equal(await visitor.approve(), 400);
});

test('demo: the film is served in parts', async (t) => {
  const { request } = (await start(t)).browser();
  const whole = await request('GET', '/assets/film.mp4');
  const size = Number(whole.headers.get('content-length'));
  assert.equal(whole.status, 200);
  await whole.arrayBuffer();

  const part = await request('GET', '/assets/film.mp4', undefined, { Range: 'bytes=10-19' });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 10-19/${size}`);
  assert.equal((await part.arrayBuffer()).byteLength, 10);
  const rest = await request('GET', '/assets/film.mp4', undefined, { Range: `bytes=${size - 5}-` });
  assert.equal((await rest.arrayBuffer()).byteLength, 5);
  const beyond = await request('GET', '/assets/film.mp4', undefined, { Range: `bytes=${size}-` });
  assert.equal(beyond.status, 200);
  await beyond.arrayBuffer();
});
