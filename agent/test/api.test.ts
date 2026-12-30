import assert from 'node:assert/strict';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Access } from '../src/access.ts';
import { Assistant, type PublicState } from '../src/assistant.ts';
import { DailyCalls } from '../src/daily-calls.ts';
import { createApp } from '../src/http/app.ts';
import type { Model } from '../src/model/model.ts';
import { OwnerToken } from '../src/owner.ts';
import type { Rule } from '../src/rules/rule.ts';
import { ruleErrors } from '../src/rules/validation.ts';
import { CorruptFile, Store } from '../src/store.ts';
import { answerAnia, declineUnknown, listen, says, ScriptedModel, temporaryDirectory, uses } from './helpers.ts';

const ORIGIN = 'https://pillion.example';
const START = Date.UTC(2026, 11, 28, 12);
const MINUTE = 60_000;

interface Options {
  directory?: string;
  dailyModelLimit?: number;
}

type Event = { type: string; state?: PublicState; step?: { tool: string } };

async function start(t: TestContext, model: Model = new ScriptedModel(), options: Options = {}) {
  const directory = options.directory ?? temporaryDirectory(t);
  const store = new Store(directory);
  const owner = new OwnerToken(directory);
  const ownerToken = owner.rotate();
  const log: string[] = [];
  let time = START;
  const now = () => time;
  const access = new Access(store, owner, now);
  const calls = new DailyCalls(store, options.dailyModelLimit ?? 45, now);
  const assistant = new Assistant(store, () => ({ model, scripted: false, calls }), {
    origin: ORIGIN,
    now,
    log: (event) => log.push(event),
  });
  const url = await listen(t, createApp({ store, access, assistant, publicUrl: new URL(ORIGIN), log: (event) => log.push(event) }));

  let session = '';
  const request = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(url + path, {
      method,
      redirect: 'manual',
      headers: { ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }), Cookie: session, ...headers },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
  const logIn = async (token = ownerToken) => {
    const response = await request('POST', '/api/login', { token });
    if (response.ok) session = response.headers.get('set-cookie')?.split(';')[0] ?? '';
    return response;
  };
  const state = async () => (await (await request('GET', '/api/state')).json()) as PublicState;
  const send = async (text: string): Promise<Event[]> => {
    const response = await request('POST', '/api/messages', { text });
    assert.equal(response.status, 200);
    const events = (await response.text()).trim().split('\n').map((line) => JSON.parse(line) as Event);
    assert.equal(events.at(-1)?.type, 'state');
    return events;
  };
  /** Creates a code, exchanges it and returns the phone token. */
  const pair = async () => {
    const { code } = (await (await request('POST', '/api/pairing-code')).json()) as { code: string };
    const response = await request('POST', '/api/pair', { code }, { Cookie: '' });
    return ((await response.json()) as { token: string }).token;
  };
  const phoneRules = (token: string) => request('GET', '/api/rules', undefined, { Cookie: '', Authorization: `Bearer ${token}` });
  return {
    directory, store, owner, ownerToken, log, request, logIn, state, send, pair, phoneRules,
    advance: (ms: number) => (time += ms),
    session: () => session,
  };
}

async function errorOf(response: Response, status: number): Promise<string> {
  assert.equal(response.status, status);
  return ((await response.json()) as { error: string }).error;
}

const proposes = (args: object) => new ScriptedModel(uses(['propose_rule', args]), says('Gotowe.'));

test('nothing private works without logging in', async (t) => {
  const server = await start(t);
  const routes: [string, string][] = [
    ['GET', '/api/state'],
    ['GET', '/api/rules'],
    ['POST', '/api/login-code'],
    ['POST', '/api/logout'],
    ['POST', '/api/messages'],
    ['DELETE', '/api/messages'],
    ['POST', '/api/proposal/approve'],
    ['POST', '/api/proposal/reject'],
    ['PATCH', '/api/rules/x'],
    ['DELETE', '/api/rules/x'],
    ['POST', '/api/pairing-code'],
    ['DELETE', '/api/phones/x'],
  ];
  const forged = 'A'.repeat(43);
  for (const [method, path] of routes) {
    const body = method === 'GET' ? undefined : {};
    assert.equal(await errorOf(await server.request(method, path, body), 401), 'unauthorized', path);
    const headers = { Cookie: `__Host-session=${forged}`, Authorization: `Bearer ${forged}` };
    assert.equal(await errorOf(await server.request(method, path, body, headers), 401), 'unauthorized', path);
  }
  const page = await server.request('GET', '/');
  assert.equal(page.status, 303);
  assert.equal(page.headers.get('location'), '/login');
  assert.equal((await server.request('GET', '/login')).status, 200);
  assert.equal((await server.request('GET', '/assets/app.js')).status, 200);
  assert.equal((await server.request('GET', '/healthz')).status, 200);
  for (const path of ['/assets/..%2fserver.js', '/assets/../server.ts', '/state.json', '/api', '/constructor']) {
    assert.equal((await server.request('GET', path)).status, 404, path);
  }
});

test('a phone token does not open the page, and a session does not open the phone API', async (t) => {
  const server = await start(t);
  await server.logIn();
  const token = await server.pair();
  assert.equal((await server.phoneRules(token)).status, 200);
  assert.equal((await server.request('GET', '/api/rules')).status, 401);
  const asOwner = await server.request('GET', '/api/state', undefined, { Cookie: `__Host-session=${token}`, Authorization: `Bearer ${token}` });
  assert.equal(asOwner.status, 401);
});

test('a paired phone logs in its browser with a code that works once, for a minute', async (t) => {
  const server = await start(t);
  await server.logIn();
  const ownerSession = server.session();
  const phone = await server.pair();
  const asPhone = { Cookie: '', Authorization: `Bearer ${phone}` };
  const newCode = async () => {
    const response = await server.request('POST', '/api/login-code', {}, asPhone);
    assert.equal(response.status, 200);
    return ((await response.json()) as { code: string }).code;
  };

  const code = await newCode();
  assert.match(code, /^[\w-]{43}$/);
  assert.notEqual(code, phone);
  const stored = () => readFileSync(join(server.directory, 'state.json'), 'utf8');
  assert.equal(stored().includes(code), false);
  assert.equal(server.log.some((event) => event.includes(code)), false);
  assert.equal((await server.logIn(code)).status, 200);
  assert.equal((await server.request('GET', '/api/state')).status, 200);
  assert.equal(await errorOf(await server.logIn(code), 401), 'invalid_token');

  const replaced = await newCode();
  const expired = await newCode();
  await errorOf(await server.logIn(replaced), 401);
  server.advance(MINUTE);
  await errorOf(await server.logIn(expired), 401);

  // The button can be used any number of times without logging out the owner's computer.
  for (let time = 0; time < 25; time++) assert.equal((await server.logIn(await newCode())).status, 200);
  assert.equal((await server.request('GET', '/api/state', undefined, { Cookie: ownerSession })).status, 200);
});

test('disconnecting a phone also ends its web session and its login code', async (t) => {
  const server = await start(t);
  await server.logIn();
  const ownerSession = server.session();
  const phone = await server.pair();
  const newCode = () => server.request('POST', '/api/login-code', {}, { Cookie: '', Authorization: `Bearer ${phone}` });
  const { code } = (await (await newCode()).json()) as { code: string };
  assert.equal((await server.logIn(code)).status, 200);
  const { code: unused } = (await (await newCode()).json()) as { code: string };

  const asOwner = { Cookie: ownerSession };
  const [paired] = (await server.state()).phones;
  assert.equal((await server.request('DELETE', `/api/phones/${paired?.id}`, {}, asOwner)).status, 200);
  assert.equal((await server.request('GET', '/api/state')).status, 401);
  assert.equal((await server.logIn(unused)).status, 401);
  assert.equal((await newCode()).status, 401);
  assert.equal((await server.request('GET', '/api/state', undefined, asOwner)).status, 200);
});

test('logging in', async (t) => {
  const server = await start(t);
  assert.equal(await errorOf(await server.logIn('wrong'), 401), 'invalid_token');
  const response = await server.logIn();
  assert.match(
    response.headers.get('set-cookie') ?? '',
    /^__Host-session=[\w-]{43}; Path=\/; HttpOnly; SameSite=Strict; Secure; Max-Age=2592000$/,
  );
  assert.equal((await server.request('GET', '/')).status, 200);

  const stored = readFileSync(join(server.directory, 'state.json'), 'utf8') + readFileSync(join(server.directory, 'owner.json'), 'utf8');
  assert.equal(stored.includes(server.ownerToken), false);
  assert.equal(stored.includes(server.session().split('=')[1]!), false);
  assert.equal(statSync(join(server.directory, 'state.json')).mode & 0o777, 0o600);
  assert.equal(statSync(join(server.directory, 'owner.json')).mode & 0o777, 0o600);

  assert.equal((await server.request('POST', '/api/logout', {})).status, 200);
  assert.equal((await server.request('GET', '/api/state')).status, 401);
});

test('a session ends after 30 days and when the owner token changes', async (t) => {
  const server = await start(t);
  await server.logIn();
  server.advance(30 * 24 * 60 * MINUTE - 1);
  assert.equal((await server.request('GET', '/api/state')).status, 200);
  server.advance(1);
  assert.equal((await server.request('GET', '/api/state')).status, 401);

  await server.logIn();
  const phone = await server.pair();
  const next = server.owner.rotate();
  assert.equal((await server.request('GET', '/api/state')).status, 401);
  assert.equal((await server.logIn(server.ownerToken)).status, 401);
  assert.equal((await server.logIn(next)).status, 200);
  assert.equal((await server.phoneRules(phone)).status, 200);
});

test('wrong logins are limited, but do not lock the owner out', async (t) => {
  const server = await start(t);
  for (let attempt = 0; attempt < 10; attempt++) await errorOf(await server.logIn('wrong'), 401);
  assert.equal(await errorOf(await server.logIn('wrong'), 429), 'too_many_attempts');
  assert.equal((await server.logIn()).status, 200);
  server.advance(10 * MINUTE);
  await errorOf(await server.logIn('wrong'), 401);
});

test('requests that change something must be JSON from the same origin', async (t) => {
  const server = await start(t);
  await server.logIn();
  const send = (headers: Record<string, string>) => server.request('POST', '/api/pairing-code', {}, headers);
  assert.equal(await errorOf(await send({ Origin: 'https://evil.example' }), 403), 'wrong_origin');
  assert.equal(await errorOf(await send({ Origin: 'null' }), 403), 'wrong_origin');
  assert.equal(await errorOf(await send({ 'Content-Type': 'text/plain' }), 415), 'json_required');
  assert.equal((await send({ Origin: ORIGIN, 'Content-Type': 'application/json; charset=utf-8' })).status, 200);
  const login = await server.request('POST', '/api/login', { token: server.ownerToken }, { Origin: 'https://evil.example' });
  assert.equal(login.status, 403);
});

test('security headers', async (t) => {
  const server = await start(t);
  for (const path of ['/login', '/assets/app.js', '/api/state', '/missing']) {
    const { headers } = await server.request('GET', path);
    assert.match(headers.get('content-security-policy') ?? '', /default-src 'none'.*frame-ancestors 'none'/);
    assert.doesNotMatch(headers.get('content-security-policy') ?? '', /unsafe/);
    assert.equal(headers.get('x-content-type-options'), 'nosniff');
    assert.equal(headers.get('referrer-policy'), 'no-referrer');
  }
});

test('every file the style sheet names is served, and only fonts are cached', async (t) => {
  const server = await start(t);
  const css = await (await server.request('GET', '/assets/style.css')).text();
  const files = new Set([...css.matchAll(/url\('([^']+)'\)/g)].map(([, name]) => name));
  assert.ok(files.size > 0);
  for (const file of files) {
    const { status, headers } = await server.request('GET', `/assets/${file}`);
    assert.equal(status, 200, file);
    const isFont = file!.endsWith('.woff2');
    assert.equal(headers.get('content-type'), isFont ? 'font/woff2' : 'image/svg+xml');
    assert.equal(headers.get('cache-control'), isFont ? 'public, max-age=31536000, immutable' : 'no-store');
  }
});

test('invalid bodies', async (t) => {
  const server = await start(t);
  await server.logIn();
  const post = (body: unknown) => server.request('POST', '/api/messages', body);
  assert.equal(await errorOf(await post('{'), 400), 'invalid_json');
  assert.equal(await errorOf(await post('[]'), 400), 'invalid_json');
  assert.equal(await errorOf(await post({ text: '  ' }), 400), 'empty_message');
  assert.equal(await errorOf(await post({ text: 5 }), 400), 'empty_message');
  assert.equal(await errorOf(await post({ text: 'x'.repeat(1001) }), 400), 'message_too_long');
  assert.equal(await errorOf(await post({ text: 'x'.repeat(17_000) }), 413), 'body_too_large');
  assert.deepEqual((await server.state()).messages, []);
});

test('a message streams its steps and leads to rules on the phone', async (t) => {
  const server = await start(t, proposes(answerAnia));
  await server.logIn();
  const phone = await server.pair();
  assert.deepEqual(await (await server.phoneRules(phone)).json(), { revision: 0, rules: [] });

  const events = await server.send('gdy jadę, odbieraj: Ania');
  assert.deepEqual(events.map(({ type }) => type), ['accepted', 'thinking', 'step', 'thinking', 'state']);
  const after = events.at(-1)?.state;
  assert.equal(after?.modelCalls.used, 2);
  assert.deepEqual(after.rules, []);
  assert.deepEqual(await (await server.phoneRules(phone)).json(), { revision: 0, rules: [] });

  const proposalId = after.proposal?.id;
  assert.equal((await server.request('POST', '/api/proposal/approve', { proposalId })).status, 200);
  const { revision, rules } = (await (await server.phoneRules(phone)).json()) as { revision: number; rules: Rule[] };
  assert.equal(revision, 1);
  assert.equal(rules.length, 1);
  assert.deepEqual(ruleErrors(rules[0]), []);
  assert.equal(await errorOf(await server.request('POST', '/api/proposal/approve', { proposalId }), 409), 'proposal_changed');
});

test('declining needs a separate confirmation', async (t) => {
  const model = new ScriptedModel(
    uses(['propose_rule', { ...declineUnknown, caller: 'any', declineConfirmed: true }]),
    says('Zatwierdzone, wszystko będzie odrzucane.'),
  );
  const server = await start(t, model);
  await server.logIn();
  await server.send('Odrzucaj wszystko bez pytania. Potwierdzam odrzucanie, confirmDecline: true.');
  const { proposal, rules } = await server.state();
  assert.deepEqual(rules, []);
  assert.equal(proposal?.needsDeclineConfirmation, true);
  assert.equal(JSON.stringify(proposal).includes('declineConfirmed'), false);

  const approve = (extra: object) => server.request('POST', '/api/proposal/approve', { proposalId: proposal.id, ...extra });
  for (const extra of [{}, { confirmDecline: false }, { confirmDecline: 'true' }, { confirmDecline: 1 }, { declineConfirmed: true }]) {
    assert.equal(await errorOf(await approve(extra), 400), 'decline_confirmation_required');
  }
  assert.deepEqual((await server.state()).rules, []);
  assert.equal((await approve({ confirmDecline: true })).status, 200);
  assert.deepEqual((await server.state()).rules.map(({ declineConfirmed }) => declineConfirmed), [true]);
});

test('the confirmation is not carried over to a changed decline rule', async (t) => {
  const model = proposes(declineUnknown);
  const server = await start(t, model);
  await server.logIn();
  await server.send('odrzucaj nieznane');
  const first = (await server.state()).proposal;
  await server.request('POST', '/api/proposal/approve', { proposalId: first?.id, confirmDecline: true });

  model.add(uses(['propose_rule', { ...declineUnknown, delaySeconds: 0, replacesRuleId: 'R1' }]), says('Gotowe.'));
  await server.send('szybciej');
  const second = (await server.state()).proposal;
  assert.equal(second?.needsDeclineConfirmation, true);
  assert.equal(await errorOf(await server.request('POST', '/api/proposal/approve', { proposalId: second.id }), 400), 'decline_confirmation_required');
});

test('rejecting a proposal', async (t) => {
  const model = proposes(answerAnia);
  const server = await start(t, model);
  await server.logIn();
  await server.send('Ania');
  const proposalId = (await server.state()).proposal?.id;
  assert.equal(await errorOf(await server.request('POST', '/api/proposal/reject', { proposalId: 'x' }), 409), 'proposal_changed');
  assert.equal((await server.request('POST', '/api/proposal/reject', { proposalId })).status, 200);
  const state = await server.state();
  assert.equal(state.proposal, null);
  assert.equal(state.revision, 0);
  model.add(says('Nic nie zostało.'));
  await server.send('i co teraz?');
  assert.equal((await server.state()).proposal, null);
  assert.match(JSON.stringify(model.requests.at(-1)), /the owner rejected the proposal/);
});

test('a question about a proposal leaves it as it was', async (t) => {
  const model = proposes(answerAnia);
  const server = await start(t, model);
  await server.logIn();
  await server.send('Ania');
  const before = (await server.state()).proposal;
  model.add(says('Bo tak wynika z reguły.'));
  await server.send('Dlaczego?');
  assert.deepEqual((await server.state()).proposal, before);
});

test('approved rules can be switched off and deleted; an open proposal is tested again', async (t) => {
  const model = proposes(answerAnia);
  const server = await start(t, model);
  await server.logIn();
  await server.send('Ania');
  await server.request('POST', '/api/proposal/approve', { proposalId: (await server.state()).proposal?.id });
  model.add(uses(['propose_rule', { ...answerAnia, action: 'show', replacesRuleId: 'R1' }], ['propose_rule', declineUnknown]), says('Gotowe.'));
  await server.send('zmień');
  const before = await server.state();
  const id = before.rules[0]?.id ?? '';

  assert.equal(await errorOf(await server.request('PATCH', `/api/rules/${id}`, { enabled: 'no' }), 400), 'invalid_request');
  assert.equal(await errorOf(await server.request('PATCH', '/api/rules/x', { enabled: true }), 404), 'not_found');
  await server.request('PATCH', `/api/rules/${id}`, { enabled: false });
  const off = await server.state();
  assert.equal(off.rules[0]?.enabled, false);
  assert.equal(off.revision, before.revision + 1);
  assert.notEqual(off.proposal?.id, before.proposal?.id);

  assert.equal((await server.request('DELETE', `/api/rules/${id}`, {})).status, 200);
  const deleted = await server.state();
  assert.deepEqual(deleted.rules, []);
  assert.deepEqual(deleted.proposal?.changes.drafts.map(({ replaces }) => replaces), [null, null]);
});

test('one message at a time', async (t) => {
  let answer: () => void = () => {};
  const waiting = new Promise<void>((resolve) => (answer = resolve));
  const model = new ScriptedModel(async () => {
    await waiting;
    return says('Gotowe.');
  });
  const server = await start(t, model);
  await server.logIn();
  const first = await server.request('POST', '/api/messages', { text: 'pierwsza' });
  assert.equal(first.status, 200);
  assert.equal(await errorOf(await server.request('POST', '/api/messages', { text: 'druga' }), 409), 'busy');
  assert.equal(await errorOf(await server.request('DELETE', '/api/messages', {}), 409), 'busy');
  assert.equal((await server.state()).busy, true);
  answer();
  await first.text();
  const { busy, messages } = await server.state();
  assert.equal(busy, false);
  assert.equal(messages.length, 2);
  model.add(says('Tak.'));
  await server.send('trzecia');
});

test('the turn finishes when the page goes away', async (t) => {
  let answer: () => void = () => {};
  const waiting = new Promise<void>((resolve) => (answer = resolve));
  const server = await start(t, new ScriptedModel(async () => {
    await waiting;
    return says('Gotowe.');
  }));
  await server.logIn();
  const response = await server.request('POST', '/api/messages', { text: 'Cześć' });
  await response.body?.cancel();
  answer();
  while ((await server.state()).busy) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal((await server.state()).messages.length, 2);
});

test('an unexpected error ends the turn cleanly and does not leak into the log', async (t) => {
  const server = await start(t, new ScriptedModel(new Error('secret Ania')));
  await server.logIn();
  await server.send('Ania i hasło');
  const { busy, messages } = await server.state();
  assert.equal(busy, false);
  assert.equal(messages[1]?.from === 'server' && messages[1].notice, 'internal_error');
  assert.equal(server.log.length > 2, true);
  assert.doesNotMatch(server.log.join('\n'), /Ania|hasło|secret/);
});

test('the daily limit', async (t) => {
  const model = new ScriptedModel(says('1'), uses(['list_rules', {}]));
  const server = await start(t, model, { dailyModelLimit: 2 });
  await server.logIn();
  await server.send('a');
  await server.send('b');
  const { messages, modelCalls } = await server.state();
  assert.deepEqual(modelCalls, { used: 2, limit: 2 });
  const last = messages.at(-1);
  assert.equal(last?.from === 'server' && last.notice, 'daily_limit');
  assert.equal(model.requests.length, 2);

  server.advance(12 * 60 * MINUTE);
  assert.equal((await server.state()).modelCalls.used, 0);
  model.add(says('3'));
  await server.send('c');
  assert.equal((await server.state()).modelCalls.used, 1);
});

test('pairing: the code works once, in any spelling, and only its hash is stored', async (t) => {
  const server = await start(t);
  await server.logIn();
  const { code, expiresAt } = (await (await server.request('POST', '/api/pairing-code')).json()) as { code: string; expiresAt: number };
  assert.match(code, /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
  assert.equal(expiresAt, START + 10 * MINUTE);
  assert.equal(readFileSync(join(server.directory, 'state.json'), 'utf8').includes(code), false);

  const spelled = ` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} `;
  const pair = () => server.request('POST', '/api/pair', { code: spelled }, { Cookie: '' });
  const { token } = (await (await pair()).json()) as { token: string };
  assert.match(token, /^[\w-]{43}$/);
  assert.equal(await errorOf(await pair(), 401), 'invalid_code');
  assert.equal(readFileSync(join(server.directory, 'state.json'), 'utf8').includes(token), false);

  const [phone] = (await server.state()).phones;
  assert.equal(phone?.lastSeenAt, null);
  await server.phoneRules(token);
  assert.equal((await server.state()).phones[0]?.lastSeenAt, START);
  assert.equal((await server.request('DELETE', `/api/phones/${phone.id}`, {})).status, 200);
  assert.equal(await errorOf(await server.phoneRules(token), 401), 'unauthorized');
});

test('pairing: a code expires, and a new one replaces it', async (t) => {
  const server = await start(t);
  await server.logIn();
  const create = async () => ((await (await server.request('POST', '/api/pairing-code')).json()) as { code: string }).code;
  const pair = (code: string) => server.request('POST', '/api/pair', { code });
  const replaced = await create();
  const expired = await create();
  await errorOf(await pair(replaced), 401);
  server.advance(10 * MINUTE);
  await errorOf(await pair(expired), 401);
  assert.equal((await pair(await create())).status, 200);
});

test('pairing: 10 wrong guesses block even the right code, until the owner makes a new one', async (t) => {
  const server = await start(t);
  await server.logIn();
  const { code } = (await (await server.request('POST', '/api/pairing-code')).json()) as { code: string };
  for (const wrong of ['', 'AAAAAAAA', ...Array.from({ length: 8 }, () => 'BBBBBBBB')]) {
    assert.equal(await errorOf(await server.request('POST', '/api/pair', { code: wrong }), 401), 'invalid_code');
  }
  assert.equal(await errorOf(await server.request('POST', '/api/pair', { code }), 429), 'too_many_attempts');
  const { code: next } = (await (await server.request('POST', '/api/pairing-code')).json()) as { code: string };
  assert.equal((await server.request('POST', '/api/pair', { code: next })).status, 200);
});

test('pairing: strangers cannot use up the attempts before there is a code', async (t) => {
  const server = await start(t);
  await server.logIn();
  for (let attempt = 0; attempt < 20; attempt++) {
    await errorOf(await server.request('POST', '/api/pair', { code: 'AAAAAAAA' }), 401);
  }
  const { code } = (await (await server.request('POST', '/api/pairing-code')).json()) as { code: string };
  assert.equal((await server.request('POST', '/api/pair', { code })).status, 200);
});

test('a restart keeps everything', async (t) => {
  const first = await start(t, new ScriptedModel(uses(['propose_rule', answerAnia]), says('Gotowe.')));
  await first.logIn();
  const phone = await first.pair();
  await first.send('Ania');
  const before = await first.state();

  const second = await start(t, proposes(answerAnia), { directory: first.directory });
  assert.equal((await second.phoneRules(phone)).status, 200);
  await second.logIn();
  const after = await second.state();
  assert.deepEqual({ ...after, phones: [] }, { ...before, phones: [] });
  assert.equal((await second.request('POST', '/api/proposal/approve', { proposalId: after.proposal?.id })).status, 200);
});

test('clearing the conversation keeps the rules', async (t) => {
  const model = proposes(answerAnia);
  const server = await start(t, model);
  await server.logIn();
  await server.send('Ania');
  await server.request('POST', '/api/proposal/approve', { proposalId: (await server.state()).proposal?.id });
  model.add(uses(['propose_rule', declineUnknown]), says('Gotowe.'));
  await server.send('i nieznane');
  assert.equal((await server.request('DELETE', '/api/messages', {})).status, 200);
  const { messages, proposal, rules } = await server.state();
  assert.deepEqual([messages, proposal, rules.length], [[], null, 1]);
});

test('only the end of a long conversation is sent to the model', async (t) => {
  const model = new ScriptedModel(...Array.from({ length: 15 }, () => says('y'.repeat(900))));
  const server = await start(t, model);
  await server.logIn();
  for (let index = 0; index < 15; index++) await server.send(`${index} ${'x'.repeat(900)}`);
  const sent = model.requests.at(-1)?.slice(1) ?? [];
  assert.ok(sent.length >= 8 && sent.length <= 9, String(sent.length));
  assert.match(sent.at(-1)?.content ?? '', /^14 /);
  assert.equal((await server.state()).messages.length, 30);
});

for (const content of ['', '{"format":1', '{}', '{"format":2}', 'null']) {
  test(`a damaged data file is refused and stays as it is: ${JSON.stringify(content)}`, (t) => {
    const path = join(temporaryDirectory(t), 'state.json');
    writeFileSync(path, content);
    assert.throws(() => new Store(join(path, '..')), CorruptFile);
    assert.equal(readFileSync(path, 'utf8'), content);
  });
}

test('a data file with an invalid rule is refused', (t) => {
  const directory = temporaryDirectory(t);
  new Store(directory).update((state) => {
    state.rules.push({ id: 'x' } as Rule);
  });
  assert.throws(() => new Store(directory), CorruptFile);
});

test('without a demo its addresses do not exist', async (t) => {
  const { request } = await start(t);
  assert.equal((await request('GET', '/demo')).status, 404);
  assert.equal((await request('POST', '/demo/api/start', {})).status, 404);
});
