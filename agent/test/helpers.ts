import type { Rule } from '../src/rules/rule.ts';

let nextId = 1;

export function rule(overrides: Partial<Rule> = {}): Rule {
  const id = `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`;
  return {
    id,
    version: 1,
    enabled: true,
    description: 'Test rule',
    when: { caller: { match: 'any' } },
    action: 'answer',
    delaySeconds: 3,
    ...overrides,
  };
}

export const exact = (...names: string[]) => ({ match: 'exact' as const, names });
