import type { ChatMessage } from './model/model.ts';
import type { Message, Notice } from './store.ts';

const MAX_MESSAGES = 20;
const MAX_CHARACTERS = 8000;

const NOTICES: Record<Notice, string> = {
  approved: 'the owner approved the proposal; its rules are now in force',
  rejected: 'the owner rejected the proposal; its drafts are gone',
  step_limit: 'the assistant ran out of steps before it answered',
  daily_limit: 'the assistant could not answer: daily limit',
  model_unavailable: 'the assistant could not answer: no model available',
  internal_error: 'the assistant could not answer: server error',
};

/** The most recent part of the conversation, as the model sees it. The last message is always included. */
export function toHistory(messages: readonly Message[]): ChatMessage[] {
  const history: ChatMessage[] = [];
  let characters = 0;
  for (const message of messages.slice(-MAX_MESSAGES).reverse()) {
    const chat = toChatMessage(message);
    characters += chat.content.length;
    if (history.length > 0 && characters > MAX_CHARACTERS) break;
    history.unshift(chat);
  }
  return history;
}

function toChatMessage(message: Message): ChatMessage {
  switch (message.from) {
    case 'owner':
      return { role: 'user', content: message.text };
    case 'agent':
      return { role: 'assistant', content: message.text, toolCalls: [] };
    case 'server':
      return { role: 'user', content: `[System: ${NOTICES[message.notice]}.]` };
  }
}

export function ownerTextOf(messages: readonly Message[]): string {
  return messages.flatMap((message) => (message.from === 'owner' ? [message.text] : [])).join('\n');
}
