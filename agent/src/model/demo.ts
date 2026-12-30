import type { CallBudget, ChatMessage, Model, ModelReply, ToolDefinition } from './model.ts';

type Language = 'pl' | 'en';

const TEXT = {
  pl: {
    whichName: 'Pod jaką nazwą ta osoba jest zapisana w kontaktach iPhone’a?',
    whoIsImportant: 'Kto jest ważny? Podaj nazwy dokładnie tak, jak są zapisane w kontaktach iPhone’a.',
    rule: (action: string, who: string) => `${{ answer: 'Odbieraj', decline: 'Odrzucaj', show: 'Tylko pokazuj' }[action]}: ${who}`,
    unknown: 'nieznane numery',
    rest: 'pozostali',
    done: 'Przygotowałem propozycję i sprawdziłem ją na próbnych połączeniach. Zatwierdź ją, jeśli się zgadza.',
  },
  en: {
    whichName: 'Under which name is this person saved in the iPhone contacts?',
    whoIsImportant: 'Who is important? Give the names exactly as they are saved in the iPhone contacts.',
    rule: (action: string, who: string) => `${{ answer: 'Answer', decline: 'Decline', show: 'Only show' }[action]}: ${who}`,
    unknown: 'unknown numbers',
    rest: 'everyone else',
    done: 'I prepared a proposal and tested it on simulated calls. Approve it if it is right.',
  },
};

/** A fixed script for trying the page without a model. It only understands a few words. */
export class DemoModel implements Model {
  readonly #delayMs: number;

  constructor(delayMs = 500) {
    this.#delayMs = delayMs;
  }

  async complete(
    messages: readonly ChatMessage[],
    _tools: readonly ToolDefinition[],
    budget: CallBudget,
  ): Promise<ModelReply> {
    budget.spend();
    await new Promise((resolve) => setTimeout(resolve, this.#delayMs));

    const lastOwner = messages.findLastIndex((message) => message.role === 'user');
    const last = messages[lastOwner]?.content ?? '';
    const previous = messages[lastOwner - 1];
    const answersQuestion = previous?.role === 'assistant' && previous.content.trim().endsWith('?');
    const request = answersQuestion ? `${messages[lastOwner - 2]?.content ?? ''} ${last}` : last;
    const step = messages.slice(lastOwner).filter((message) => message.role === 'assistant').length;
    const language: Language = /[ąćęłńóśźż]|odbier|jad[ęe]/i.test(request) ? 'pl' : 'en';
    return script(step, request, answersQuestion ? last : null, TEXT[language]);
  }
}

function script(step: number, request: string, answer: string | null, text: (typeof TEXT)[Language]): ModelReply {
  const names = [...(answer ?? request).matchAll(/["„”“]([^"„”“]+)["”“]/g)].map((match) => match[1] ?? '');
  // In English a name keeps its form, so a capital letter inside the sentence is enough.
  if (names.length === 0 && answer === null && text === TEXT.en) {
    names.push(...[...request.matchAll(/(?<=[a-z,] )[A-Z][a-z]+/g)].map(([name]) => name));
  }
  if (names.length === 0 && answer !== null) names.push(...answer.split(',').map((name) => name.trim()));
  const riding = /jad[ęe]|jazd|rid(e|ing)/i.test(request) ? { riding: true } : {};
  const action = /odrzuc|declin|reject/i.test(request) ? 'decline' : 'answer';
  const seconds = /(\d+) ?s(?:\b|e[ck])/i.exec(request)?.[1];
  const delay = seconds === undefined ? {} : { delaySeconds: Number(seconds) };
  const everyone = /wszyst|everyone|every call|all calls/i.test(request);
  const unknown = /nieznan|unknown/i.test(request);

  if (step === 0) return tools(['list_rules', {}]);
  if (step === 1) {
    if (names.length === 0 && !everyone && !unknown) {
      return tools(['ask_user', { question: /ważn|important/i.test(request) ? text.whoIsImportant : text.whichName }]);
    }
    const target =
      names.length > 0
        ? { caller: 'exact', names, description: text.rule(action, names.join(', ')) }
        : unknown
          ? { caller: 'unknown', description: text.rule(action, text.unknown) }
          : { caller: 'any', description: text.rule(action, text.rest) };
    const rest = { caller: 'any', action: 'show', description: text.rule('show', text.rest), ...riding };
    return tools(
      ['propose_rule', { ...target, action, ...riding, ...delay }],
      ...(/reszt|the rest|others/i.test(request) && !everyone ? [['propose_rule', rest] as const] : []),
    );
  }
  if (step === 2) {
    const callers = [names[0] ?? '', 'Jan Kowalski'];
    const calls = callers.flatMap((callerName) => [true, false].map((isRiding) => ({ callerName, riding: isRiding })));
    return tools(['simulate_call', { calls }], ['find_conflicts', {}]);
  }
  return { text: text.done, toolCalls: [] };
}

function tools(...calls: (readonly [string, object])[]): ModelReply {
  return { text: '', toolCalls: calls.map(([name, args]) => ({ name, arguments: JSON.stringify(args) })) };
}
