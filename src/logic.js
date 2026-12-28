// Pure rules: which games are in the draw and which one comes out.

export const MULTI = [1, 20, 27, 36, 37, 38, 39, 47, 48, 49, 9];
export const PLAY = {
  single: [2],
  multi: MULTI,
  online: [20, 27, 36, 38],
  coop: [9, 38, 39, 48],
  local: [24, 37, 39],
};
const CONTROLLER = [18, 28];
const DAY = 86400;

export const ANY = {
  minH: null, maxH: null, idle: 0, play: [], tags: [], noTags: [],
  review: 0, owner: 'all', installed: false, controller: false, deck: false, weight: 'equal',
};

// Names live in i18n.js under `mode_<id>`.
export const BUILTIN = {
  all: {},
  unplayed: { maxH: 0 },
  started: { minH: 0.1, maxH: 10 },
  rotation: { minH: 20, play: ['multi'] },
  forgotten: { minH: 2, idle: 365 },
  gems: { maxH: 0, review: 90 },
};

const some = (wanted, have) => wanted.some((x) => have.includes(x));

export function matches(game, filter, { installed, now }) {
  const f = { ...ANY, ...filter };
  if (f.minH != null && game.mins < f.minH * 60) return false;
  if (f.maxH != null && game.mins > f.maxH * 60) return false;
  if (f.idle && now - game.last < f.idle * DAY) return false;
  if (f.play.length && !f.play.some((p) => some(PLAY[p], game.cats))) return false;
  if (f.tags.length && !some(f.tags, game.tags)) return false;
  if (some(f.noTags, game.tags)) return false;
  if (f.review && (game.review ?? 0) < f.review) return false;
  if (f.owner !== 'all' && (f.owner === 'family') !== Boolean(game.lender)) return false;
  if (f.installed && !installed.has(game.id)) return false;
  if (f.controller && !some(CONTROLLER, game.cats)) return false;
  if (f.deck && game.deck < 2) return false;
  return true;
}

const WEIGHT = {
  equal: () => 1,
  less: (g) => 1 / (1 + g.mins / 60),
  rating: (g) => ((g.review ?? 50) / 100) ** 6,
};

/** Draws one game. `recent` ids are left out unless nothing else remains. */
export function draw(pool, weight, recent = [], random = Math.random) {
  const fresh = pool.filter((g) => !recent.includes(g.id));
  const from = fresh.length ? fresh : pool;
  const weights = from.map(WEIGHT[weight]);
  let left = random() * weights.reduce((a, b) => a + b, 0);
  return from.find((_, i) => (left -= weights[i]) < 0) ?? from.at(-1);
}

export function sample(list, n, random = Math.random) {
  const copy = [...list];
  for (let i = 0; i < Math.min(n, copy.length); i++) {
    const j = i + Math.floor(random() * (copy.length - i));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, n);
}
