import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { findConflicts } from '../src/rules/conflicts.ts';
import { matches, simulate } from '../src/rules/engine.ts';
import type { Call, Decision, Rule } from '../src/rules/rule.ts';
import { ruleErrors } from '../src/rules/validation.ts';
import { exact, rule } from './helpers.ts';

interface Case {
  name: string;
  rules: Rule[];
  call: Call;
  expected: Decision;
}
const { cases } = JSON.parse(
  readFileSync(new URL('../../contracts/rule-cases.json', import.meta.url), 'utf8'),
) as { cases: Case[] };

assert.ok(cases.length > 20);
for (const { name, rules, call, expected } of cases) {
  test(`contract: ${name}`, () => {
    for (const each of rules) assert.deepEqual(ruleErrors(each), []);
    assert.deepEqual(simulate(rules, call), expected);
  });
}

test('the schema rejects what is not a rule', () => {
  const valid = rule();
  assert.deepEqual(ruleErrors(valid), []);
  const invalid: unknown[] = [
    null,
    'rule',
    { ...valid, id: '1' },
    { ...valid, version: 2 },
    { ...valid, action: 'mute' },
    { ...valid, delaySeconds: 16 },
    { ...valid, delaySeconds: 1.5 },
    { ...valid, description: '' },
    { ...valid, extra: true },
    { ...valid, when: { caller: { match: 'exact', names: [] } } },
    { ...valid, when: { caller: { match: 'exact', names: ['  '] } } },
    { ...valid, when: { caller: { match: 'exact', names: ['​'] } } },
    { ...valid, when: { caller: { match: 'any', names: ['Ania'] } } },
    { ...valid, when: {} },
  ];
  for (const value of invalid) assert.notDeepEqual(ruleErrors(value), [], JSON.stringify(value));
});

test('a name of invisible characters matches nobody, not even a withheld number', () => {
  const invisible = rule({ when: { caller: { match: 'exact', names: ['\u200b\u2060'] } } });
  assert.equal(matches(invisible, { callerName: '', riding: true }), false);
});

test('a more specific rule wins a conflict', () => {
  const wife = rule({ when: { riding: true, caller: exact('Ania') } });
  const rest = rule({ action: 'show', delaySeconds: 0 });
  assert.deepEqual(findConflicts([rest, wife]), [
    { ruleIds: [rest.id, wife.id], winnerId: wife.id, example: { callerName: 'Ania', riding: true } },
  ]);
});

test('equal rules with different actions are a tie', () => {
  const answer = rule({ when: { caller: exact('Bartek', 'ANIA') } });
  const show = rule({ when: { caller: exact('ania') }, action: 'show', delaySeconds: 0 });
  const [conflict, ...others] = findConflicts([answer, show]);
  assert.equal(others.length, 0);
  assert.equal(conflict?.winnerId, null);
  assert.equal(conflict.example.callerName, 'ANIA');
});

test('no conflict: same action, no shared call, disabled', () => {
  const answer = rule({ when: { riding: true, caller: exact('Ania') } });
  assert.deepEqual(findConflicts([answer, rule()]), []);
  assert.deepEqual(findConflicts([answer, rule({ action: 'show', when: { riding: false, caller: { match: 'any' } } })]), []);
  assert.deepEqual(findConflicts([answer, rule({ action: 'show', when: { caller: exact('Bartek') } })]), []);
  assert.deepEqual(findConflicts([answer, rule({ action: 'show', when: { caller: { match: 'unknown' } } })]), []);
  assert.deepEqual(findConflicts([answer, rule({ action: 'show', enabled: false })]), []);
});

test('the example of every conflict matches both rules', () => {
  const callers: Rule['when']['caller'][] = [exact('Ania', '600 000 000'), exact('Other contact'), { match: 'any' }, { match: 'unknown' }];
  const rules = callers.flatMap((caller) =>
    [undefined, true, false].flatMap((riding) =>
      (['answer', 'show'] as const).map((action) =>
        rule({ action, when: riding === undefined ? { caller } : { riding, caller } }),
      ),
    ),
  );
  const conflicts = findConflicts(rules);
  assert.ok(conflicts.length > 50);
  for (const { ruleIds, example } of conflicts) {
    for (const id of ruleIds) assert.ok(matches(rules.find((each) => each.id === id)!, example));
  }
});
