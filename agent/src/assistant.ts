import { randomUUID } from 'node:crypto';
import { applyChanges, noChanges, withoutMissingRules } from './agent/changes.ts';
import { rebuildProposal, type Proposal } from './agent/proposal.ts';
import { runTurn, type Step } from './agent/turn.ts';
import { ownerTextOf, toHistory } from './history.ts';
import { CallBudget, type Model } from './model/model.ts';
import type { Rule } from './rules/rule.ts';
import { ruleErrors } from './rules/validation.ts';
import type { Message, Notice, State, Store } from './store.ts';

const MAX_STORED_MESSAGES = 200;

export type Refusal =
  | 'busy'
  | 'not_found'
  | 'proposal_changed'
  | 'decline_confirmation_required';

export class Refused extends Error {
  readonly reason: Refusal;

  constructor(reason: Refusal) {
    super(reason);
    this.reason = reason;
  }
}

export interface ProgressListener {
  onThinking: () => void;
  onStep: (step: Step) => void;
}

/** What the page shows. Contains no hashes. */
export interface PublicState {
  busy: boolean;
  demo: boolean;
  origin: string;
  revision: number;
  messages: Message[];
  rules: Rule[];
  proposal: Proposal | null;
  phones: { id: string; pairedAt: number; lastSeenAt: number | null }[];
  modelCalls: { used: number; limit: number };
}

export interface AssistantOptions {
  dailyModelLimit: number;
  /** The model is a fixed script. */
  demo: boolean;
  origin: string;
  now: () => number;
  log: (event: string) => void;
}

/** The conversation, the proposal and the approved rules. */
export class Assistant {
  readonly #store: Store;
  readonly #model: Model;
  readonly #options: AssistantOptions;
  #busy = false;

  constructor(store: Store, model: Model, options: AssistantOptions) {
    this.#store = store;
    this.#model = model;
    this.#options = options;
  }

  publicState(): PublicState {
    const { revision, messages, rules, proposal, phones, usage } = this.#store.state;
    const { demo, origin, dailyModelLimit } = this.#options;
    return {
      busy: this.#busy,
      demo,
      origin,
      revision,
      messages,
      rules,
      proposal,
      phones: phones.map(({ id, pairedAt, lastSeenAt }) => ({ id, pairedAt, lastSeenAt })),
      modelCalls: { used: usage.day === this.#today() ? usage.calls : 0, limit: dailyModelLimit },
    };
  }

  /**
   * Throws `busy` at once when another message is being handled; otherwise resolves when the turn is over. The listener
   * is not called before this returns.
   */
  send(text: string, listener: ProgressListener): Promise<void> {
    this.#refuseWhileBusy();
    this.#busy = true;
    return Promise.resolve()
      .then(() => this.#handle(text, listener))
      .finally(() => {
        this.#busy = false;
      });
  }

  async #handle(text: string, listener: ProgressListener): Promise<void> {
    this.#store.update((state) => {
      addMessage(state, { ...this.#stamp(), from: 'owner', text });
    });
    const before = this.#store.state;
    try {
      const { outcome, steps, changes, proposal } = await runTurn({
        ...listener,
        model: this.#model,
        budget: new CallBudget(() => this.#takeDailyCall()),
        approved: before.rules,
        changes: before.changes,
        history: toHistory(before.messages),
        ownerText: ownerTextOf(before.messages),
      });
      this.#store.update((state) => {
        // A turn that changed no drafts leaves an offered proposal as it was.
        if (changes !== before.changes || state.proposal === null) {
          state.changes = changes;
          state.proposal = proposal;
        }
        const stamp = this.#stamp();
        addMessage(
          state,
          outcome.kind === 'interrupted'
            ? { ...stamp, from: 'server', notice: outcome.reason, steps }
            : { ...stamp, from: 'agent', text: outcome.text, question: outcome.kind === 'question', steps },
        );
      });
    } catch (error) {
      this.#options.log(`turn failed: ${describeFailure(error)}`);
      this.#store.update((state) => {
        addMessage(state, this.#notice('internal_error'));
      });
    }
  }

  /**
   * The only place where a rule comes into force and where `declineConfirmed` is set. It is reached only by a request
   * of the logged-in owner, never by a tool of the model.
   */
  approve(proposalId: string, confirmDecline: boolean): void {
    const proposal = this.#offered(proposalId);
    if (proposal.needsDeclineConfirmation && !confirmDecline) throw new Refused('decline_confirmation_required');
    this.#store.update((state) => {
      const rules = applyChanges(state.rules, proposal.changes);
      if (rules.some((rule) => ruleErrors(rule).length > 0)) throw new Error('invalid rule in a proposal');
      state.rules = rules;
      state.revision++;
      state.changes = noChanges();
      state.proposal = null;
      addMessage(state, this.#notice('approved'));
    });
  }

  reject(proposalId: string): void {
    this.#offered(proposalId);
    this.#store.update((state) => {
      state.changes = noChanges();
      state.proposal = null;
      addMessage(state, this.#notice('rejected'));
    });
  }

  setRuleEnabled(id: string, enabled: boolean): void {
    this.#changeRules(id, (rules) => rules.map((rule) => (rule.id === id ? { ...rule, enabled } : rule)));
  }

  deleteRule(id: string): void {
    this.#changeRules(id, (rules) => rules.filter((rule) => rule.id !== id));
  }

  clearConversation(): void {
    this.#refuseWhileBusy();
    this.#store.update((state) => {
      state.messages = [];
      state.changes = noChanges();
      state.proposal = null;
    });
  }

  #changeRules(id: string, change: (rules: Rule[]) => Rule[]): void {
    this.#refuseWhileBusy();
    if (!this.#store.state.rules.some((rule) => rule.id === id)) throw new Refused('not_found');
    this.#store.update((state) => {
      state.rules = change(state.rules);
      state.revision++;
      state.changes = withoutMissingRules(state.rules, state.changes);
      // The test results of an open proposal depend on the approved rules.
      if (state.proposal !== null) {
        state.proposal = rebuildProposal(state.proposal, state.rules, state.changes, ownerTextOf(state.messages));
      }
    });
  }

  #offered(proposalId: string): Proposal {
    this.#refuseWhileBusy();
    const { proposal } = this.#store.state;
    if (proposal === null || proposal.id !== proposalId) throw new Refused('proposal_changed');
    return proposal;
  }

  #refuseWhileBusy(): void {
    if (this.#busy) throw new Refused('busy');
  }

  #takeDailyCall(): boolean {
    const day = this.#today();
    const { usage } = this.#store.state;
    const calls = usage.day === day ? usage.calls : 0;
    if (calls >= this.#options.dailyModelLimit) return false;
    this.#store.update((state) => {
      state.usage = { day, calls: calls + 1 };
    });
    return true;
  }

  #today(): string {
    return new Date(this.#options.now()).toISOString().slice(0, 10);
  }

  #stamp(): { id: string; at: number } {
    return { id: randomUUID(), at: this.#options.now() };
  }

  #notice(notice: Notice): Message {
    return { ...this.#stamp(), from: 'server', notice, steps: [] };
  }
}

function addMessage(state: State, message: Message): void {
  state.messages = [...state.messages, message].slice(-MAX_STORED_MESSAGES);
}

/** Where an error happened, without its message, which could contain names or text of the owner. */
export function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const frames = (error.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line)).slice(0, 4);
  return [error.name, ...frames.map((line) => line.trim())].join(' ');
}
