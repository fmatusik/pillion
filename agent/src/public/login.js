import { dictionaries, languageOf } from './i18n.js';

const language = languageOf(navigator.language);
const t = dictionaries[language];
const message = document.getElementById('message');

document.documentElement.lang = language;
document.title = `Pillion: ${t.login}`;

// Opening a login link while this page is already open changes only the fragment and does not load the page again.
addEventListener('hashchange', start);
await start();

async function start() {
  const token = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  await (token === '' ? resume() : logIn(token));
}

/** A link from another site arrives without the session cookie, so an owner who is logged in can land here. */
async function resume() {
  const response = await fetch('/api/state').catch(() => null);
  if (response?.ok) location.replace('/');
  else explain(t.loginHelp);
}

async function logIn(ownerToken) {
  message.textContent = t.loggingIn;
  const response = await fetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: ownerToken }),
  }).catch(() => null);
  if (response?.ok) location.replace('/');
  else if (response?.status === 401) explain(t.loginInvalid);
  else message.textContent = response?.status === 429 ? t.loginLimited : t.errors.other;
}

function explain(text) {
  message.textContent = text;
  document.getElementById('command').hidden = false;
}
