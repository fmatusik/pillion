import { randomUUID } from 'node:crypto';
import { findConflicts, otherContact, type Conflict } from '../rules/conflicts.ts';
import { normalizeName, simulate } from '../rules/engine.ts';
import type { Call, CallerCondition, Rule } from '../rules/rule.ts';
import { ruleErrors } from '../rules/validation.ts';
import { parseArguments, ToolError, type RuleArguments } from './arguments.ts';
import { applyChanges, type ChangeSet, type Draft } from './changes.ts';
import { callsMatching, unconfirmedNames } from './proposal.ts';
import { withoutMarkdown } from './reply.ts';
import type { ToolName } from './tools.ts';

const MAX_RULES = 50;
const MAX_DRAFTS = 10;
const MAX_AGENT_CALLS = 12;
const DEFAULT_DELAY_SECONDS = 3;

export interface ToolResult {
  /** Sent back to the model. */
  output: Record<string, unknown>;
  /** For the owner, in English. The page has its own translations. */
  summary: string;
  /** Number of simulated calls or conflicts, or the text of the question. */
  detail: number | string | null;
}

/** Runs the tools of one turn. It can only change drafts; approved rules are read-only here. */
export class Workbench {
  readonly agentCalls: Call[] = [];
  readonly #approved: readonly Rule[];
  readonly #ownerText: string;
  readonly #references = new Map<string, string>();
  #changes: ChangeSet;
  #draftNumber = 0;

  constructor(approved: readonly Rule[], changes: ChangeSet, ownerText: string) {
    this.#approved = approved;
    this.#changes = changes;
    this.#ownerText = ownerText;
    for (const [index, rule] of approved.entries()) this.#references.set(`R${index + 1}`, rule.id);
    for (const { rule } of changes.drafts) this.#nameDraft(rule.id);
  }

  get changes(): ChangeSet {
    return this.#changes;
  }

  run(name: ToolName, json: string): ToolResult {
    switch (name) {
      case 'list_rules':
        parseArguments(name, json);
        return { output: this.describeRules(), summary: 'Read the rules', detail: this.#approved.length };
      case 'propose_rule':
        return this.#proposeRule(parseArguments(name, json));
      case 'propose_removal':
        return this.#proposeRemoval(parseArguments(name, json).ruleId);
      case 'simulate_call':
        return this.#simulateCalls(parseArguments(name, json).calls);
      case 'find_conflicts': {
        parseArguments(name, json);
        const conflicts = findConflicts(this.#preview());
        return {
          output: { conflicts: conflicts.map((conflict) => this.#describeConflict(conflict)) },
          summary: `Looked for conflicts: ${conflicts.length} found`,
          detail: conflicts.length,
        };
      }
      case 'ask_user': {
        const question = withoutMarkdown(parseArguments(name, json).question.trim());
        return { output: { ok: true }, summary: 'Asked a question', detail: question };
      }
    }
  }

  describeRules(): Record<string, unknown> {
    const { drafts, removals } = this.#changes;
    return {
      approved: this.#approved.map((rule) => ({
        ...this.#describeRule(rule),
        enabled: rule.enabled,
        ...(removals.includes(rule.id) ? { removalProposed: true } : {}),
      })),
      drafts: drafts.map(({ rule, replaces }) => ({
        ...this.#describeRule(rule),
        ...(replaces === null ? {} : { replaces: this.#reference(replaces) }),
      })),
    };
  }

  #preview(): Rule[] {
    return applyChanges(this.#approved, this.#changes);
  }

  #proposeRule(args: RuleArguments): ToolResult {
    const draft = this.#makeDraft(args);
    const { rule } = draft;
    const errors = ruleErrors(rule);
    if (errors.length > 0) throw new ToolError(...errors);

    const target = args.replacesRuleId === undefined ? null : this.#resolve(args.replacesRuleId);
    const condition = conditionKey(rule);
    // Two rules with the same condition can only tie or repeat each other, so the new one takes the old one's place.
    const outdated = this.#changes.drafts.filter(
      (other) => other.rule.id === target || conditionKey(other.rule) === condition,
    );
    const sameRule = this.#approved.find(
      (other) => other.id === target || (target === null && conditionKey(other) === condition),
    );
    const [replaces = null, ...alsoReplaced] = new Set(
      [sameRule?.id ?? null, ...outdated.map((other) => other.replaces)].filter((id) => id !== null),
    );
    draft.replaces = replaces;

    const drafts = this.#changes.drafts.filter((other) => !outdated.includes(other));
    if (drafts.length >= MAX_DRAFTS) throw new ToolError(`at most ${MAX_DRAFTS} drafts at a time`);
    const changes: ChangeSet = {
      drafts: [...drafts, draft],
      removals: [...this.#changes.removals.filter((id) => id !== replaces), ...alsoReplaced],
    };
    const preview = applyChanges(this.#approved, changes);
    if (preview.length > MAX_RULES) throw new ToolError(`at most ${MAX_RULES} rules`);

    this.#changes = changes;
    const id = this.#nameDraft(rule.id);
    const warnings: string[] = [];
    const doubtful = unconfirmedNames(rule, this.#ownerText, this.#approved);
    if (doubtful.length > 0) {
      warnings.push(
        `The owner did not write ${JSON.stringify(doubtful)} in this form. If you are not sure that this is the saved ` +
          'contact name, drop the draft and call ask_user.',
      );
    }
    if (rule.action === 'decline') warnings.push('The owner has to confirm declining separately on the page.');
    return {
      output: {
        ok: true,
        id,
        ...(draft.replaces === null ? {} : { replaces: this.#reference(draft.replaces) }),
        tested: callsMatching(rule, otherContact(preview)).slice(0, 5).map((call) => this.#describeOutcome(call, preview)),
        conflicts: findConflicts(preview)
          .filter(({ ruleIds }) => ruleIds.includes(rule.id))
          .map((conflict) => this.#describeConflict(conflict)),
        warnings,
      },
      summary: 'Drafted a rule',
      detail: rule.description,
    };
  }

  #makeDraft(args: RuleArguments): Draft {
    const { caller: match, names, riding, action, description } = args;
    if (match === 'exact' && names === undefined) throw new ToolError('names: required when caller is exact');
    if (match !== 'exact' && names !== undefined) throw new ToolError(`names: not allowed when caller is ${match}`);
    const caller: CallerCondition =
      match === 'exact' ? { match, names: (names ?? []).map((name) => name.trim()) } : { match };
    return {
      rule: {
        id: randomUUID(),
        version: 1,
        enabled: true,
        description: description.trim(),
        when: riding === undefined ? { caller } : { riding, caller },
        action,
        delaySeconds: action === 'show' ? 0 : (args.delaySeconds ?? DEFAULT_DELAY_SECONDS),
      },
      replaces: null,
    };
  }

  #proposeRemoval(reference: string): ToolResult {
    const id = this.#resolve(reference);
    const { drafts, removals } = this.#changes;
    if (drafts.some(({ rule }) => rule.id === id)) {
      this.#changes = { drafts: drafts.filter(({ rule }) => rule.id !== id), removals };
      return { output: { ok: true, dropped: reference }, summary: 'Dropped a draft', detail: null };
    }
    this.#changes = {
      drafts: drafts.map((draft) => (draft.replaces === id ? { ...draft, replaces: null } : draft)),
      removals: removals.includes(id) ? removals : [...removals, id],
    };
    return { output: { ok: true, removalProposed: reference }, summary: 'Proposed to delete a rule', detail: null };
  }

  #simulateCalls(calls: Call[]): ToolResult {
    this.agentCalls.push(...calls.slice(0, MAX_AGENT_CALLS - this.agentCalls.length));
    const preview = this.#preview();
    return {
      output: { results: calls.map((call) => this.#describeOutcome(call, preview)) },
      summary: `Tested ${calls.length} simulated ${calls.length === 1 ? 'call' : 'calls'}`,
      detail: calls.length,
    };
  }

  #describeOutcome(call: Call, rules: readonly Rule[]): Record<string, unknown> {
    const { action, delaySeconds, ruleId } = simulate(rules, call);
    return { ...call, action, delaySeconds, rule: ruleId === null ? null : this.#reference(ruleId) };
  }

  #describeConflict({ ruleIds, winnerId, example }: Conflict): Record<string, unknown> {
    return {
      rules: ruleIds.map((id) => this.#reference(id)),
      winner: winnerId === null ? 'none: a tie, the call is only shown' : this.#reference(winnerId),
      example,
    };
  }

  #describeRule(rule: Rule): Record<string, unknown> {
    const { riding, caller } = rule.when;
    return {
      id: this.#reference(rule.id),
      description: rule.description,
      caller: caller.match,
      ...(caller.match === 'exact' ? { names: caller.names } : {}),
      ...(riding === undefined ? {} : { riding }),
      action: rule.action,
      delaySeconds: rule.delaySeconds,
    };
  }

  /** Models copy short ids more reliably than UUIDs. */
  #nameDraft(id: string): string {
    const reference = `D${++this.#draftNumber}`;
    this.#references.set(reference, id);
    return reference;
  }

  #reference(id: string): string {
    for (const [reference, ruleId] of this.#references) if (ruleId === id) return reference;
    return id;
  }

  #resolve(reference: string): string {
    const id = this.#references.get(reference.trim().toUpperCase());
    const exists =
      this.#approved.some((rule) => rule.id === id) || this.#changes.drafts.some(({ rule }) => rule.id === id);
    if (id === undefined || !exists) throw new ToolError(`there is no rule ${JSON.stringify(reference)}`);
    return id;
  }
}

function conditionKey({ when: { riding, caller } }: Rule): string {
  const names = caller.match === 'exact' ? [...new Set(caller.names.map(normalizeName))].sort() : [];
  return JSON.stringify([riding ?? null, caller.match, names]);
}
