import type { Rule } from '../rules/rule.ts';

export interface Draft {
  rule: Rule;
  /** The approved rule this draft takes the place of. */
  replaces: string | null;
}

/** What the agent wants to change in the approved rules. Nothing here is in force. */
export interface ChangeSet {
  drafts: Draft[];
  /** Ids of approved rules to delete. */
  removals: string[];
}

export const noChanges = (): ChangeSet => ({ drafts: [], removals: [] });

export const isEmpty = (changes: ChangeSet): boolean =>
  changes.drafts.length === 0 && changes.removals.length === 0;

/**
 * The rules as they would be after approval. Drafts of `decline` count as confirmed: this is what the owner is asked
 * to approve, and approval is impossible without that confirmation.
 */
export function applyChanges(approved: readonly Rule[], changes: ChangeSet): Rule[] {
  const confirmed = ({ rule }: Draft): Rule =>
    rule.action === 'decline' ? { ...rule, declineConfirmed: true } : rule;
  const result: Rule[] = [];
  for (const rule of approved) {
    const replacements = changes.drafts.filter((draft) => draft.replaces === rule.id);
    if (replacements.length > 0) result.push(...replacements.map(confirmed));
    else if (!changes.removals.includes(rule.id)) result.push(rule);
  }
  result.push(...changes.drafts.filter((draft) => draft.replaces === null).map(confirmed));
  return result;
}

/** Forgets references to approved rules that no longer exist. */
export function withoutMissingRules(approved: readonly Rule[], changes: ChangeSet): ChangeSet {
  const exists = (id: string) => approved.some((rule) => rule.id === id);
  return {
    drafts: changes.drafts.map((draft) =>
      draft.replaces !== null && !exists(draft.replaces) ? { ...draft, replaces: null } : draft,
    ),
    removals: changes.removals.filter(exists),
  };
}
