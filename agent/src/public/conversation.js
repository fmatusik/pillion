import { connect } from './api.js';
import { h } from './dom.js';
import { dictionaries, languageOf } from './i18n.js';
import { emptyView, messageView, proposalView, rulesView, stepsView } from './view.js';

const BUSY_POLL_MS = 2000;

export const language = languageOf(navigator.language);
export const element = (id) => document.getElementById(id);

let t = dictionaries[language];
let api;
let sendMessage;
let onRender = () => {};
export let state = null;
/** The message being handled in this tab: its text and the steps so far. */
let sending = null;
/** Id of the proposal on the page. */
let shownProposal;
let scrolledTo = '';

/**
 * Starts the conversation and the rules, which the owner's page and the public demo share. `base` is where the API is,
 * `texts` the static texts of this page by element id, `render` draws the rest of the page.
 */
export async function startPage({ base, dictionary, texts, onUnauthorized, render }) {
  t = dictionary;
  ({ api, sendMessage } = connect(base, onUnauthorized));
  onRender = render;
  setStaticTexts(texts);
  listen();
  await refresh();
  return api;
}

function setStaticTexts(pageTexts) {
  document.documentElement.lang = language;
  document.title = t.documentTitle;
  const texts = {
    demo: t.demo,
    'show-chat': t.chat,
    'show-settings': t.settings,
    'chat-title': t.chat,
    clear: t.clear,
    send: t.send,
    'rules-title': t.rules,
    ...pageTexts,
  };
  for (const [id, text] of Object.entries(texts)) element(id).textContent = text;
  document.querySelector('label[for="text"]').textContent = t.messageLabel;
  element('text').placeholder = t.messagePlaceholder;
  showView('chat');
}

function listen() {
  element('show-chat').addEventListener('click', () => showView('chat'));
  element('show-settings').addEventListener('click', () => showView('settings'));
  element('composer').addEventListener('submit', (event) => {
    event.preventDefault();
    void submit();
  });
  element('text').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    element('composer').requestSubmit();
  });
  element('clear').addEventListener('click', () => {
    if (confirm(t.clearQuestion)) void change('DELETE', '/messages');
  });
}

/** On a narrow screen only one of the two halves is visible. */
function showView(name) {
  document.body.dataset.view = name;
  element('show-chat').setAttribute('aria-pressed', String(name === 'chat'));
  element('show-settings').setAttribute('aria-pressed', String(name === 'settings'));
}

async function submit() {
  const input = element('text');
  const text = input.value.trim();
  if (text === '' || isBusy()) return;
  sending = { text, steps: [] };
  input.value = '';
  showError(null);
  render();
  try {
    await sendMessage(text, (event) => {
      if (event.type === 'step') sending.steps.push(event.step);
      if (event.type === 'state') state = event.state;
      if (event.type === 'error') showError(event.error);
      renderLive();
    });
  } catch (error) {
    if (input.value === '') input.value = text;
    showError(error.message);
  }
  sending = null;
  await refresh();
  // On a touch screen this would open the keyboard over the answer.
  if (matchMedia('(pointer: fine)').matches) input.focus();
}

export async function refresh() {
  const next = await attempt(() => api('GET', '/state'));
  if (next !== undefined) state = next;
  if (state === null) return;
  render();
  // Another tab, or a page that was reloaded in the middle, waits for the answer here.
  if (state.busy && sending === null) setTimeout(refresh, BUSY_POLL_MS);
}

export async function change(method, path, body) {
  showError(null);
  const next = await attempt(() => api(method, path, body));
  if (next === undefined) return refresh();
  state = next;
  render();
}

export async function attempt(action) {
  try {
    return await action();
  } catch (error) {
    showError(error.message);
    return undefined;
  }
}

function showError(code) {
  const box = element('error');
  box.hidden = code === null;
  box.textContent = code === null ? '' : (t.errors[code] ?? t.errors.other);
}

function isBusy() {
  return sending !== null || state?.busy === true;
}

function render() {
  const { messages, demo, modelCalls } = state;
  element('demo').hidden = !demo;
  element('calls').hidden = demo;
  element('calls').textContent = t.callsLeft(Math.max(0, modelCalls.limit - modelCalls.used), modelCalls.limit);
  element('send').disabled = isBusy();
  element('clear').disabled = isBusy();
  element('clear').hidden = messages.length === 0;

  const items = messages.map((message) => messageView(message, t));
  const isStored = messages.at(-1)?.from === 'owner' && messages.at(-1).text === sending?.text;
  if (sending !== null && !isStored) items.push(messageView({ from: 'owner', text: sending.text }, t));
  if (items.length === 0) items.push(emptyView(t, useExample));
  element('messages').replaceChildren(...items);

  renderProposal();
  renderLive();
  renderSettings();
}

function useExample(text) {
  element('text').value = text;
  element('text').focus();
}

function renderLive() {
  const live = isBusy()
    ? [h('div', { class: 'message agent working' }, h('h3', {}, t.thinking), stepsView(sending?.steps ?? [], t))]
    : [];
  element('live').replaceChildren(...live);
  scrollToEnd();
}

function renderProposal() {
  const proposal = isBusy() ? null : state.proposal;
  // Keeps the ticked box and the focus when something else on the page changes.
  if (proposal?.id === shownProposal) return;
  shownProposal = proposal?.id;
  const body = { proposalId: proposal?.id };
  const decide = async (path, extra) => {
    await change('POST', path, { ...body, ...extra });
    element('scroller').focus();
  };
  element('proposal').replaceChildren(
    ...(proposal === null
      ? []
      : [
          proposalView(proposal, state.rules, t, {
            onApprove: (confirmDecline) => decide('/proposal/approve', confirmDecline ? { confirmDecline } : {}),
            onReject: () => decide('/proposal/reject'),
          }),
        ]),
  );
}

/** Follows the conversation, but only when something was added, so it does not pull the reader away. */
function scrollToEnd() {
  const position = [state.messages.at(-1)?.id, state.proposal?.id, isBusy(), sending?.steps.length].join();
  if (position === scrolledTo) return;
  scrolledTo = position;
  const scroller = element('scroller');
  scroller.scrollTop = scroller.scrollHeight;
  // With a long proposal, starts at the answer above it instead of at its buttons.
  const answer = element('messages').lastElementChild;
  if (state.proposal !== null && !isBusy() && answer.getBoundingClientRect().top < scroller.getBoundingClientRect().top) {
    answer.scrollIntoView({ block: 'start' });
  }
}

function renderSettings() {
  const focused = document.activeElement?.id;
  element('rules').replaceChildren(
    rulesView(state.rules, t, isBusy(), {
      onToggle: (rule, enabled) => void change('PATCH', `/rules/${rule.id}`, { enabled }),
      onDelete: (rule, text) => {
        if (confirm(t.deleteQuestion(text))) void change('DELETE', `/rules/${rule.id}`);
      },
    }),
  );
  onRender();
  if (focused) element(focused)?.focus({ preventScroll: true });
}
