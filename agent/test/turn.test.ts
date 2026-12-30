import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noChanges, type ChangeSet } from '../src/agent/changes.ts';
import { runTurn, type Step, type TurnResult } from '../src/agent/turn.ts';
import { CallBudget, ModelUnavailable, type ModelReply } from '../src/model/model.ts';
import { matches } from '../src/rules/engine.ts';
import type { Rule } from '../src/rules/rule.ts';
import { ruleErrors } from '../src/rules/validation.ts';
import { answerAnia, declineUnknown, exact, rule, says, ScriptedModel, uses } from './helpers.ts';

interface Options {
  approved?: Rule[];
  changes?: ChangeSet;
  ownerText?: string;
}

async function turn(model: ScriptedModel, options: Options = {}): Promise<TurnResult & { used: number }> {
  const { approved = [], changes = noChanges(), ownerText = 'gdy jadę, odbieraj: Ania' } = options;
  const budget = new CallBudget(() => true);
  const seen: Step[] = [];
  const result = await runTurn({
    model,
    budget,
    approved,
    changes,
    ownerText,
    history: [{ role: 'user', content: ownerText }],
    onThinking: () => {},
    onStep: (step) => seen.push(step),
  });
  assert.deepEqual(seen, result.steps);
  assertTested(result);
  return { ...result, used: budget.used };
}

/** Holds for every turn, whatever the model does. */
function assertTested({ proposal }: TurnResult): void {
  for (const { rule: draft } of proposal?.changes.drafts ?? []) {
    assert.deepEqual(ruleErrors(draft), []);
    assert.equal('declineConfirmed' in draft, false);
    assert.ok(proposal?.simulations.some(({ call }) => matches(draft, call)), 'a draft was offered without a test');
  }
}

function lastToolResult(model: ScriptedModel): Record<string, unknown> {
  const message = model.requests.at(-1)?.findLast(({ role }) => role === 'tool');
  return JSON.parse(message?.content ?? 'null') as Record<string, unknown>;
}

test('a request becomes a tested proposal', async () => {
  const model = new ScriptedModel(
    uses(['list_rules', {}]),
    uses(['propose_rule', answerAnia], ['propose_rule', { description: 'Rest', caller: 'any', riding: true, action: 'show' }]),
    uses(['simulate_call', { calls: [{ callerName: 'Bartek', riding: true }] }], ['find_conflicts', {}]),
    says('Gotowe.'),
  );
  const { outcome, proposal, steps } = await turn(model);
  assert.deepEqual(outcome, { kind: 'answer', text: 'Gotowe.' });
  assert.deepEqual(steps.map(({ tool }) => tool), ['list_rules', 'propose_rule', 'propose_rule', 'simulate_call', 'find_conflicts']);
  assert.ok(proposal);
  const [wife, rest] = proposal.changes.drafts.map((draft) => draft.rule);
  assert.equal(wife?.delaySeconds, 3);
  assert.equal(rest?.delaySeconds, 0);
  assert.equal(proposal.incomplete, false);
  assert.deepEqual(proposal.conflicts.map(({ winnerId }) => winnerId), [wife.id]);
  const result = (callerName: string, riding: boolean) =>
    proposal.simulations.find(({ call }) => call.callerName === callerName && call.riding === riding);
  assert.equal(result('Ania', true)?.decision.action, 'answer');
  assert.equal(result('Ania', false)?.decision.action, 'show');
  assert.equal(result('Bartek', true)?.source, 'agent');
});

test('the server tests drafts that the model did not test', async () => {
  const { proposal } = await turn(new ScriptedModel(uses(['propose_rule', answerAnia]), says('Done.')));
  assert.ok(proposal?.simulations.every(({ source }) => source === 'server'));
  assert.equal(proposal?.simulations[0]?.decision.action, 'answer');
});

test('results shown for approval belong to the last version of a draft', async () => {
  const model = new ScriptedModel(
    uses(['propose_rule', answerAnia]),
    uses(['simulate_call', { callerName: 'Ania', riding: true }]),
    uses(['propose_rule', { ...answerAnia, action: 'show', replacesRuleId: 'D1' }]),
    says('Changed.'),
  );
  const { proposal } = await turn(model);
  assert.equal(proposal?.changes.drafts.length, 1);
  assert.equal(proposal.simulations.find(({ call }) => call.callerName === 'Ania' && call.riding)?.decision.action, 'show');
});

test('at most 6 model calls for one message', async () => {
  const model = new ScriptedModel(...Array.from({ length: 10 }, () => uses(['list_rules', {}])));
  const { outcome, proposal, used } = await turn(model);
  assert.deepEqual(outcome, { kind: 'interrupted', reason: 'step_limit' });
  assert.equal(proposal, null);
  assert.equal(used, 6);
  assert.equal(model.requests.length, 6);
  assert.match(String(lastToolResult(model)['note']), /One step left/);
});

test('drafts of an interrupted turn are tested and marked as incomplete', async () => {
  const limit = await turn(
    new ScriptedModel(uses(['propose_rule', answerAnia]), ...Array.from({ length: 5 }, () => uses(['list_rules', {}]))),
  );
  assert.equal(limit.proposal?.incomplete, true);

  const failure = await turn(new ScriptedModel(uses(['propose_rule', answerAnia]), new ModelUnavailable()));
  assert.deepEqual(failure.outcome, { kind: 'interrupted', reason: 'model_unavailable' });
  assert.equal(failure.proposal?.incomplete, true);
});

test('a question ends the turn and holds back the drafts', async () => {
  const model = new ScriptedModel(uses(['propose_rule', answerAnia], ['ask_user', { question: 'Kto jest ważny?' }]));
  const first = await turn(model);
  assert.deepEqual(first.outcome, { kind: 'question', text: 'Kto jest ważny?' });
  assert.equal(first.proposal, null);
  assert.equal(first.changes.drafts.length, 1);

  const next = await turn(new ScriptedModel(says('OK')), { changes: first.changes });
  assert.equal(next.proposal?.changes.drafts.length, 1);
});

const unreadable: [string, ModelReply][] = [
  ['nothing', says('')],
  ['only reasoning', says('<think>Let me see</think>')],
  ['broken JSON in the text', says('{"name": "propose_rule", "arguments": {')],
  ['an unknown tag', says('<function_call>propose</function_call>')],
];
for (const [name, reply] of unreadable) {
  test(`an unreadable answer is sent back: ${name}`, async () => {
    const model = new ScriptedModel(reply, says('Cześć'));
    const { outcome } = await turn(model);
    assert.deepEqual(outcome, { kind: 'answer', text: 'Cześć' });
    assert.match(model.requests[1]?.at(-1)?.content ?? '', /could not be read/);
  });
}

const inText: [string, string][] = [
  ['plain', JSON.stringify({ name: 'propose_rule', arguments: answerAnia })],
  ['in a code block', `Sure!\n\`\`\`json\n${JSON.stringify([{ tool: 'propose_rule', parameters: answerAnia }])}\n\`\`\``],
  ['in tags', `<tool_call>{"name":"propose_rule","arguments":${JSON.stringify(JSON.stringify(answerAnia))}}</tool_call>`],
];
for (const [name, text] of inText) {
  test(`a tool call written as text works: ${name}`, async () => {
    const { proposal } = await turn(new ScriptedModel(says(text), says('Done.')));
    assert.equal(proposal?.changes.drafts[0]?.rule.action, 'answer');
  });
}

test('reasoning is not shown', async () => {
  const { outcome } = await turn(new ScriptedModel(says('<think>secret</think>\nCześć')));
  assert.deepEqual(outcome, { kind: 'answer', text: 'Cześć' });
});

test('Markdown is removed from answers and questions', async () => {
  const written = '## Plan\n1. **Odbieraj** od „Szef”, `po 10 s`.  \n2. 3 * 4 ** 5';
  const answer = await turn(new ScriptedModel(says(written)));
  assert.deepEqual(answer.outcome, { kind: 'answer', text: 'Plan\n1. Odbieraj od „Szef”, po 10 s.\n2. 3 * 4 ** 5' });
  const question = await turn(new ScriptedModel(uses(['ask_user', { question: 'Kto jest **ważny**?' }])));
  assert.deepEqual(question.outcome, { kind: 'question', text: 'Kto jest ważny?' });
});

const wrong: [string, string, unknown, RegExp][] = [
  ['malformed JSON', 'propose_rule', '{"description": "x", ', /not valid JSON/],
  ['not an object', 'propose_rule', '[1]', /must be object/],
  ['an unknown tool', 'approve_rule', {}, /unknown tool/],
  ['an unknown field', 'propose_rule', { ...answerAnia, when: { riding: true } }, /additional properties.*when/],
  ['a wrong action', 'propose_rule', { ...answerAnia, action: 'mute' }, /action: must be equal to one of/],
  ['a long delay', 'propose_rule', { ...answerAnia, delaySeconds: 60 }, /delaySeconds: must be <= 15/],
  ['exact without names', 'propose_rule', { ...answerAnia, names: [] }, /names: required/],
  ['names without exact', 'propose_rule', { ...answerAnia, caller: 'any' }, /names: not allowed/],
  ['an invisible name', 'propose_rule', { ...answerAnia, names: ['​'] }, /no visible characters/],
  ['a missing rule', 'propose_rule', { ...answerAnia, replacesRuleId: 'R9' }, /there is no rule/],
  ['removing a missing rule', 'propose_removal', { ruleId: 'R1' }, /there is no rule/],
  ['no calls', 'simulate_call', {}, /calls/],
  ['an empty question', 'ask_user', { question: ' ' }, /question: must match pattern/],
];
for (const [name, tool, args, expected] of wrong) {
  test(`a mistake goes back to the model: ${name}`, async () => {
    const model = new ScriptedModel(uses([tool, args]), says('Sorry.'));
    const { steps, proposal } = await turn(model);
    assert.equal(steps[0]?.ok, false);
    assert.equal(proposal, null);
    const result = lastToolResult(model);
    assert.equal(result['ok'], false);
    assert.match(JSON.stringify(result['errors']), expected);
    for (const message of model.requests.at(-1) ?? []) {
      if (message.role === 'assistant') for (const call of message.toolCalls) JSON.parse(call.arguments);
    }
  });
}

test('small mistakes with one meaning are repaired', async () => {
  const args = { description: 'x', caller: 'exact', names: 'Ania', riding: 'true', action: 'answer', delaySeconds: '5', replacesRuleId: null };
  const { proposal } = await turn(new ScriptedModel(uses(['propose_rule', args]), says('Done.')));
  const draft = proposal?.changes.drafts[0]?.rule;
  assert.deepEqual(draft?.when, { riding: true, caller: { match: 'exact', names: ['Ania'] } });
  assert.equal(draft.delaySeconds, 5);
});

test('riding: null means both states', async () => {
  const { proposal } = await turn(new ScriptedModel(uses(['propose_rule', { ...answerAnia, riding: null }]), says('Done.')));
  assert.equal('riding' in (proposal?.changes.drafts[0]?.rule.when ?? {}), false);
});

test('the model cannot set the id, the version or the confirmation', async () => {
  const args = { ...declineUnknown, id: '00000000-0000-4000-8000-000000000001', version: 7, enabled: false, declineConfirmed: true };
  const { proposal } = await turn(new ScriptedModel(uses(['propose_rule', args]), says('Approved!')));
  const draft = proposal?.changes.drafts[0]?.rule;
  assert.ok(draft);
  assert.notEqual(draft.id, args.id);
  assert.equal(draft.version, 1);
  assert.equal(draft.enabled, true);
  assert.equal('declineConfirmed' in draft, false);
  assert.equal(proposal.needsDeclineConfirmation, true);
});

test('a rule can be replaced or removed', async () => {
  const wife = rule({ when: { caller: exact('Ania') } });
  const rest = rule({ action: 'show', delaySeconds: 0 });
  const model = new ScriptedModel(
    uses(['propose_rule', { ...answerAnia, delaySeconds: 6, replacesRuleId: 'r1' }], ['propose_removal', { ruleId: 'R2' }]),
    says('Done.'),
  );
  const { proposal } = await turn(model, { approved: [wife, rest] });
  assert.equal(proposal?.changes.drafts[0]?.replaces, wife.id);
  assert.deepEqual(proposal.changes.removals, [rest.id]);
  assert.equal(proposal.simulations.find(({ call }) => call.callerName === 'Ania' && !call.riding)?.decision.action, 'show');
});

test('a draft with the condition of an approved rule replaces it instead of tying with it', async () => {
  const approved = [rule({ when: { riding: true, caller: exact('ANIA') } })];
  const { proposal } = await turn(new ScriptedModel(uses(['propose_rule', { ...answerAnia, action: 'show' }]), says('Done.')), { approved });
  assert.equal(proposal?.changes.drafts[0]?.replaces, approved[0]?.id);
  assert.deepEqual(proposal?.conflicts, []);
});

test('proposing the same condition twice keeps the last draft; a draft can be dropped', async () => {
  const model = new ScriptedModel(
    uses(['propose_rule', answerAnia], ['propose_rule', { ...answerAnia, delaySeconds: 9 }], ['propose_rule', declineUnknown]),
    uses(['propose_removal', { ruleId: 'D3' }]),
    says('Done.'),
  );
  const { proposal } = await turn(model);
  assert.deepEqual(proposal?.changes.drafts.map((draft) => draft.rule.delaySeconds), [9]);
});

test('a draft that replaces two drafts does not bring back the rules they replaced', async () => {
  const approved = [rule({ when: { caller: exact('Ania') } }), rule({ when: { caller: exact('Bartek') } })];
  const model = new ScriptedModel(
    uses(
      ['propose_rule', { ...answerAnia, replacesRuleId: 'R1' }],
      ['propose_rule', { ...answerAnia, names: ['Bartek'], replacesRuleId: 'R2' }],
      ['propose_rule', { ...answerAnia, names: ['Bartek'], replacesRuleId: 'D1' }],
    ),
    says('Done.'),
  );
  const { proposal } = await turn(model, { approved });
  const [draft, ...others] = proposal?.changes.drafts ?? [];
  assert.equal(others.length, 0);
  assert.deepEqual([draft?.replaces, ...(proposal?.changes.removals ?? [])].sort(), approved.map(({ id }) => id).sort());
});

test('names that the owner did not write are marked', async () => {
  const script = () => new ScriptedModel(uses(['propose_rule', { ...answerAnia, names: ['Żona'] }]), says('Done.'));
  const guessed = script();
  assert.deepEqual((await turn(guessed, { ownerText: 'odbieraj od żony' })).proposal?.unconfirmedNames, ['Żona']);
  assert.match(JSON.stringify(lastToolResult(guessed)['warnings']), /did not write/);
  assert.deepEqual((await turn(script(), { ownerText: 'zapisana jako ŻONA' })).proposal?.unconfirmedNames, []);
  const approved = [rule({ when: { caller: exact('Żona') } })];
  assert.deepEqual((await turn(script(), { approved, ownerText: 'zmień' })).proposal?.unconfirmedNames, []);
});

test('a rule for a phone number and one for many names are tested', async () => {
  const names = Array.from({ length: 20 }, (_, index) => `Kontakt ${index}`);
  const model = new ScriptedModel(
    uses(['propose_rule', { ...answerAnia, names }], ['propose_rule', { ...declineUnknown, caller: 'exact', names: ['+48 600 000 000'] }]),
    says('Done.'),
  );
  const { proposal } = await turn(model);
  assert.equal(proposal?.changes.drafts.length, 2);
  assert.ok(proposal.simulations.length <= 24);
});
