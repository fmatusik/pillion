import { isObject } from '../json.ts';
import type { ModelReply, ToolCall } from '../model/model.ts';
import { isToolName } from './tools.ts';

const MAX_TOOL_CALLS = 8;
const MAX_TEXT = 2000;

export type ReadReply =
  | { kind: 'tools'; calls: ToolCall[]; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'unusable' };

/** Decides what the model meant. Weak models often write tool calls into the text. */
export function readReply(reply: ModelReply): ReadReply {
  const text = withoutReasoning(reply.text);
  if (reply.toolCalls.length > 0) return { kind: 'tools', calls: reply.toolCalls.slice(0, MAX_TOOL_CALLS), text };

  const calls = toolCallsInText(text);
  if (calls.length > 0) return { kind: 'tools', calls: calls.slice(0, MAX_TOOL_CALLS), text: '' };
  if (text === '' || /^\s*(```\w*\s*)?[[{]/.test(text) || /<\/?(tool|function)_?call/i.test(text)) {
    return { kind: 'unusable' };
  }
  return { kind: 'text', text: withoutMarkdown(text).slice(0, MAX_TEXT) };
}

/** The page shows plain text, but some models write Markdown anyway. */
export function withoutMarkdown(text: string): string {
  return text
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(\S|\S.*?\S)\*\*/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/[ \t]+$/gm, '');
}

function withoutReasoning(text: string): string {
  return text
    .replace(/<think(ing)?>[\s\S]*?<\/think(ing)?>/gi, '')
    .replace(/^[\s\S]*<\/think(ing)?>/i, '')
    .trim();
}

function toolCallsInText(text: string): ToolCall[] {
  const tagged = [...text.matchAll(/<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/gi)].map((match) => match[1] ?? '');
  const fenced = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((match) => match[1] ?? '');
  const candidates = tagged.length > 0 ? tagged : fenced.length > 0 ? fenced : [text];
  return candidates.flatMap((candidate) => {
    try {
      const value: unknown = JSON.parse(candidate.trim());
      return (Array.isArray(value) ? value : [value]).flatMap(asToolCall);
    } catch {
      return [];
    }
  });
}

function asToolCall(value: unknown): ToolCall[] {
  if (!isObject(value)) return [];
  const call = isObject(value['function']) ? value['function'] : value;
  const name = call['name'] ?? call['tool'];
  const args = call['arguments'] ?? call['parameters'] ?? {};
  if (typeof name !== 'string' || !isToolName(name)) return [];
  return [{ name, arguments: typeof args === 'string' ? args : JSON.stringify(args) }];
}
