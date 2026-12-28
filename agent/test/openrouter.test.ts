import assert from 'node:assert/strict';
import type { IncomingHttpHeaders, ServerResponse } from 'node:http';
import { test, type TestContext } from 'node:test';
import { tools } from '../src/agent/tools.ts';
import { CallBudget, ModelUnavailable, OutOfCalls, type ChatMessage } from '../src/model/model.ts';
import { OpenRouter } from '../src/model/openrouter.ts';
import { listen } from './helpers.ts';

interface Received {
  url: string;
  headers: IncomingHttpHeaders;
  body: { model: string; messages: object[]; tools: object[] };
}
type Responder = (response: ServerResponse, model: string) => void;

const completion = (message: object) => JSON.stringify({ choices: [{ message, finish_reason: 'stop' }] });
const ok: Responder = (response) => response.end(completion({ role: 'assistant', content: 'Hi' }));
const status = (code: number): Responder => (response) => response.writeHead(code).end('{"error":{"message":"no"}}');
const body = (text: string): Responder => (response) => response.end(text);

async function fakeOpenRouter(t: TestContext, respond: Record<string, Responder>) {
  const received: Received[] = [];
  const url = await listen(t, (request, response) => {
    let text = '';
    request.on('data', (chunk: Buffer) => (text += chunk.toString()));
    request.on('end', () => {
      const parsed = JSON.parse(text) as Received['body'];
      received.push({ url: request.url ?? '', headers: request.headers, body: parsed });
      respond[parsed.model]?.(response, parsed.model);
    });
  });
  const log: string[] = [];
  let now = 0;
  const client = new OpenRouter({
    baseUrl: `${url}/v1/gateway/openrouter/abc/api/v1`,
    models: Object.keys(respond),
    log: (event) => log.push(event),
    timeoutMs: 200,
    now: () => now,
  });
  let daily = 0;
  const newBudget = (limit = 100) => new CallBudget(() => (daily < limit ? ((daily += 1), true) : false));
  return {
    client,
    received,
    log,
    newBudget,
    models: () => received.map((request) => request.body.model),
    daily: () => daily,
    advance: (ms: number) => (now += ms),
  };
}

const hello: ChatMessage[] = [
  { role: 'system', content: 'Rules' },
  { role: 'user', content: 'Hello' },
];

test('sends an OpenAI-compatible request without any key', async (t) => {
  const fake = await fakeOpenRouter(t, { 'a:free': ok });
  const messages: ChatMessage[] = [
    ...hello,
    { role: 'user', content: 'Again' },
    { role: 'assistant', content: '', toolCalls: [{ id: 'call00001', name: 'list_rules', arguments: '{}' }] },
    { role: 'tool', toolCallId: 'call00001', content: '{"ok":true}' },
  ];
  assert.deepEqual(await fake.client.complete(messages, tools, fake.newBudget()), { text: 'Hi', toolCalls: [] });
  const [request] = fake.received;
  assert.equal(request?.url, '/v1/gateway/openrouter/abc/api/v1/chat/completions');
  assert.equal(request.headers.authorization, undefined);
  assert.equal(request.headers['content-type'], 'application/json');
  assert.deepEqual(request.body.messages, [
    { role: 'system', content: 'Rules' },
    { role: 'user', content: 'Hello\n\nAgain' },
    {
      role: 'assistant',
      content: '',
      tool_calls: [{ id: 'call00001', type: 'function', function: { name: 'list_rules', arguments: '{}' } }],
    },
    { role: 'tool', tool_call_id: 'call00001', content: '{"ok":true}' },
  ]);
  assert.equal(request.body.tools.length, tools.length);
});

test('reads several tool calls, and arguments that are not text', async (t) => {
  const call = (name: string, args: unknown) => ({ id: 'x', type: 'function', function: { name, arguments: args } });
  const message = { content: null, tool_calls: [call('list_rules', '{}'), call('ask_user', { question: 'Who?' }), 'junk'] };
  const fake = await fakeOpenRouter(t, { 'a:free': body(completion(message)) });
  assert.deepEqual((await fake.client.complete(hello, tools, fake.newBudget())).toolCalls, [
    { name: 'list_rules', arguments: '{}' },
    { name: 'ask_user', arguments: '{"question":"Who?"}' },
  ]);
});

const failures: [string, Responder][] = [
  ['429', status(429)],
  ['500', status(500)],
  ['404', status(404)],
  ['a timeout', () => {}],
  ['a stalled body', (response) => void response.write('{"choices":')],
  ['a dropped connection', (response) => void response.destroy()],
  ['a redirect', (response) => response.writeHead(302, { Location: 'http://127.0.0.1:1/' }).end()],
  ['not JSON', body('<html>')],
  ['an error with status 200', body('{"error":{"code":429}}')],
  ['an empty answer', body(completion({ content: '' }))],
];
for (const [name, failure] of failures) {
  test(`falls back to the next model and counts both attempts: ${name}`, async (t) => {
    const fake = await fakeOpenRouter(t, { 'a:free': failure, 'b:free': ok });
    const budget = fake.newBudget();
    assert.equal((await fake.client.complete(hello, tools, budget)).text, 'Hi');
    assert.deepEqual(fake.models(), ['a:free', 'b:free']);
    assert.equal(budget.used, 2);
    assert.equal(fake.daily(), 2);
    assert.equal(fake.log.length, 1);
  });
}

test('a model that failed is tried last for a minute', async (t) => {
  const fake = await fakeOpenRouter(t, { 'a:free': status(429), 'b:free': ok });
  const budget = fake.newBudget();
  await fake.client.complete(hello, tools, budget);
  await fake.client.complete(hello, tools, budget);
  assert.deepEqual(fake.models(), ['a:free', 'b:free', 'b:free']);
  fake.advance(60_000);
  await fake.client.complete(hello, tools, budget);
  assert.deepEqual(fake.models().slice(3), ['a:free', 'b:free']);
});

test('gives up when every model failed', async (t) => {
  const fake = await fakeOpenRouter(t, { 'a:free': status(429), 'b:free': status(503) });
  await assert.rejects(fake.client.complete(hello, tools, fake.newBudget()), ModelUnavailable);
  assert.equal(fake.received.length, 2);
});

test('does not try other models when access is refused', async (t) => {
  const fake = await fakeOpenRouter(t, { 'a:free': status(403), 'b:free': ok });
  await assert.rejects(fake.client.complete(hello, tools, fake.newBudget()), ModelUnavailable);
  assert.deepEqual(fake.models(), ['a:free']);
});

test('fallbacks stop at 6 calls per message', async (t) => {
  const fake = await fakeOpenRouter(t, Object.fromEntries([1, 2, 3, 4].map((n) => [`${n}:free`, status(429)])));
  const budget = fake.newBudget();
  await assert.rejects(fake.client.complete(hello, tools, budget), ModelUnavailable);
  await assert.rejects(fake.client.complete(hello, tools, budget), ModelUnavailable);
  assert.equal(fake.received.length, 6);
  await assert.rejects(fake.client.complete(hello, tools, budget), (error) => error instanceof OutOfCalls && error.reason === 'step_limit');
  assert.equal(fake.received.length, 6);
});

test('fallbacks stop at the daily limit', async (t) => {
  const fake = await fakeOpenRouter(t, { 'a:free': status(429), 'b:free': ok });
  await assert.rejects(
    fake.client.complete(hello, tools, fake.newBudget(1)),
    (error) => error instanceof OutOfCalls && error.reason === 'daily_limit',
  );
  assert.equal(fake.received.length, 1);
});
