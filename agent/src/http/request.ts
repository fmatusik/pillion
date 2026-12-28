import type { IncomingMessage } from 'node:http';
import { isObject } from '../json.ts';

const MAX_BODY_BYTES = 16 * 1024;

/** Ends a request with a machine readable error code. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export async function readJsonObject(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'body_too_large');
    chunks.push(chunk);
  }
  let value: unknown;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid_json');
  }
  if (!isObject(value)) throw new HttpError(400, 'invalid_json');
  return value;
}

/** Browsers send Origin with every request that another site could forge. */
export function requireSameOrigin(request: IncomingMessage, origin: string): void {
  const sent = request.headers.origin;
  if (sent !== undefined && sent !== origin) throw new HttpError(403, 'wrong_origin');
}

export function requireJsonType(request: IncomingMessage): void {
  const type = request.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') throw new HttpError(415, 'json_required');
}

export function bearerToken(request: IncomingMessage): string | null {
  return /^Bearer ([\w-]{43})$/i.exec(request.headers.authorization ?? '')?.[1] ?? null;
}

export function cookie(request: IncomingMessage, name: string): string | null {
  for (const pair of (request.headers.cookie ?? '').split(';')) {
    const [key, value] = pair.trim().split('=', 2);
    if (key === name && value !== undefined) return value;
  }
  return null;
}
