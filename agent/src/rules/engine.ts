import type { Action, Call, CallerCondition, Decision, Rule } from './rule.ts';

const SHOW: Decision = { action: 'show', delaySeconds: 0, ruleId: null };

/** Decides what the phone does with a call. The Android app implements the same steps; see contracts/README.md. */
export function simulate(rules: readonly Rule[], call: Call): Decision {
  const matching = rules.filter((rule) => rule.enabled && matches(rule, call));
  if (matching.length === 0) return SHOW;

  const top = Math.max(...matching.map(specificity));
  const winners = matching.filter((rule) => specificity(rule) === top);
  const action = effectiveAction(winners[0]!);
  if (winners.some((rule) => effectiveAction(rule) !== action)) return SHOW;

  const delaySeconds = Math.max(...winners.map(effectiveDelay));
  const winner = winners.find((rule) => effectiveDelay(rule) === delaySeconds)!;
  return { action, delaySeconds, ruleId: winner.id };
}

export function matches(rule: Rule, call: Call): boolean {
  if (rule.when.riding !== undefined && rule.when.riding !== call.riding) return false;
  return callerMatches(rule.when.caller, call.callerName);
}

function callerMatches(condition: CallerCondition, callerName: string): boolean {
  switch (condition.match) {
    case 'any':
      return true;
    case 'unknown':
      return isUnknownCaller(callerName);
    case 'exact': {
      const name = normalizeName(callerName);
      return name !== '' && condition.names.some((candidate) => normalizeName(candidate) === name);
    }
  }
}

/** Higher wins. The caller condition outranks the riding condition. */
export function specificity(rule: Rule): number {
  const caller = { any: 0, unknown: 2, exact: 4 }[rule.when.caller.match];
  return caller + (rule.when.riding === undefined ? 0 : 1);
}

export function effectiveAction(rule: Rule): Action {
  return rule.action === 'decline' && rule.declineConfirmed !== true ? 'show' : rule.action;
}

function effectiveDelay(rule: Rule): number {
  return effectiveAction(rule) === 'show' ? 0 : rule.delaySeconds;
}

export function normalizeName(name: string): string {
  const cleaned = name.normalize('NFC').replace(/\p{Cf}/gu, '').replace(/\s+/gu, ' ').trim();
  return Array.from(cleaned, foldCase).join('');
}

/** Folds one character at a time, so "ß" does not become "ss". The Android app does the same. */
function foldCase(character: string): string {
  const upper = character.toUpperCase();
  const single = upper.length === character.length ? upper : character;
  const lower = single.toLowerCase();
  return lower.length === character.length ? lower : single;
}

export function isUnknownCaller(callerName: string): boolean {
  const name = normalizeName(callerName);
  return name === '' || (/[0-9]/.test(name) && /^[0-9 +\-().\/*#]+$/.test(name));
}
