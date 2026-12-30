import { isObject } from '../json.ts';
import {
  ModelUnavailable,
  OutOfCalls,
  type CallBudget,
  type ChatMessage,
  type Model,
  type ModelReply,
  type ToolDefinition,
} from './model.ts';

/** Usable answers took 3 to 16 s. After this, the next model is a better bet than more waiting. */
const TIMEOUT_MS = 25_000;
const COOLDOWN_MS = 60_000;
const MAX_RESPONSE_BYTES = 1_000_000;
const MAX_TOKENS = 4000;

/** These concern the account or the connector, so another model would fail the same way. */
const ACCESS_ERRORS = [401, 402, 403];

export interface OpenRouterOptions {
  /** Everything before `/chat/completions`. */
  baseUrl: string;
  models: readonly string[];
  log: (event: string) => void;
  timeoutMs?: number;
  now?: () => number;
}

/** OpenRouter through a gateway that adds the key. This code has no key and sends no Authorization header. */
export class OpenRouter implements Model {
  readonly #options: OpenRouterOptions;
  readonly #now: () => number;
  /** A model that failed goes to the end of the line for a minute, so it does not cost a call in every step. */
  readonly #failedAt = new Map<string, number>();

  constructor(options: OpenRouterOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  async complete(
    messages: readonly ChatMessage[],
    tools: readonly ToolDefinition[],
    budget: CallBudget,
  ): Promise<ModelReply> {
    let attempted = false;
    for (const model of this.#modelsInOrder()) {
      try {
        budget.spend();
      } catch (error) {
        // The last calls went to models that failed: say that, not that the request was too long.
        if (attempted && error instanceof OutOfCalls && error.reason === 'step_limit') break;
        throw error;
      }
      attempted = true;
      const result = await this.#request(model, messages, tools);
      if (typeof result !== 'string') {
        this.#failedAt.delete(model);
        return result;
      }
      this.#options.log(`model ${model} failed: ${result}`);
      this.#failedAt.set(model, this.#now());
      if (ACCESS_ERRORS.some((status) => result === `status ${status}`)) break;
    }
    throw new ModelUnavailable();
  }

  #modelsInOrder(): string[] {
    const coolingDown = (model: string) => this.#now() - (this.#failedAt.get(model) ?? -Infinity) < COOLDOWN_MS;
    const { models } = this.#options;
    return [...models.filter((model) => !coolingDown(model)), ...models.filter(coolingDown)];
  }

  /** Returns the reply, or a short reason without any content. */
  async #request(
    model: string,
    messages: readonly ChatMessage[],
    tools: readonly ToolDefinition[],
  ): Promise<ModelReply | string> {
    try {
      const response = await fetch(`${this.#options.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          model,
          messages: mergeUserMessages(messages).map(toWire),
          tools: tools.map((tool) => ({ type: 'function', function: tool })),
          tool_choice: 'auto',
          temperature: 0.2,
          max_tokens: MAX_TOKENS,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(this.#options.timeoutMs ?? TIMEOUT_MS),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return `status ${response.status}`;
      }
      return readCompletion(await readLimited(response)) ?? 'unusable answer';
    } catch (error) {
      if (error instanceof SyntaxError) return 'unusable answer';
      return error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network error';
    }
  }
}

/** Some chat templates accept only alternating roles. */
function mergeUserMessages(messages: readonly ChatMessage[]): ChatMessage[] {
  const merged: ChatMessage[] = [];
  for (const message of messages) {
    const previous = merged.at(-1);
    if (message.role === 'user' && previous?.role === 'user') {
      merged[merged.length - 1] = { role: 'user', content: `${previous.content}\n\n${message.content}` };
    } else {
      merged.push(message);
    }
  }
  return merged;
}

function toWire(message: ChatMessage): object {
  switch (message.role) {
    case 'system':
    case 'user':
      return message;
    case 'assistant':
      return {
        role: 'assistant',
        content: message.content,
        ...(message.toolCalls.length === 0
          ? {}
          : {
              tool_calls: message.toolCalls.map(({ id, name, arguments: args }) => ({
                id,
                type: 'function',
                function: { name, arguments: args },
              })),
            }),
      };
    case 'tool':
      return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
  }
}

async function readLimited(response: Response): Promise<unknown> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_RESPONSE_BYTES) throw new SyntaxError('response too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function readCompletion(body: unknown): ModelReply | null {
  if (!isObject(body) || !Array.isArray(body['choices'])) return null;
  const choice: unknown = body['choices'][0];
  if (!isObject(choice) || !isObject(choice['message'])) return null;
  const { content, tool_calls: rawCalls } = choice['message'];
  const text = typeof content === 'string' ? content : '';
  const toolCalls = (Array.isArray(rawCalls) ? rawCalls : []).flatMap((call: unknown) => {
    if (!isObject(call) || !isObject(call['function'])) return [];
    const { name, arguments: args } = call['function'];
    if (typeof name !== 'string') return [];
    return [{ name, arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}) }];
  });
  return text.trim() === '' && toolCalls.length === 0 ? null : { text, toolCalls };
}
