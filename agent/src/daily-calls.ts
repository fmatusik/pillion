import type { Store } from './store.ts';

export interface ModelCalls {
  readonly used: number;
  readonly limit: number;
  /** Records one call. Returns false, and records nothing, when the limit is used up. */
  take: () => boolean;
}

/** Counts model calls per UTC day, in the store, so a restart does not reset the count. */
export class DailyCalls implements ModelCalls {
  readonly limit: number;
  readonly #store: Store;
  readonly #now: () => number;

  constructor(store: Store, limit: number, now: () => number) {
    this.#store = store;
    this.limit = limit;
    this.#now = now;
  }

  get used(): number {
    const { usage } = this.#store.state;
    return usage.day === this.#today() ? usage.calls : 0;
  }

  take(): boolean {
    const calls = this.used;
    if (calls >= this.limit) return false;
    this.#store.update((state) => {
      state.usage = { day: this.#today(), calls: calls + 1 };
    });
    return true;
  }

  #today(): string {
    return new Date(this.#now()).toISOString().slice(0, 10);
  }
}
