import { h } from './dom.js';
import { attempt, change, element, language, refresh, startPage, state } from './conversation.js';
import { dictionaries } from './i18n.js';
import { pairingView, phonesView } from './view.js';

const PAIRING_POLL_MS = 3000;

const t = dictionaries[language];
const formatDate = (at) => new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(at);
const formatTime = (at) => new Intl.DateTimeFormat(language, { timeStyle: 'short' }).format(at);

let pairing = null;
let pairingTimer;

const api = await startPage({
  base: '/api',
  dictionary: t,
  texts: { 'log-out': t.logOut, 'phone-title': t.phone, connect: t.connect },
  onUnauthorized: () => location.replace('/login'),
  render: renderPhones,
});

element('log-out').addEventListener('click', async () => {
  await attempt(() => api('POST', '/logout'));
  location.replace('/login');
});
element('connect').addEventListener('click', async () => {
  const created = await attempt(() => api('POST', '/pairing-code'));
  if (created === undefined) return;
  pairing = { ...created, phonesBefore: state.phones.length };
  renderPairing();
  clearTimeout(pairingTimer);
  pairingTimer = setTimeout(pollPairing, PAIRING_POLL_MS);
});

function renderPhones() {
  element('phones').replaceChildren(
    phonesView(state.phones, t, formatDate, (phone) => {
      if (confirm(t.revokeQuestion)) void change('DELETE', `/phones/${phone.id}`);
    }),
  );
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
