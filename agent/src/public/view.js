import { h, svg } from './dom.js';
import { encodeQr } from './qr.js';
import { callerText, ruleText } from './rule-text.js';

export function messageView(message, t) {
  const text = message.from === 'server' ? t.notices[message.notice] : message.text;
  const who = { owner: t.you, agent: t.agent, server: 'Pillion' }[message.from];
  return h(
    'article',
    { class: `message ${message.from}` },
    h('h3', {}, who),
    stepsView(message.steps ?? [], t),
    h('p', {}, text),
  );
}

export function stepsView(steps, t) {
  if (steps.length === 0) return null;
  return h('ul', { class: 'steps' }, steps.map((step) => h('li', {}, stepText(step, t))));
}

function stepText({ tool, ok, detail, summary }, t) {
  if (!ok) return t.stepFailed;
  return t.steps[tool]?.(detail) ?? summary;
}

export function emptyView(t, onExample) {
  return h(
    'div',
    { class: 'empty' },
    h('p', { class: 'lead' }, t.emptyTitle),
    h('p', { class: 'muted' }, t.emptyText),
    h('ul', {}, t.examples.map((text) => h('li', {}, h('button', { type: 'button', onclick: () => onExample(text) }, text)))),
  );
}

export function proposalView(proposal, approved, t, { onApprove, onReject }) {
  const { drafts, removals } = proposal.changes;
  const byId = new Map([...approved, ...drafts.map(({ rule }) => rule)].map((rule) => [rule.id, rule]));
  const textOf = (id) => ruleText(byId.get(id), t);

  const approve = h(
    'button',
    { type: 'button', class: 'primary', disabled: proposal.needsDeclineConfirmation, onclick: () => onApprove(box?.checked ?? false) },
    t.approve,
  );
  const box = proposal.needsDeclineConfirmation
    ? h('input', { type: 'checkbox', autocomplete: 'off', onchange: () => (approve.disabled = !box.checked) })
    : null;

  return h(
    'section',
    { class: 'card proposal', 'aria-labelledby': 'proposal-title' },
    h('h3', { id: 'proposal-title' }, t.proposal),
    proposal.incomplete ? h('p', { class: 'warning' }, t.incomplete) : null,
    h(
      'ul',
      { class: 'changes' },
      drafts.map(({ rule, replaces }) =>
        h(
          'li',
          { class: rule.action },
          h('span', { class: 'label' }, replaces === null ? t.newRule : t.changedRule),
          h('p', {}, ruleText(rule, t)),
          replaces === null ? null : h('p', { class: 'muted' }, `${t.before} ${textOf(replaces)}`),
        ),
      ),
      removals.map((id) =>
        h('li', { class: 'removal' }, h('span', { class: 'label' }, t.removedRule), h('p', {}, h('del', {}, textOf(id)))),
      ),
    ),
    proposal.unconfirmedNames.length === 0
      ? null
      : h('p', { class: 'warning' }, t.checkNames(proposal.unconfirmedNames.map(t.quote).join(', '))),
    simulationsView(proposal.simulations, t),
    conflictsView(proposal.conflicts, textOf, t),
    box === null ? null : h('label', { class: 'confirm' }, box, h('span', {}, t.confirmDecline)),
    h('div', { class: 'actions' }, approve, h('button', { type: 'button', onclick: onReject }, t.reject)),
  );
}

function simulationsView(simulations, t) {
  return h(
    'div',
    {},
    h('h4', { id: 'tested-title' }, t.tested),
    h('p', { class: 'muted' }, t.testedNote),
    h(
      'table',
      { 'aria-labelledby': 'tested-title' },
      h('thead', {}, h('tr', {}, [t.caller, t.state, t.result].map((title) => h('th', { scope: 'col' }, title)))),
      h(
        'tbody',
        {},
        simulations.map(({ call, caller, decision }) =>
          h(
            'tr',
            {},
            h('td', {}, callerText(call, caller, t)),
            h('td', {}, call.riding ? t.yes : t.no),
            h('td', { class: `result ${decision.action}` }, t.actions[decision.action](decision.delaySeconds)),
          ),
        ),
      ),
    ),
  );
}

function conflictsView(conflicts, textOf, t) {
  if (conflicts.length === 0) return null;
  const items = conflicts.map(({ ruleIds, winnerId, example, caller }) => {
    const call = t.callExample(callerText(example, caller, t), example.riding);
    if (winnerId === null) return h('li', { class: 'warning' }, t.overlapTie(textOf(ruleIds[0]), textOf(ruleIds[1]), call));
    const loserId = ruleIds.find((id) => id !== winnerId);
    return h('li', {}, t.overlapWins(textOf(winnerId), textOf(loserId), call));
  });
  return h('div', {}, h('h4', {}, t.overlaps), h('ul', { class: 'overlaps' }, items));
}

export function rulesView(rules, t, disabled, { onToggle, onDelete }) {
  if (rules.length === 0) return h('p', { class: 'muted' }, t.noRules);
  return h(
    'ul',
    { class: 'rules' },
    rules.map((rule) => {
      const text = ruleText(rule, t);
      const id = `rule-${rule.id}`;
      return h(
        'li',
        { class: `${rule.action}${rule.enabled ? '' : ' off'}` },
        h('p', { id }, text),
        h(
          'div',
          { class: 'actions' },
          h(
            'label',
            {},
            h('input', {
              type: 'checkbox',
              id: `on-${rule.id}`,
              checked: rule.enabled,
              disabled,
              autocomplete: 'off',
              'aria-describedby': id,
              onchange: (event) => onToggle(rule, event.target.checked),
            }),
            ` ${t.ruleOn}`,
          ),
          h('button', { type: 'button', class: 'quiet', disabled, 'aria-describedby': id, onclick: () => onDelete(rule, text) }, t.deleteRule),
        ),
      );
    }),
  );
}

export function phonesView(phones, t, formatDate, onRevoke) {
  if (phones.length === 0) return h('p', { class: 'muted' }, t.noPhones);
  return h(
    'ul',
    { class: 'phones' },
    phones.map((phone) =>
      h(
        'li',
        {},
        h(
          'div',
          {},
          h('p', {}, t.pairedAt(formatDate(phone.pairedAt))),
          h('p', { class: 'muted' }, phone.lastSeenAt === null ? t.neverSeen : t.lastSeen(formatDate(phone.lastSeenAt))),
        ),
        h('button', { type: 'button', class: 'quiet', onclick: () => onRevoke(phone) }, t.revoke),
      ),
    ),
  );
}

export function pairingView({ code, expiresAt }, origin, t, formatTime, onHide) {
  const link = `pillion://pair?server=${encodeURIComponent(origin)}&code=${code}`;
  return h(
    'div',
    { class: 'card pairing' },
    h('p', {}, t.pairingHelp),
    h('p', {}, `${t.address}: `, h('strong', { class: 'address' }, origin)),
    h('p', { class: 'code' }, `${code.slice(0, 4)} ${code.slice(4)}`),
    qrView(link, t.qrLabel),
    h('p', { class: 'muted' }, t.expires(formatTime(expiresAt))),
    h('button', { type: 'button', class: 'quiet', onclick: onHide }, t.hideCode),
  );
}

function qrView(text, label) {
  const modules = encodeQr(text);
  if (modules === null) return null;
  const size = modules.length + 8;
  const path = modules
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : '')))
    .join('');
  // Black on white in dark mode too, because many scanners need it.
  return svg(
    'svg',
    { class: 'qr', viewBox: `0 0 ${size} ${size}`, role: 'img', 'aria-label': label, 'shape-rendering': 'crispEdges' },
    svg('rect', { width: size, height: size, fill: '#fff' }),
    svg('path', { d: path, fill: '#000' }),
  );
}
