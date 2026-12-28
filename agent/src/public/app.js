import { api, sendMessage } from './api.js';
import { h } from './dom.js';
import { dictionaries, languageOf } from './i18n.js';
import { emptyView, messageView, pairingView, phonesView, proposalView, rulesView, stepsView } from './view.js';

const BUSY_POLL_MS = 2000;
const PAIRING_POLL_MS = 3000;

const language = languageOf(navigator.language);
const t = dictionaries[language];
const element = (id) => document.getElementById(id);
const formatDate = (at) => new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(at);
const formatTime = (at) => new Intl.DateTimeFormat(language, { timeStyle: 'short' }).format(at);

let state = null;
/** The message being handled in this tab: its text and the steps so far. */
let sending = null;
let pairing = null;
let pairingTimer;
/** Id of the proposal on the page. */
let shownProposal;
let scrolledTo = '';

setStaticTexts();
listen();
await refresh();

function setStaticTexts() {
  document.documentElement.lang = language;
  document.title = t.documentTitle;
  const texts = {
    'log-out': t.logOut,
    demo: t.demo,
    'show-chat': t.chat,
    'show-settings': t.settings,
    'chat-title': t.chat,
    clear: t.clear,
    send: t.send,
    'rules-title': t.rules,
    'phone-title': t.phone,
    connect: t.connect,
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
    if (confirm(t.clearQuestion)) void change('DELETE', '/api/messages');
  });
  element('log-out').addEventListener('click', async () => {
    await attempt(() => api('POST', '/api/logout'));
    location.replace('/login');
  });
  element('connect').addEventListener('click', async () => {
    const created = await attempt(() => api('POST', '/api/pairing-code'));
    if (created === undefined) return;
    pairing = { ...created, phonesBefore: state.phones.length };
    renderPairing();
    clearTimeout(pairingTimer);
    pairingTimer = setTimeout(pollPairing, PAIRING_POLL_MS);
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

async function refresh() {
  const next = await attempt(() => api('GET', '/api/state'));
  if (next !== undefined) state = next;
  if (state === null) return;
  render();
  // Another tab, or a page that was reloaded in the middle, waits for the answer here.
  if (state.busy && sending === null) setTimeout(refresh, BUSY_POLL_MS);
}

async function change(method, path, body) {
  showError(null);
  const next = await attempt(() => api(method, path, body));
  if (next === undefined) return refresh();
  state = next;
  render();
}

async function attempt(action) {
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
            onApprove: (confirmDecline) => decide('/api/proposal/approve', confirmDecline ? { confirmDecline } : {}),
            onReject: () => decide('/api/proposal/reject'),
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
      onToggle: (rule, enabled) => void change('PATCH', `/api/rules/${rule.id}`, { enabled }),
      onDelete: (rule, text) => {
        if (confirm(t.deleteQuestion(text))) void change('DELETE', `/api/rules/${rule.id}`);
      },
    }),
  );
  element('phones').replaceChildren(
    phonesView(state.phones, t, formatDate, (phone) => {
      if (confirm(t.revokeQuestion)) void change('DELETE', `/api/phones/${phone.id}`);
    }),
  );
  if (focused) element(focused)?.focus({ preventScroll: true });
}

function renderPairing(message = null) {
  const content =
    pairing === null
      ? message
      : pairingView(pairing, state.origin, t, formatTime, () => {
          pairing = null;
          renderPairing();
          element('connect').focus();
        });
  element('pairing').replaceChildren(...(content === null ? [] : [content]));
}

async function pollPairing() {
  if (pairing === null) return;
  await refresh();
  if (pairing === null) return;
  const used = state.phones.length > pairing.phonesBefore;
  if (used || Date.now() >= pairing.expiresAt) {
    pairing = null;
    renderPairing(h('p', { role: 'status' }, used ? t.codeUsed : t.codeExpired));
    return;
  }
  pairingTimer = setTimeout(pollPairing, PAIRING_POLL_MS);
}
