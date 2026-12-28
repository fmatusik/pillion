import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hashSecret, newToken } from './secrets.ts';
import { CorruptFile, writeFileAtomically } from './store.ts';

/**
 * The hash of the owner token. It has its own file because `owner-link` changes it from another process while the
 * server runs, and the server would otherwise overwrite the change.
 */
export class OwnerToken {
  readonly #path: string;

  constructor(dataDir: string) {
    this.#path = join(dataDir, 'owner.json');
  }

  get exists(): boolean {
    return existsSync(this.#path);
  }

  /** Creates a new token, stores its hash and returns the token. The old one stops working. */
  rotate(): string {
    const token = newToken();
    writeFileAtomically(this.#path, JSON.stringify({ tokenHash: hashSecret(token) }));
    return token;
  }

  /** Reads the file every time, so a rotation works at once. */
  hash(): string {
    let value: unknown;
    try {
      value = JSON.parse(readFileSync(this.#path, 'utf8'));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    const hash = (value as { tokenHash?: unknown } | null | undefined)?.tokenHash;
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) {
      throw new CorruptFile(`${this.#path} is damaged. Run owner-link to create a new login link.`);
    }
    return hash;
  }
}
