import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { CallBudget, ChatMessage, Model, ModelReply, ToolDefinition } from '../src/model/model.ts';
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

type Reply = ModelReply | Error;
type ScriptLine = Reply | ((messages: readonly ChatMessage[]) => Reply | Promise<Reply>);

/** Answers with the given replies in order. `requests` holds what it was asked. */
export class ScriptedModel implements Model {
  readonly requests: ChatMessage[][] = [];
  readonly #replies: ScriptLine[];

  constructor(...replies: ScriptLine[]) {
    this.#replies = replies;
  }

  add(...replies: ScriptLine[]): void {
    this.#replies.push(...replies);
  }

  async complete(messages: readonly ChatMessage[], _tools: readonly ToolDefinition[], budget: CallBudget): Promise<ModelReply> {
    budget.spend();
    this.requests.push(structuredClone([...messages]));
    const next = this.#replies.shift();
    if (next === undefined) throw new Error('the script has ended');
    const reply = typeof next === 'function' ? await next(messages) : next;
    if (reply instanceof Error) throw reply;
    return reply;
  }
}

export const says = (text: string): ModelReply => ({ text, toolCalls: [] });

export const uses = (...calls: [name: string, args: unknown][]): ModelReply => ({
  text: '',
  toolCalls: calls.map(([name, args]) => ({ name, arguments: typeof args === 'string' ? args : JSON.stringify(args) })),
});

export const answerAnia = { description: 'Ania', caller: 'exact', names: ['Ania'], riding: true, action: 'answer' };
export const declineUnknown = { description: 'Unknown', caller: 'unknown', action: 'decline' };

export function temporaryDirectory(t: TestContext): string {
  const directory = mkdtempSync(join(tmpdir(), 'pillion-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/** Starts a server on a random port. */
export async function listen(t: TestContext, listener: RequestListener): Promise<string> {
  const server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
