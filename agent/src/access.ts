import { randomUUID } from 'node:crypto';
import type { OwnerToken } from './owner.ts';
import { cleanPairingCode, findByHash, hashSecret, newPairingCode, newToken, sameHash } from './secrets.ts';
import type { Store } from './store.ts';

export const SESSION_MS = 30 * 24 * 60 * 60_000;
export const PAIRING_CODE_MS = 10 * 60_000;
const MAX_SESSIONS = 20;
const MAX_PHONES = 10;
const LAST_SEEN_PRECISION_MS = 60_000;

const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 10 * 60_000;

/** Counts failures of the whole server, not per address. */
class FailureLimit {
  #failures: number[] = [];

  isReached(now: number): boolean {
    this.#failures = this.#failures.filter((at) => now - at < FAILURE_WINDOW_MS);
    return this.#failures.length >= MAX_FAILURES;
  }

  add(now: number): void {
    this.#failures.push(now);
  }

  reset(): void {
    this.#failures = [];
  }
}

export type Attempt = { ok: true; token: string } | { ok: false; reason: 'invalid' | 'too_many_attempts' };

/** Who may use the server: the owner's web sessions and paired phones. */
export class Access {
  readonly #store: Store;
  readonly #owner: OwnerToken;
  readonly #now: () => number;
  readonly #loginFailures = new FailureLimit();
  readonly #pairingFailures = new FailureLimit();

  constructor(store: Store, owner: OwnerToken, now: () => number) {
    this.#store = store;
    this.#owner = owner;
    this.#now = now;
  }

  /** A correct token works even during the limit: it cannot be guessed, and strangers must not lock the owner out. */
  logIn(ownerToken: string): Attempt {
    const now = this.#now();
    const ownerHash = this.#owner.hash();
    if (!sameHash(hashSecret(ownerToken), ownerHash)) {
      if (this.#loginFailures.isReached(now)) return { ok: false, reason: 'too_many_attempts' };
      this.#loginFailures.add(now);
      return { ok: false, reason: 'invalid' };
    }
    const token = newToken();
    this.#store.update((state) => {
      const valid = state.sessions.filter((session) => session.expiresAt > now && session.ownerHash === ownerHash);
      const session = { hash: hashSecret(token), ownerHash, expiresAt: now + SESSION_MS };
      state.sessions = [...valid, session].slice(-MAX_SESSIONS);
    });
    return { ok: true, token };
  }

  hasSession(token: string): boolean {
    const session = findByHash(this.#store.state.sessions, ({ hash }) => hash, hashSecret(token));
    return session !== undefined && session.expiresAt > this.#now() && sameHash(session.ownerHash, this.#owner.hash());
  }

  logOut(token: string): void {
    const hash = hashSecret(token);
    this.#store.update((state) => {
      state.sessions = state.sessions.filter((session) => session.hash !== hash);
    });
  }

  /** Returns the code. Only its hash is stored, and an older code stops working. */
  createPairingCode(): { code: string; expiresAt: number } | null {
    if (this.#store.state.phones.length >= MAX_PHONES) return null;
    const code = newPairingCode();
    const expiresAt = this.#now() + PAIRING_CODE_MS;
    this.#store.update((state) => {
      state.pairing = { codeHash: hashSecret(code), expiresAt };
    });
    // The limit protects one code. Guesses at an old one must not lock the owner out of the new one.
    this.#pairingFailures.reset();
    return { code, expiresAt };
  }

  pair(code: string): Attempt {
    const now = this.#now();
    const { pairing } = this.#store.state;
    // Without a valid code there is nothing to guess.
    if (pairing === null || pairing.expiresAt <= now) return { ok: false, reason: 'invalid' };
    if (this.#pairingFailures.isReached(now)) return { ok: false, reason: 'too_many_attempts' };
    if (!sameHash(pairing.codeHash, hashSecret(cleanPairingCode(code)))) {
      this.#pairingFailures.add(now);
      return { ok: false, reason: 'invalid' };
    }
    const token = newToken();
    this.#store.update((state) => {
      state.pairing = null;
      state.phones.push({ id: randomUUID(), tokenHash: hashSecret(token), pairedAt: now, lastSeenAt: null });
    });
    return { ok: true, token };
  }

  /** Checks a phone token and remembers when the phone was last here. */
  isPhone(token: string): boolean {
    const phone = findByHash(this.#store.state.phones, ({ tokenHash }) => tokenHash, hashSecret(token));
    if (phone === undefined) return false;
    const now = this.#now();
    if (phone.lastSeenAt === null || now - phone.lastSeenAt >= LAST_SEEN_PRECISION_MS) {
      this.#store.update((state) => {
        for (const each of state.phones) if (each.id === phone.id) each.lastSeenAt = now;
      });
    }
    return true;
  }

  revokePhone(id: string): boolean {
    if (!this.#store.state.phones.some((phone) => phone.id === id)) return false;
    this.#store.update((state) => {
      state.phones = state.phones.filter((phone) => phone.id !== id);
    });
    return true;
  }
}
