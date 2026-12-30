import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { noChanges, type ChangeSet } from './agent/changes.ts';
import type { Proposal } from './agent/proposal.ts';
import type { Interruption, Step } from './agent/turn.ts';
import type { Rule } from './rules/rule.ts';
import { compileSchema, RULE_SCHEMA_ID } from './rules/validation.ts';

export type Notice = Interruption | 'approved' | 'rejected' | 'internal_error';

export type Message =
  | { id: string; at: number; from: 'owner'; text: string }
  | { id: string; at: number; from: 'agent'; text: string; question: boolean; steps: Step[] }
  /** Written by the server. The page has the text in both languages. */
  | { id: string; at: number; from: 'server'; notice: Notice; steps: Step[] };

export interface Session {
  hash: string;
  /** Hash of the owner token used to log in. A new owner token ends the session. */
  ownerHash: string;
  expiresAt: number;
  /** The paired phone that opened this session. Disconnecting the phone ends it. */
  phoneId?: string;
}

export interface Phone {
  id: string;
  tokenHash: string;
  pairedAt: number;
  lastSeenAt: number | null;
}

export interface State {
  format: 1;
  revision: number;
  rules: Rule[];
  messages: Message[];
  /** Drafts of this conversation. `proposal` holds the same changes once they are ready for approval. */
  changes: ChangeSet;
  proposal: Proposal | null;
  sessions: Session[];
  phones: Phone[];
  pairing: { codeHash: string; expiresAt: number } | null;
  usage: { day: string; calls: number };
}

const object = (properties: Record<string, object>) => ({
  type: 'object',
  required: Object.keys(properties),
  properties,
});
const list = (items: object) => ({ type: 'array', items });
const string = { type: 'string' };
const number = { type: 'number' };
const rule = { $ref: RULE_SCHEMA_ID };
const changes = object({
  drafts: list(object({ rule, replaces: { type: ['string', 'null'] } })),
  removals: list(string),
});

const isState = compileSchema<State>(
  object({
    format: { const: 1 },
    revision: { type: 'integer', minimum: 0 },
    rules: list(rule),
    messages: list(object({ id: string, at: number, from: { enum: ['owner', 'agent', 'server'] } })),
    changes,
    proposal: {
      anyOf: [
        { type: 'null' },
        object({
          id: string,
          changes,
          simulations: list(object({ call: { type: 'object' }, decision: { type: 'object' } })),
          conflicts: list({ type: 'object' }),
          unconfirmedNames: list(string),
          needsDeclineConfirmation: { type: 'boolean' },
          incomplete: { type: 'boolean' },
        }),
      ],
    },
    sessions: list(object({ hash: string, ownerHash: string, expiresAt: number })),
    phones: list(object({ id: string, tokenHash: string, pairedAt: number })),
    pairing: { anyOf: [{ type: 'null' }, object({ codeHash: string, expiresAt: number })] },
    usage: object({ day: string, calls: { type: 'integer', minimum: 0 } }),
  }),
);

export class CorruptFile extends Error {}

/** The whole state of the server, in memory and in one JSON file, or only in memory without a directory. */
export class Store {
  readonly #path: string | null;
  #state: State;

  constructor(dataDir: string | null) {
    this.#path = dataDir === null ? null : join(dataDir, 'state.json');
    this.#state = this.#path !== null && existsSync(this.#path) ? readState(this.#path) : emptyState();
  }

  get state(): Readonly<State> {
    return this.#state;
  }

  /** Changes a copy and keeps it only once it is on disk. If `change` throws, nothing changes. */
  update<T>(change: (state: State) => T): T {
    const next = structuredClone(this.#state);
    const result = change(next);
    if (this.#path !== null) writeFileAtomically(this.#path, JSON.stringify(next));
    this.#state = next;
    return result;
  }
}

function emptyState(): State {
  return {
    format: 1,
    revision: 0,
    rules: [],
    messages: [],
    changes: noChanges(),
    proposal: null,
    sessions: [],
    phones: [],
    pairing: null,
    usage: { day: '', calls: 0 },
  };
}

function readState(path: string): State {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  if (!isState(value)) {
    throw new CorruptFile(`${path} is damaged. It was not changed. Repair it, or move it away to start empty.`);
  }
  return value;
}

export function writeFileAtomically(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${process.pid}.tmp`;
  const file = openSync(temporary, 'w', 0o600);
  try {
    writeFileSync(file, text);
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
  renameSync(temporary, path);
}
