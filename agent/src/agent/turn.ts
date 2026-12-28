import {
  ModelUnavailable,
  OutOfCalls,
  type CallBudget,
  type ChatMessage,
  type Model,
  type OutOfCallsReason,
} from '../model/model.ts';
import type { Rule } from '../rules/rule.ts';
import { ToolError } from './arguments.ts';
import type { ChangeSet } from './changes.ts';
import { systemPrompt } from './prompt.ts';
import { buildProposal, type Proposal } from './proposal.ts';
import { readReply } from './reply.ts';
import { isToolName, tools } from './tools.ts';
import { Workbench, type ToolResult } from './workbench.ts';

export interface Step {
  tool: string;
  ok: boolean;
  summary: string;
  detail: number | string | null;
}

export type Interruption = OutOfCallsReason | 'model_unavailable';

export interface TurnResult {
  outcome: { kind: 'answer' | 'question'; text: string } | { kind: 'interrupted'; reason: Interruption };
  steps: Step[];
  /** Drafts to continue with in the next turn. */
  changes: ChangeSet;
  /** What to show for approval, if anything. */
  proposal: Proposal | null;
}

export interface TurnInput {
  model: Model;
  budget: CallBudget;
  approved: readonly Rule[];
  changes: ChangeSet;
  history: readonly ChatMessage[];
  ownerText: string;
  onThinking: () => void;
  onStep: (step: Step) => void;
}

/** Handles one message of the owner: lets the model use the tools until it answers, asks, or runs out of calls. */
export async function runTurn(input: TurnInput): Promise<TurnResult> {
  const workbench = new Workbench(input.approved, input.changes, input.ownerText);
  const steps: Step[] = [];
  const outcome = await converse(input, workbench, (step) => {
    steps.push(step);
    input.onStep(step);
  });

  const { changes, agentCalls } = workbench;
  // While a question is open the drafts are only half of what the owner wants, so they wait for the answer.
  const proposal =
    outcome.kind === 'question'
      ? null
      : buildProposal({
          approved: input.approved,
          changes,
          agentCalls,
          ownerText: input.ownerText,
          incomplete: outcome.kind === 'interrupted',
        });
  return { outcome, steps, changes, proposal };
}

async function converse(
  { model, budget, history, onThinking }: TurnInput,
  workbench: Workbench,
  onStep: (step: Step) => void,
): Promise<TurnResult['outcome']> {
  const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt(workbench) }, ...history];
  let callNumber = 0;

  // Ends at the latest when the budget runs out.
  for (;;) {
    onThinking();
    let reply;
    try {
      reply = readReply(await model.complete(messages, tools, budget));
    } catch (error) {
      if (error instanceof OutOfCalls) return { kind: 'interrupted', reason: error.reason };
      if (error instanceof ModelUnavailable) return { kind: 'interrupted', reason: 'model_unavailable' };
      throw error;
    }

    if (reply.kind === 'text') return { kind: 'answer', text: reply.text };
    if (reply.kind === 'unusable') {
      messages.push({
        role: 'user',
        content: '[System: your last answer could not be read. Use a tool call, or answer the owner in plain text.]',
      });
      continue;
    }

    const calls = reply.calls.map((call) => ({ ...call, id: `call${String(++callNumber).padStart(5, '0')}` }));
    messages.push({
      role: 'assistant',
      content: reply.text,
      // Some providers refuse a request whose history has malformed tool calls.
      toolCalls: calls.map((call) => ({
        id: call.id,
        name: call.name.replace(/[^\w-]/g, '_').slice(0, 64) || 'unknown',
        arguments: isJson(call.arguments) ? call.arguments : '{}',
      })),
    });
    let question: string | null = null;
    for (const call of calls) {
      const { step, output } = runTool(workbench, call.name, call.arguments);
      onStep(step);
      if (step.ok && step.tool === 'ask_user' && typeof step.detail === 'string') question ??= step.detail;
      const note = budget.left === 1 ? { note: 'One step left. Answer the owner now in plain text.' } : {};
      messages.push({ role: 'tool', toolCallId: call.id, content: JSON.stringify({ ...output, ...note }) });
    }
    if (question !== null) return { kind: 'question', text: question };
  }
}

function runTool(workbench: Workbench, name: string, args: string): { step: Step; output: ToolResult['output'] } {
  try {
    if (!isToolName(name)) throw new ToolError(`unknown tool; use one of ${tools.map((tool) => tool.name).join(', ')}`);
    const { output, summary, detail } = workbench.run(name, args);
    return { step: { tool: name, ok: true, summary, detail }, output };
  } catch (error) {
    if (!(error instanceof ToolError)) throw error;
    return {
      step: { tool: isToolName(name) ? name : 'unknown', ok: false, summary: 'Corrected a mistake', detail: null },
      output: { ok: false, errors: error.problems },
    };
  }
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}
