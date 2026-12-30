import { h, svg } from './dom.js';
import { attempt, element, language, startPage, state } from './conversation.js';
import { dictionaries } from './i18n.js';

const API = '/demo/api';
const base = dictionaries[language];
const demo = base.visitor;
const t = { ...base, ...demo.page, notices: { ...base.notices, ...demo.notices } };

let callerIsTyped = false;
/** Ends the countdown of the call on the screen. */
let timer;

const startOver = () =>
  fetch(`${API}/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });

const known = await fetch(`${API}/state`).catch(() => null);
if (known?.status === 401) await startOver().catch(() => null);

const api = await startPage({
  base: API,
  dictionary: t,
  texts: {
    about: demo.about,
    'start-over': demo.startOver,
    'call-title': demo.callTitle,
    'caller-label': demo.callerLabel,
    'riding-label': demo.riding,
    ring: demo.ring,
    'film-title': demo.film,
    code: demo.code,
  },
  onUnauthorized: () => location.reload(),
  render: suggestCaller,
});
element('caller').placeholder = base.unknownCaller;

element('start-over').addEventListener('click', async () => {
  if (!confirm(demo.startOverQuestion)) return;
  await attempt(startOver);
  location.reload();
});
element('caller').addEventListener('input', () => {
  callerIsTyped = true;
});
element('call').addEventListener('submit', async (event) => {
  event.preventDefault();
  const callerName = element('caller').value.trim();
  const decision = await attempt(() => api('POST', '/call', { callerName, riding: element('riding').checked }));
  if (decision !== undefined) ring(callerName === '' ? base.unknownCaller : callerName, decision);
});

/** Offers a caller that one of the visitor's rules is about. */
function suggestCaller() {
  if (callerIsTyped) return;
  const named = state.rules.find((rule) => rule.when.caller.match === 'exact');
  const unknown = state.rules.some((rule) => rule.when.caller.match === 'unknown');
  element('caller').value = named?.when.caller.names[0] ?? (unknown ? '' : 'Anna');
}

/** The same screens as on the Android phone. */
function ring(caller, { action, delaySeconds, ruleId }) {
  clearTimeout(timer);
  const screen = (label, buttons, look = '') => {
    clearTimeout(timer);
    const phone = element('phone');
    phone.hidden = false;
    phone.className = `phone ${look}`;
    phone.replaceChildren(h('p', { class: 'label' }, label), h('p', { class: 'caller' }, caller), ...buttons);
  };
  const button = (kind, label, onclick, sign = signs[kind]()) =>
    h('button', { type: 'button', class: `field ${kind}`, onclick }, sign, h('span', {}, label));

  const ended = (label) => screen(label, []);
  const talking = (label) => screen(label, [button('decline', demo.hangUp, () => ended(demo.ended))], 'talking');
  const incoming = (label) =>
    screen(label, [
      button('answer', demo.answer, () => talking(demo.inCall)),
      button('decline', demo.decline, () => ended(demo.declined)),
    ]);
  const act = () => (action === 'answer' ? talking(demo.answeredByRule) : ended(demo.declinedByRule));
  const countDown = (left) => {
    if (left === 0) return act();
    const label = action === 'answer' ? demo.answeringIn(left) : demo.decliningIn(left);
    screen(label, [button('cancel', demo.cancel, () => incoming(demo.incoming), h('b', {}, String(left)))]);
    timer = setTimeout(() => countDown(left - 1), 1000);
  };

  if (action === 'show') incoming(ruleId === null ? demo.incomingNoRule : demo.incoming);
  else countDown(delaySeconds);
  element('phone').scrollIntoView({ block: 'nearest' });
}

const signs = {
  answer: () => sign(svg('circle', { cx: 12, cy: 12, r: 10 })),
  decline: () => sign(svg('path', { d: 'M3 3l18 18M21 3L3 21' })),
};

function sign(shape) {
  return svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'aria-hidden': 'true' }, shape);
}
