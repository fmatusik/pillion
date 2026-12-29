import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import { SESSION_MS, type Access, type Attempt } from '../access.ts';
import { describeFailure, Refused, type Assistant, type Refusal } from '../assistant.ts';
import type { Store } from '../store.ts';
import { loadAssets } from './assets.ts';
import { bearerToken, cookie, HttpError, readJsonObject, requireJsonType, requireSameOrigin } from './request.ts';

const MAX_MESSAGE_CHARACTERS = 1000;

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; " +
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

const REFUSAL_STATUS: Record<Refusal, number> = {
  busy: 409,
  not_found: 404,
  proposal_changed: 409,
  decline_confirmation_required: 400,
};

export interface AppOptions {
  store: Store;
  access: Access;
  assistant: Assistant;
  publicUrl: URL;
  log: (event: string) => void;
}

interface Exchange {
  request: IncomingMessage;
  response: ServerResponse;
  /** The last part of the path, for routes that end in an id. */
  id: string;
}

interface Route {
  /** `owner` needs a web session, `phone` a phone token. */
  access: 'public' | 'owner' | 'phone';
  handle: (exchange: Exchange) => void | Promise<void>;
}

export function createApp({ store, access, assistant, publicUrl, log }: AppOptions): RequestListener {
  const assets = loadAssets();
  const secure = publicUrl.protocol === 'https:';
  const sessionCookie = secure ? '__Host-session' : 'session';
  const cookieAttributes = `Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;

  const sendAsset = (response: ServerResponse, name: string): void => {
    const asset = assets.get(name);
    if (asset === undefined) throw new HttpError(404, 'not_found');
    response.writeHead(200, {
      'Content-Type': asset.type,
      'Content-Length': asset.body.length,
      ...(asset.type === 'font/woff2' && { 'Cache-Control': 'public, max-age=31536000, immutable' }),
    });
    response.end(asset.body);
  };
  const sendState = (response: ServerResponse): void => sendJson(response, 200, assistant.publicState());
  const isOwner = (request: IncomingMessage): boolean => {
    const token = cookie(request, sessionCookie);
    return token !== null && access.hasSession(token);
  };

  const routes: Record<string, Route> = {
    'GET /healthz': { access: 'public', handle: ({ response }) => sendJson(response, 200, { ok: true }) },
    'GET /login': { access: 'public', handle: ({ response }) => sendAsset(response, 'login.html') },
    'GET /assets/:id': { access: 'public', handle: ({ response, id }) => sendAsset(response, id) },
    'GET /': {
      access: 'public',
      handle: ({ request, response }) => {
        if (isOwner(request)) sendAsset(response, 'index.html');
        else response.writeHead(303, { Location: '/login' }).end();
      },
    },

    'POST /api/login': {
      access: 'public',
      handle: async ({ request, response }) => {
        requireSameOrigin(request, publicUrl.origin);
        requireJsonType(request);
        const { token } = await readJsonObject(request);
        const session = requireSuccess(access.logIn(typeof token === 'string' ? token : ''), 'invalid_token');
        response.setHeader('Set-Cookie', `${sessionCookie}=${session}; ${cookieAttributes}; Max-Age=${SESSION_MS / 1000}`);
        sendJson(response, 200, { ok: true });
      },
    },
    'POST /api/pair': {
      access: 'public',
      handle: async ({ request, response }) => {
        const { code } = await readJsonObject(request);
        const token = requireSuccess(access.pair(typeof code === 'string' ? code : ''), 'invalid_code');
        sendJson(response, 200, { token });
      },
    },

    'GET /api/rules': {
      access: 'phone',
      handle: ({ response }) => {
        const { revision, rules } = store.state;
        sendJson(response, 200, { revision, rules });
      },
    },

    'POST /api/login-code': {
      access: 'phone',
      handle: ({ request, response }) => {
        const code = access.createLoginCode(bearerToken(request) ?? '');
        if (code === null) throw new HttpError(401, 'unauthorized');
        sendJson(response, 200, { code });
      },
    },

    'GET /api/state': { access: 'owner', handle: ({ response }) => sendState(response) },
    'POST /api/logout': {
      access: 'owner',
      handle: ({ request, response }) => {
        access.logOut(cookie(request, sessionCookie) ?? '');
        response.setHeader('Set-Cookie', `${sessionCookie}=; ${cookieAttributes}; Max-Age=0`);
        sendJson(response, 200, { ok: true });
      },
    },
    'POST /api/messages': {
      access: 'owner',
      handle: async ({ request, response }) => {
        const text = readMessage(await readJsonObject(request));
        await streamTurn(response, text);
      },
    },
    'DELETE /api/messages': {
      access: 'owner',
      handle: ({ response }) => {
        assistant.clearConversation();
        sendState(response);
      },
    },
    'POST /api/proposal/approve': {
      access: 'owner',
      handle: async ({ request, response }) => {
        const { proposalId, confirmDecline } = await readJsonObject(request);
        assistant.approve(String(proposalId), confirmDecline === true);
        sendState(response);
      },
    },
    'POST /api/proposal/reject': {
      access: 'owner',
      handle: async ({ request, response }) => {
        const { proposalId } = await readJsonObject(request);
        assistant.reject(String(proposalId));
        sendState(response);
      },
    },
    'PATCH /api/rules/:id': {
      access: 'owner',
      handle: async ({ request, response, id }) => {
        const { enabled } = await readJsonObject(request);
        if (typeof enabled !== 'boolean') throw new HttpError(400, 'invalid_request');
        assistant.setRuleEnabled(id, enabled);
        sendState(response);
      },
    },
    'DELETE /api/rules/:id': {
      access: 'owner',
      handle: ({ response, id }) => {
        assistant.deleteRule(id);
        sendState(response);
      },
    },
    'POST /api/pairing-code': {
      access: 'owner',
      handle: ({ response }) => {
        const pairing = access.createPairingCode();
        if (pairing === null) throw new HttpError(409, 'too_many_phones');
        sendJson(response, 200, pairing);
      },
    },
    'DELETE /api/phones/:id': {
      access: 'owner',
      handle: ({ response, id }) => {
        if (!access.revokePhone(id)) throw new HttpError(404, 'not_found');
        sendState(response);
      },
    },
  };

  /** One JSON object per line: progress first, the new state last. */
  async function streamTurn(response: ServerResponse, text: string): Promise<void> {
    const emit = (event: object): void => {
      if (!response.destroyed) response.write(`${JSON.stringify(event)}\n`);
    };
    const turn = assistant.send(text, {
      onThinking: () => emit({ type: 'thinking' }),
      onStep: (step) => emit({ type: 'step', step }),
    });
    // The turn continues if the page goes away; its result is in the state the next time the page loads.
    response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' });
    emit({ type: 'accepted' });
    await turn;
    emit({ type: 'state', state: assistant.publicState() });
    response.end();
  }

  async function handle(request: IncomingMessage, response: ServerResponse, routeName: string, id: string) {
    const route = routes[routeName];
    if (route === undefined) throw new HttpError(404, 'not_found');
    if (route.access === 'phone') {
      const token = bearerToken(request);
      if (token === null || !access.isPhone(token)) throw new HttpError(401, 'unauthorized');
    }
    if (route.access === 'owner') {
      if (!isOwner(request)) throw new HttpError(401, 'unauthorized');
      if (request.method !== 'GET') {
        requireSameOrigin(request, publicUrl.origin);
        requireJsonType(request);
      }
    }
    await route.handle({ request, response, id });
  }

  return (request, response) => {
    const startedAt = performance.now();
    const { name, id } = matchRoute(request, routes);
    for (const [header, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(header, value);
    // Logs the route, not the path, because a path can hold an id or anything a stranger typed.
    response.on('close', () => {
      if (name !== 'GET /healthz') log(`${name} ${response.statusCode} ${Math.round(performance.now() - startedAt)}ms`);
    });

    handle(request, response, name, id).catch((error: unknown) => {
      const { status, code } = toHttpError(error);
      if (status === 500) log(`${name} failed: ${describeFailure(error)}`);
      if (response.headersSent) {
        response.end(`${JSON.stringify({ type: 'error', error: code })}\n`);
        return;
      }
      // The rest of a refused body is not read, so the connection cannot be used again.
      if (!request.complete) response.setHeader('Connection', 'close');
      sendJson(response, status, { error: code });
    });
  };
}

function matchRoute(request: IncomingMessage, routes: Record<string, Route>): { name: string; id: string } {
  const path = (request.url ?? '/').split('?')[0] ?? '/';
  const exact = `${request.method} ${path}`;
  if (Object.hasOwn(routes, exact)) return { name: exact, id: '' };
  const slash = path.lastIndexOf('/');
  const withId = `${request.method} ${path.slice(0, slash)}/:id`;
  if (Object.hasOwn(routes, withId)) return { name: withId, id: path.slice(slash + 1) };
  return { name: 'unknown route', id: '' };
}

function toHttpError(error: unknown): { status: number; code: string } {
  if (error instanceof HttpError) return error;
  if (error instanceof Refused) return { status: REFUSAL_STATUS[error.reason], code: error.reason };
  return { status: 500, code: 'internal_error' };
}

function requireSuccess(attempt: Attempt, invalidCode: string): string {
  if (attempt.ok) return attempt.token;
  if (attempt.reason === 'too_many_attempts') throw new HttpError(429, 'too_many_attempts');
  throw new HttpError(401, invalidCode);
}

function readMessage({ text }: Record<string, unknown>): string {
  const message = typeof text === 'string' ? text.trim() : '';
  if (message === '') throw new HttpError(400, 'empty_message');
  if (message.length > MAX_MESSAGE_CHARACTERS) throw new HttpError(400, 'message_too_long');
  return message;
}

function sendJson(response: ServerResponse, status: number, body: object): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}
