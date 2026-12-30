import { randomBytes } from 'node:crypto';
import { Assistant, type Engine } from './assistant.ts';
import type { ModelCalls } from './daily-calls.ts';
import { DemoModel } from './model/demo.ts';
import { CALLS_PER_MESSAGE, ModelUnavailable, type Model } from './model/model.ts';
import { Store } from './store.ts';

const IDLE_MS = 2 * 60 * 60_000;
const MAX_VISITORS = 200;
const MAX_MESSAGES = 60;
const VISITOR_CALLS = 18;
const PAUSE_MS = 10 * 60_000;

export interface DemoOptions {
  /** The real model and the calls all visitors share. Without it every visitor gets the fixed script. */
  ai: { model: Model; calls: ModelCalls } | null;
  origin: string;
  now: () => number;
  log: (event: string) => void;
  script?: Model;
}

interface Visitor {
  assistant: Assistant;
  store: Store;
  messages: number;
  lastSeenAt: number;
}

/**
 * The public demo. Every visitor gets their own rules and conversation, only in memory. Nothing here can reach the
 * owner's store, sessions or phones.
 */
export class Demo {
  readonly #options: DemoOptions;
  readonly #script: Model;
  /** By cookie. The least recently seen visitor is first. */
  readonly #visitors = new Map<string, Visitor>();
  #aiPausedUntil = 0;

  constructor(options: DemoOptions) {
    this.#options = options;
    this.#script = options.script ?? new DemoModel();
  }

  open(): string {
    this.#removeIdle();
    const oldest = this.#visitors.keys().next();
    if (this.#visitors.size >= MAX_VISITORS && !oldest.done) this.#visitors.delete(oldest.value);

    const { origin, now, log } = this.#options;
    const store = new Store(null);
    const token = randomBytes(32).toString('base64url');
    this.#visitors.set(token, {
      assistant: new Assistant(store, this.#engine(), { origin, now, log }),
      store,
      messages: 0,
      lastSeenAt: now(),
    });
    return token;
  }

  find(token: string): Visitor | null {
    this.#removeIdle();
    const visitor = this.#visitors.get(token);
    if (visitor === undefined) return null;
    visitor.lastSeenAt = this.#options.now();
    this.#visitors.delete(token);
    this.#visitors.set(token, visitor);
    return visitor;
  }

  /** Returns false when this visitor has sent too many. */
  countMessage(visitor: Visitor): boolean {
    if (visitor.messages >= MAX_MESSAGES) return false;
    visitor.messages++;
    return true;
  }

  close(token: string): void {
    this.#visitors.delete(token);
  }

  #removeIdle(): void {
    const oldestAllowed = this.#options.now() - IDLE_MS;
    for (const [token, visitor] of this.#visitors) {
      if (visitor.lastSeenAt > oldestAllowed) return;
      this.#visitors.delete(token);
    }
  }

  /** The real model while there are calls left for a whole message, then the script. Never both in one answer. */
  #engine(): () => Engine {
    const script: Engine = { model: this.#script, scripted: true, calls: UNLIMITED };
    const { ai, now } = this.#options;
    if (ai === null) return () => script;

    let own = 0;
    const left = (): number => Math.min(VISITOR_CALLS - own, ai.calls.limit - ai.calls.used);
    const calls: ModelCalls = {
      limit: VISITOR_CALLS,
      get used() {
        return VISITOR_CALLS - left();
      },
      take: () => {
        if (own >= VISITOR_CALLS || !ai.calls.take()) return false;
        own++;
        return true;
      },
    };
    const real: Engine = { model: this.#pausing(ai.model), scripted: false, calls };
    return () => (left() >= CALLS_PER_MESSAGE && now() >= this.#aiPausedUntil ? real : script);
  }

  /** After a failure the next messages go to the script, so visitors are not left with a demo that does not answer. */
  #pausing(model: Model): Model {
    return {
      complete: async (...input) => {
        try {
          return await model.complete(...input);
        } catch (error) {
          if (error instanceof ModelUnavailable) this.#aiPausedUntil = this.#options.now() + PAUSE_MS;
          throw error;
        }
      },
    };
  }
}

const UNLIMITED: ModelCalls = { used: 0, limit: 0, take: () => true };
