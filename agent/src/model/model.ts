export interface ToolCall {
  name: string;
  /** Raw JSON text from the model. May be malformed. */
  arguments: string;
}

export interface ModelReply {
  text: string;
  toolCalls: ToolCall[];
}

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls: (ToolCall & { id: string })[] }
  | { role: 'tool'; toolCallId: string; content: string };

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: object;
}

export interface Model {
  /** Must call `budget.spend()` before every request it sends. */
  complete(messages: readonly ChatMessage[], tools: readonly ToolDefinition[], budget: CallBudget): Promise<ModelReply>;
}

export type OutOfCallsReason = 'step_limit' | 'daily_limit';

export class OutOfCalls extends Error {
  readonly reason: OutOfCallsReason;

  constructor(reason: OutOfCallsReason) {
    super(reason);
    this.reason = reason;
  }
}

/** No model gave a usable answer. */
export class ModelUnavailable extends Error {}

export const CALLS_PER_MESSAGE = 6;

/** Counts the model calls made for one message of the owner. */
export class CallBudget {
  used = 0;
  readonly #takeFromDaily: () => boolean;

  /** `takeFromDaily` records one call and returns false when today's limit is used up. */
  constructor(takeFromDaily: () => boolean) {
    this.#takeFromDaily = takeFromDaily;
  }

  get left(): number {
    return CALLS_PER_MESSAGE - this.used;
  }

  spend(): void {
    if (this.left <= 0) throw new OutOfCalls('step_limit');
    if (!this.#takeFromDaily()) throw new OutOfCalls('daily_limit');
    this.used++;
  }
}
