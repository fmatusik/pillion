import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dictionaries, languageOf } from '../src/public/i18n.js';
import { encodeQr } from '../src/public/qr.js';
import { callerText, ruleText } from '../src/public/rule-text.js';

const LINK = 'pillion://pair?server=https%3A%2F%2Fpillion-abc.sprites.app&code=K7M2QX9P';

const fingerprint = (modules) =>
  createHash('sha256').update(modules.map((row) => row.map(Number).join('')).join('\n')).digest('hex').slice(0, 16);

// The expected values were made with the npm package "qrcode" 1.5.4 for the same text, version, level and mask.
const REFERENCE = [
  [LINK, 0, 'fe00201ce7f6950c'],
  [LINK, 5, 'ca53b37b716c099e'],
  ['a', 1, '50b2ea55f7ddab9e'],
  ['x'.repeat(150), 2, '9782fa7f0642d3e6'],
  ['ż'.repeat(106), 7, '06ad174cda0b116b'],
];
for (const [text, mask, expected] of REFERENCE) {
  test(`QR code equals the reference: ${text.length} characters, mask ${mask}`, () => {
    assert.equal(fingerprint(encodeQr(text, mask)), expected);
  });
}

test('QR code: size grows with the text, and too long is null', () => {
  assert.equal(encodeQr('a').length, 21);
  assert.equal(encodeQr(LINK).length, 37);
  assert.equal(encodeQr('x'.repeat(213)).length, 57);
  assert.equal(encodeQr('x'.repeat(214)), null);
});

function shape(value) {
  if (typeof value === 'function') return `function/${value.length}`;
  if (Array.isArray(value)) return `list/${value.length}`;
  if (typeof value !== 'object') return typeof value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shape(item)]));
}

test('both languages have the same texts', () => {
  assert.deepEqual(shape(dictionaries.pl), shape(dictionaries.en));
});

test('language', () => {
  assert.equal(languageOf('pl-PL'), 'pl');
  assert.equal(languageOf('de'), 'en');
  assert.equal(languageOf(undefined), 'en');
});

const rule = (overrides) => ({ when: { caller: { match: 'any' } }, action: 'answer', delaySeconds: 3, ...overrides });

test('rules in plain words', () => {
  const { pl, en } = dictionaries;
  const wife = rule({ when: { riding: true, caller: { match: 'exact', names: ['Ania', 'Mama'] } } });
  assert.equal(ruleText(wife, pl), 'Gdy jedziesz i dzwoni „Ania” lub „Mama”: odbierz po 3 s.');
  assert.equal(ruleText(wife, en), 'When you ride and “Ania” or “Mama” calls: answer after 3 s.');
  const unknown = rule({ when: { riding: false, caller: { match: 'unknown' } }, action: 'decline', delaySeconds: 0 });
  assert.equal(ruleText(unknown, pl), 'Gdy nie jedziesz i dzwoni nieznany numer: odrzuć od razu.');
  assert.equal(ruleText(rule({ action: 'show', delaySeconds: 0 }), pl), 'Zawsze, gdy dzwoni ktokolwiek: tylko pokaż.');
  assert.equal(callerText({ callerName: ' ' }, 'unknown', pl), 'nieznany numer');
  assert.equal(callerText({ callerName: '+48 600' }, 'contact', pl), '+48 600');
});

test('the page never parses text as HTML and has no inline code', () => {
  const read = (name) => readFileSync(new URL(`../src/public/${name}`, import.meta.url), 'utf8');
  for (const name of ['app.js', 'conversation.js', 'demo.js', 'view.js', 'dom.js', 'login.js']) {
    assert.doesNotMatch(read(name), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/, name);
  }
  for (const name of ['index.html', 'login.html']) {
    assert.doesNotMatch(read(name), /<script(?![^>]*src=)|\son\w+=|style=|https?:/, name);
  }
  // The demo links to the code and loads nothing from elsewhere.
  assert.doesNotMatch(read('demo.html'), /<script(?![^>]*src=)|\son\w+=|style=|(?<!<a href=")https?:/);
});
