import { randomUUID } from 'node:crypto';
import { findConflicts, otherContact, type Conflict } from '../rules/conflicts.ts';
import { matches, normalizeName, simulate } from '../rules/engine.ts';
import type { Call, Decision, Rule } from '../rules/rule.ts';
import { applyChanges, isEmpty, type ChangeSet } from './changes.ts';

const MAX_SIMULATIONS = 24;

/** `other` stands for any contact without a rule, `unknown` for a caller without a name. */
type CallerKind = 'contact' | 'other' | 'unknown';

export interface Simulation {
  call: Call;
  caller: CallerKind;
  /** Who chose this call: the model, or the server to be sure that every draft is tested. */
  source: 'agent' | 'server';
  decision: Decision;
}

export interface Proposal {
  id: string;
  changes: ChangeSet;
  simulations: Simulation[];
  conflicts: (Conflict & { caller: CallerKind })[];
  /** Names that the owner should check, see `unconfirmedNames` below. */
  unconfirmedNames: string[];
  needsDeclineConfirmation: boolean;
  /** The agent was cut off before it finished. */
  incomplete: boolean;
}

/**
 * The only way to make a proposal. The simulations always run here, on the final set of changes, so a proposal cannot
 * contain an untested draft or an outdated result, whatever the model did or claimed.
 */
export function buildProposal(input: {
  approved: readonly Rule[];
  changes: ChangeSet;
  agentCalls: readonly Call[];
  ownerText: string;
  incomplete: boolean;
}): Proposal | null {
  const { approved, changes, agentCalls, ownerText, incomplete } = input;
  if (isEmpty(changes)) return null;

  const rules = applyChanges(approved, changes);
  const other = otherContact([...approved, ...rules]);
  const simulations = runSimulations(approved, changes, rules, agentCalls, other);
  const untested = changes.drafts.filter(
    ({ rule }) => !simulations.some(({ call }) => matches(rule, call)),
  );
  if (untested.length > 0) throw new Error('a draft was not tested');

  const draftIds = new Set(changes.drafts.map(({ rule }) => rule.id));
  return {
    id: randomUUID(),
    changes,
    simulations,
    conflicts: findConflicts(rules)
      .filter(({ ruleIds }) => ruleIds.some((id) => draftIds.has(id)))
      .map((conflict) => ({ ...conflict, caller: callerKind(conflict.example, other) })),
    unconfirmedNames: changes.drafts.flatMap(({ rule }) => unconfirmedNames(rule, ownerText, approved)),
    needsDeclineConfirmation: changes.drafts.some(({ rule }) => rule.action === 'decline'),
    incomplete,
  };
}

/** Runs the same tests again after the approved rules changed. */
export function rebuildProposal(
  proposal: Proposal,
  approved: readonly Rule[],
  changes: ChangeSet,
  ownerText: string,
): Proposal | null {
  const agentCalls = proposal.simulations.filter(({ source }) => source === 'agent').map(({ call }) => call);
  return buildProposal({ approved, changes, agentCalls, ownerText, incomplete: proposal.incomplete });
}

function runSimulations(
  approved: readonly Rule[],
  changes: ChangeSet,
  rules: readonly Rule[],
  agentCalls: readonly Call[],
  other: string,
): Simulation[] {
  const essential = changes.drafts.map(({ rule }) => callsMatching(rule, other)[0]!);
  const outgoing = approved.filter(
    ({ id }) => changes.removals.includes(id) || changes.drafts.some(({ replaces }) => replaces === id),
  );
  const extra = [
    ...changes.drafts.flatMap(({ rule }) => callsMatching(rule, other)),
    ...outgoing.flatMap((rule) => callsMatching(rule, other)),
    ...changes.drafts.flatMap(({ rule }) => callsInOtherState(rule, other)),
    { callerName: other, riding: true },
    { callerName: '', riding: true },
    { callerName: other, riding: false },
    { callerName: '', riding: false },
  ];

  const simulations = new Map<string, Simulation>();
  const add = (call: Call, source: Simulation['source']) => {
    const key = `${String(call.riding)} ${normalizeName(call.callerName)}`;
    const existing = simulations.get(key);
    if (existing !== undefined) {
      if (source === 'agent') existing.source = 'agent';
      return;
    }
    if (simulations.size >= MAX_SIMULATIONS) return;
    simulations.set(key, { call, caller: callerKind(call, other), source, decision: simulate(rules, call) });
  };
  for (const call of essential) add(call, 'server');
  for (const call of agentCalls) add(call, 'agent');
  for (const call of extra) add(call, 'server');
  return [...simulations.values()];
}

function callerKind({ callerName }: Call, other: string): CallerKind {
  if (normalizeName(callerName) === '') return 'unknown';
  return callerName === other ? 'other' : 'contact';
}

export function callsMatching(rule: Rule, other: string): Call[] {
  const riding = rule.when.riding ?? true;
  return callerNames(rule, other).map((callerName) => ({ callerName, riding }));
}

function callsInOtherState(rule: Rule, other: string): Call[] {
  const riding = !(rule.when.riding ?? true);
  return callerNames(rule, other).slice(0, 1).map((callerName) => ({ callerName, riding }));
}

function callerNames({ when: { caller } }: Rule, other: string): string[] {
  if (caller.match === 'exact') return caller.names;
  return [caller.match === 'unknown' ? '' : other];
}

/** Names that come from the model: neither in the owner's messages nor in an approved rule. */
export function unconfirmedNames(rule: Rule, ownerText: string, approved: readonly Rule[]): string[] {
  const { caller } = rule.when;
  if (caller.match !== 'exact') return [];
  const text = normalizeName(ownerText);
  const approvedNames = new Set(
    approved.flatMap(({ when }) => (when.caller.match === 'exact' ? when.caller.names.map(normalizeName) : [])),
  );
  return caller.names.filter((name) => {
    const normalized = normalizeName(name);
    return !approvedNames.has(normalized) && !text.includes(normalized);
  });
}
