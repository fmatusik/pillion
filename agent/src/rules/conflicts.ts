import { effectiveAction, isUnknownCaller, normalizeName, specificity } from './engine.ts';
import type { Call, Rule } from './rule.ts';

export interface Conflict {
  ruleIds: [string, string];
  /** Null when neither rule is more specific, so the call is only shown. */
  winnerId: string | null;
  /** A call that both rules match. */
  example: Call;
}

/** Pairs of enabled rules that can match the same call but do different things with it. */
export function findConflicts(rules: readonly Rule[]): Conflict[] {
  const enabled = rules.filter((rule) => rule.enabled);
  const conflicts: Conflict[] = [];
  for (const [index, first] of enabled.entries()) {
    for (const second of enabled.slice(index + 1)) {
      if (effectiveAction(first) === effectiveAction(second)) continue;
      const example = sharedCall(first, second, rules);
      if (example === null) continue;
      const difference = specificity(first) - specificity(second);
      const winnerId = difference === 0 ? null : difference > 0 ? first.id : second.id;
      conflicts.push({ ruleIds: [first.id, second.id], winnerId, example });
    }
  }
  return conflicts;
}

function sharedCall(first: Rule, second: Rule, rules: readonly Rule[]): Call | null {
  const ridingA = first.when.riding;
  const ridingB = second.when.riding;
  if (ridingA !== undefined && ridingB !== undefined && ridingA !== ridingB) return null;
  const callerName = sharedCaller(first, second, rules);
  return callerName === null ? null : { callerName, riding: ridingA ?? ridingB ?? true };
}

function sharedCaller(first: Rule, second: Rule, rules: readonly Rule[]): string | null {
  const a = first.when.caller;
  const b = second.when.caller;
  if (a.match === 'exact') {
    if (b.match !== 'exact') return nameMatching(a.names, b.match);
    const names = new Set(b.names.map(normalizeName));
    return a.names.find((name) => names.has(normalizeName(name))) ?? null;
  }
  if (b.match === 'exact') return nameMatching(b.names, a.match);
  return a.match === 'unknown' || b.match === 'unknown' ? '' : otherContact(rules);
}

function nameMatching(names: readonly string[], match: 'any' | 'unknown'): string | null {
  return (match === 'any' ? names[0] : names.find(isUnknownCaller)) ?? null;
}

/** A contact name that no rule mentions. */
export function otherContact(rules: readonly Rule[]): string {
  const taken = new Set(
    rules.flatMap(({ when }) => (when.caller.match === 'exact' ? when.caller.names.map(normalizeName) : [])),
  );
  let name = 'Other contact';
  while (taken.has(normalizeName(name))) name += ' X';
  return name;
}
