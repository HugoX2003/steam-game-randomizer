import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BUILTIN, draw, matches, sample } from './logic.js';
import { STRINGS } from './i18n.js';

const now = 1_800_000_000;
const ctx = { installed: new Set([2]), now };
const game = (id, hours, extra = {}) => ({
  id, mins: hours * 60, last: hours ? now - 86400 : 0, tags: [], cats: [2], review: 80, deck: 0, ...extra,
});
const games = [
  game(1, 0),
  game(2, 5, { tags: [19] }),
  game(3, 200, { cats: [1, 28] }),
  game(4, 50, { last: now - 400 * 86400 }),
  game(5, 0, { review: 95 }),
  game(6, 0, { review: null }),
];
const ids = (filter) => games.filter((g) => matches(g, filter, ctx)).map((g) => g.id);

test('built-in modes', () => {
  assert.deepEqual(ids(BUILTIN.all), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(ids(BUILTIN.unplayed), [1, 5, 6]);
  assert.deepEqual(ids(BUILTIN.started), [2]);
  assert.deepEqual(ids(BUILTIN.rotation), [3]);
  assert.deepEqual(ids(BUILTIN.forgotten), [4]);
  assert.deepEqual(ids(BUILTIN.gems), [5]);
});

test('other filters', () => {
  assert.deepEqual(ids({ installed: true }), [2]);
  assert.deepEqual(ids({ controller: true }), [3]);
  assert.deepEqual(ids({ tags: [19, 21] }), [2]);
  assert.deepEqual(ids({ noTags: [19] }), [1, 3, 4, 5, 6]);
  assert.deepEqual(ids({ deck: true }), []);
  const lent = [game(1, 0), game(2, 0, { lender: 'Ana' })];
  const from = (owner) => lent.filter((g) => matches(g, { owner }, ctx)).map((g) => g.id);
  assert.deepEqual([from('all'), from('mine'), from('family')], [[1, 2], [1], [2]]);
});

test('draw reaches every game evenly and respects recent ones', () => {
  const count = {};
  for (let i = 0; i < 6000; i++) { const g = draw(games, 'equal', [], () => (i + 0.5) / 6000); count[g.id] = (count[g.id] ?? 0) + 1; }
  assert.deepEqual(Object.values(count), Array(6).fill(1000));
  assert.equal(draw(games, 'equal', [1, 2, 3, 4, 5]).id, 6);
  assert.equal(draw([games[0]], 'equal', [1]).id, 1);
});

test('weights favour what they say', () => {
  assert.equal(draw([games[2], games[0]], 'less', [], () => 0.1).id, 1);
  assert.equal(draw([game(8, 0, { review: 40 }), games[4]], 'rating', [], () => 0.1).id, 5);
});

test('sample has no repeats and keeps the source', () => {
  const s = sample(games, 4);
  assert.equal(new Set(s).size, 4);
  assert.equal(games[0].id, 1);
});

test('both languages have the same texts, and the page uses only existing ones', () => {
  assert.deepEqual(Object.keys(STRINGS.en).sort(), Object.keys(STRINGS.es).sort());
  const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
  for (const [, key] of html.matchAll(/data-t="(\w+)"/g)) assert.ok(STRINGS.en[key], key);
});
