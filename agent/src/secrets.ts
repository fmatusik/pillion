import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/** 43 characters, base64url of 32 random bytes. */
export const newToken = (): string => randomBytes(32).toString('base64url');

export const hashSecret = (secret: string): string => createHash('sha256').update(secret).digest('hex');

export function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Compares with every candidate, so the time does not depend on which one matches. */
export function findByHash<T>(items: readonly T[], hashOf: (item: T) => string, hash: string): T | undefined {
  let found: T | undefined;
  for (const item of items) if (sameHash(hashOf(item), hash)) found = item;
  return found;
}

const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 8;

export const newPairingCode = (): string =>
  Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

export const cleanPairingCode = (code: string): string => code.replace(/[\s-]/g, '').toUpperCase();
