import { ANY, BUILTIN, PLAY, draw, matches } from './logic.js';
import { STRINGS, setLang, t } from './i18n.js';
import { Wheel } from './wheel.js';

const { invoke } = window.__TAURI__.core;
const $ = (id) => document.getElementById(id);

/** el('button', { onclick }, 'text', child): text is always inserted as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// ---------- state ----------

const DEFAULTS = {
  lang: navigator.language.startsWith('es') ? 'es' : 'en',
  sound: true,
  norepeat: 10,
  mode: 'all',
  edited: {}, // built-in id -> filter changed by the user
  custom: [], // { id, name, filter }
  excluded: [],
  history: [], // { id, at }, newest first
};
let saved;
try { saved = JSON.parse(localStorage.state); } catch { saved = {}; }
const state = { ...DEFAULTS, ...saved };
const save = () => { localStorage.state = JSON.stringify(state); };

let newVersion = null;
let library = null;
let installed = new Set();
let pool = [];
let current = null; // game under the pointer
let spinning = false;
const wheel = new Wheel($('wheel'));

const customMode = () => state.custom.find((m) => m.id === state.mode);
const filter = () => ({ ...ANY, ...(customMode()?.filter ?? state.edited[state.mode] ?? BUILTIN[state.mode]) });
const gameById = (id) => library.games.find((g) => g.id === id);
const errorText = (code) => t(STRINGS.en[`err_${code}`] ? `err_${code}` : 'err_unknown');

function setFilter(change) {
  const next = { ...filter(), ...change };
  if (customMode()) customMode().filter = next;
  else state.edited[state.mode] = next;
  save();
  renderModes();
  renderPool();
}

// ---------- modes and filters ----------

function renderModes() {
  const modes = [
    ...Object.keys(BUILTIN).map((id) => ({ id, name: t(`mode_${id}`) })),
    ...state.custom,
  ];
  // Buttons are kept while the list is the same so that keyboard focus is not lost.
  const key = JSON.stringify([state.lang, modes.map((m) => [m.id, m.name])]);
  if ($('modes').dataset.key !== key) {
    $('modes').dataset.key = key;
    $('modes').replaceChildren(...modes.map(({ id, name }) => {
      const button = el('button', { type: 'button', onclick: () => selectMode(id) }, el('span', {}, name), el('span', { className: 'count' }));
      button.dataset.mode = id;
      return button;
    }));
  }
  for (const button of $('modes').children) {
    const id = button.dataset.mode;
    const f = state.custom.find((m) => m.id === id)?.filter ?? state.edited[id] ?? BUILTIN[id];
    button.ariaPressed = id === state.mode;
    button.lastChild.textContent = poolFor(f).length;
  }
  const custom = Boolean(customMode());
  $('mode-reset').textContent = t(custom ? 'mode_delete' : 'mode_reset');
  $('mode-reset').hidden = !custom && !state.edited[state.mode];
}

function selectMode(id) {
  if (spinning) return;
  state.mode = id;
  save();
  renderModes();
  renderFilters();
  renderPool();
}

function select(id, label, options, value, onchange) {
  const node = el('select', { id }, ...options.map(([v, text]) => el('option', { value: v }, text)));
  node.value = value;
  node.onchange = () => onchange(node.value);
  return el('div', { className: 'field' }, el('label', { htmlFor: id }, label), node);
}

function check(label, checked, onchange) {
  const input = el('input', { type: 'checkbox', checked });
  input.onchange = () => onchange(input.checked);
  return el('label', { className: 'check' }, input, el('span', {}, label));
}

function group(label, ...children) {
  return el('fieldset', {}, el('legend', {}, label), ...children);
}

function hours(id, label, value, key, placeholder) {
  const input = el('input', { id, type: 'number', min: 0, step: 'any', value: value ?? '', placeholder });
  input.oninput = () => {
    if (input.validity.valid) setFilter({ [key]: input.value === '' ? null : Number(input.value) });
  };
  return el('div', { className: 'field' }, el('label', { htmlFor: id }, label), input);
}

function tagPicker(id, label, key, f) {
  const counts = new Map();
  for (const g of library.games) for (const tag of g.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  const name = (tag) => library.tags[tag] ?? `#${tag}`;
  const options = [...counts].filter(([tag]) => library.tags[tag] && !f[key].includes(tag))
    .sort((a, b) => name(a[0]).localeCompare(name(b[0])));
  const change = (tags) => {
    setFilter({ [key]: tags });
    renderFilters();
    $(id).focus();
  };
  const field = select(id, label, [['', t('tag_add')], ...options.map(([tag, n]) => [tag, `${name(tag)} (${n})`])], '',
    (v) => change([...f[key], Number(v)]));
  const chips = f[key].map((tag) => {
    const chip = el('button', { type: 'button', className: 'chip', onclick: () => change(f[key].filter((x) => x !== tag)) }, `${name(tag)} ×`);
    chip.ariaLabel = t('tag_remove', name(tag));
    return chip;
  });
  if (chips.length) field.append(el('div', { className: 'chips' }, ...chips));
  return field;
}

function renderFilters() {
  const f = filter();
  $('filters').replaceChildren(
    group(t('hours'), el('div', { className: 'pair' },
      hours('min-h', t('hours_from'), f.minH, 'minH', '0'),
      hours('max-h', t('hours_to'), f.maxH, 'maxH', t('no_limit')))),
    select('idle', t('idle'), [0, 30, 180, 365, 1095].map((d) => [d, t(`idle_${d}`)]), f.idle, (v) => setFilter({ idle: Number(v) })),
    group(t('play'), ...Object.keys(PLAY).map((p) => check(t(`play_${p}`), f.play.includes(p), (on) => {
      const play = filter().play.filter((x) => x !== p);
      setFilter({ play: on ? [...play, p] : play });
    }))),
    // Hidden until it matters, but never while it is filtering.
    ...(library.family.length || f.owner !== 'all'
      ? [select('owner', t('owner'), ['all', 'mine', 'family'].map((o) => [o, t(`owner_${o}`)]), f.owner, (v) => setFilter({ owner: v }))] : []),
    tagPicker('tags', t('tags'), 'tags', f),
    tagPicker('no-tags', t('no_tags'), 'noTags', f),
    select('review', t('review'), [0, 70, 80, 90, 95].map((n) => [n, n ? t('review_min', n) : t('review_0')]), f.review, (v) => setFilter({ review: Number(v) })),
    group(t('more'), ...['installed', 'controller', 'deck'].map((k) => check(t(k), f[k], (on) => setFilter({ [k]: on })))),
    select('weight', t('weight'), ['equal', 'less', 'rating'].map((w) => [w, t(`weight_${w}`)]), f.weight, (v) => setFilter({ weight: v })),
  );
}

// ---------- table ----------

function poolFor(f) {
  const ctx = { installed, now: Date.now() / 1000 };
  const excluded = new Set(state.excluded);
  return library.games.filter((g) => !excluded.has(g.id) && matches(g, f, ctx));
}

function renderPool() {
  pool = poolFor(filter());
  current = null;
  wheel.deal(pool);
  renderResult();
}

const date = (seconds) => new Date(seconds * 1000).toLocaleDateString(t('locale'), { day: 'numeric', month: 'long', year: 'numeric' });

function renderResult() {
  const spin = $('spin');
  spin.textContent = spinning ? t('stop')
    : pool.length > 1 ? t('spin', pool.length) : t(pool.length ? 'spin_one' : 'spin_none');
  spin.disabled = !pool.length;
  $('app').classList.toggle('spinning', spinning);
  document.querySelector('aside').inert = spinning;
  document.querySelector('nav').inert = spinning;

  if (spinning) {
    $('game').replaceChildren();
    $('game-actions').replaceChildren();
    return;
  }
  if (!current) {
    $('game').replaceChildren(el('h1', {}, t('ready')), el('p', {}, t(pool.length ? 'ready_hint' : 'empty')));
    $('game-actions').replaceChildren();
    return;
  }
  const g = current;
  const facts = [g.mins ? t('played', (g.mins / 60).toLocaleString(t('locale'), { maximumFractionDigits: 1 })) : t('never')];
  if (g.mins && g.last > 86400) facts.push(t('last', date(g.last)));
  if (g.review != null) facts.push(t('positive', g.review));
  if (g.lender) facts.push(t('lent', g.lender));
  $('game').replaceChildren(
    el('h1', {}, g.name),
    el('ul', { className: 'facts' }, ...facts.map((f) => el('li', {}, f))),
    el('p', { className: 'desc' }, g.desc),
  );
  const here = installed.has(g.id);
  $('game-actions').replaceChildren(
    el('button', { type: 'button', onclick: () => openSteam(here ? 'play' : 'install', g.id) }, t(here ? 'play_now' : 'install')),
    el('button', { type: 'button', onclick: () => openSteam('store', g.id) }, t('store')),
    el('button', { type: 'button', onclick: () => invoke('open_times', { appid: g.id, name: g.name }).catch((e) => toast(errorText(e))) }, t('times')),
    el('button', { type: 'button', onclick: () => exclude(g) }, t('exclude')),
  );
}

async function spin() {
  if (spinning) return wheel.stop();
  // Installed games change while the app is open, and "Play" depends on them.
  installed = new Set(await invoke('installed'));
  pool = poolFor(filter());
  if (spinning || !pool.length) return renderResult();
  const recent = state.history.slice(0, state.norepeat).map((h) => h.id);
  const winner = draw(pool, filter().weight, recent);
  spinning = true;
  toast(); // its undo button would redeal the wheel mid-spin
  renderResult();
  await wheel.spin(pool, winner, state.sound);
  spinning = false;
  current = winner;
  state.history = [{ id: winner.id, at: Date.now() / 1000 }, ...state.history].slice(0, 50);
  save();
  renderResult();
}

function exclude(game) {
  state.excluded.push(game.id);
  save();
  renderModes();
  renderPool();
  toast(t('excluded', game.name), el('button', {
    type: 'button',
    onclick: () => {
      state.excluded = state.excluded.filter((id) => id !== game.id);
      save();
      renderModes();
      renderPool();
      showGame(game);
      toast();
    },
  }, t('undo')));
  $('spin').focus();
}

function showGame(game) {
  current = game;
  wheel.show(game);
  renderResult();
}

let toastTimer;
function toast(...content) {
  clearTimeout(toastTimer);
  $('toast').replaceChildren(...content);
  if (content.length) toastTimer = setTimeout(toast, 8000);
}

const openSteam = (target, appid) => invoke('open', { target, appid }).catch((e) => toast(errorText(e)));

// ---------- dialogs ----------

function renderLibrary() {
  const query = $('search').value.trim().toLowerCase();
  const excluded = new Set(state.excluded);
  const rows = library.games
    .filter((g) => g.name.toLowerCase().includes(query))
    .sort((a, b) => excluded.has(b.id) - excluded.has(a.id) || a.name.localeCompare(b.name))
    .map((g) => check(g.name, !excluded.has(g.id), (on) => {
      state.excluded = state.excluded.filter((id) => id !== g.id);
      if (!on) state.excluded.push(g.id);
      save();
      renderModes();
      renderPool();
    }));
  $('library-list').replaceChildren(...(rows.length ? rows : [el('p', { className: 'hint' }, t('no_results'))]));
}

function renderHistory() {
  const rows = state.history.map((h) => [h, gameById(h.id)]).filter(([, g]) => g).map(([h, g]) =>
    el('button', { type: 'button', onclick: () => { $('history').close(); showGame(g); } }, el('span', {}, g.name), el('span', { className: 'count' }, date(h.at))));
  $('history-list').replaceChildren(...(rows.length ? rows : [el('p', { className: 'hint' }, t('history_empty'))]));
}

function renderSettings() {
  $('lang').value = state.lang;
  $('sound').checked = state.sound;
  $('norepeat').value = state.norepeat;
  $('synced').textContent = t('synced', library.games.length, new Date(library.synced * 1000).toLocaleString(t('locale'), { dateStyle: 'long', timeStyle: 'short' }));
  $('settings-error').textContent = '';
  renderFamily();
  $('disconnect').textContent = t('disconnect');
  delete $('disconnect').dataset.sure;
}

function renderFamily() {
  $('members').replaceChildren(...library.family.map((m) => {
    const lent = library.games.filter((g) => g.lender === m.name).length;
    const remove = el('button', { type: 'button', className: 'link', onclick: () => changeFamily('remove_member', { id: m.id }) }, t('member_remove', m.name));
    return el('div', { className: 'member' },
      el('div', {}, m.name, el('p', { className: 'hint' }, m.hidden ? t('member_hidden') : t('member_count', lent))), remove);
  }));
}

const changeFamily = (command, args) => inTurn(async () => {
  const form = $('family-form');
  form.inert = true;
  $('member-add').textContent = t('member_adding');
  $('family-error').textContent = '';
  try {
    await useLibrary(await invoke(command, { ...args, lang: t('steam') }));
    $('member').value = '';
  } catch (e) {
    $('family-error').textContent = errorText(e);
  }
  form.inert = false;
  $('member-add').textContent = t('member_add');
});

const RENDER = {
  library: () => { $('search').value = ''; renderLibrary(); },
  history: renderHistory,
  settings: renderSettings,
};
for (const button of document.querySelectorAll('[data-open]')) {
  button.onclick = () => { RENDER[button.dataset.open](); $(button.dataset.open).showModal(); };
}
for (const button of document.querySelectorAll('[data-close]')) button.onclick = () => button.closest('dialog').close();
for (const dialog of document.querySelectorAll('dialog')) dialog.onclick = (e) => { if (e.target === dialog) dialog.close(); };

$('search').oninput = renderLibrary;
$('sound').onchange = () => { state.sound = $('sound').checked; save(); };
$('norepeat').onchange = () => {
  state.norepeat = Math.min(50, Math.max(0, Math.round(Number($('norepeat').value))));
  $('norepeat').value = state.norepeat;
  save();
};
$('lang').onchange = () => {
  state.lang = $('lang').value;
  save();
  applyLang();
  renderAll();
  renderSettings();
  sync();
};
$('sync').onclick = () => sync();
$('disconnect').onclick = async () => {
  const button = $('disconnect');
  if (!button.dataset.sure) {
    button.dataset.sure = 'yes';
    button.textContent = t('disconnect_sure');
    return;
  }
  try {
    await invoke('disconnect');
    location.reload();
  } catch (e) {
    $('settings-error').textContent = errorText(e);
  }
};

$('family-form').onsubmit = (e) => {
  e.preventDefault();
  changeFamily('add_member', { profile: $('member').value });
};

$('mode-new').onclick = () => { $('mode-name').value = ''; $('new-mode').showModal(); };
$('new-mode-form').onsubmit = (e) => {
  const name = $('mode-name').value.trim();
  if (!name) return e.preventDefault();
  const id = crypto.randomUUID();
  state.custom.push({ id, name, filter: filter() });
  selectMode(id);
};
$('mode-reset').onclick = () => {
  if (customMode()) {
    state.custom = state.custom.filter((m) => m.id !== state.mode);
    state.mode = 'all';
  } else delete state.edited[state.mode];
  selectMode(state.mode);
};
$('filters').onsubmit = (e) => e.preventDefault();
$('spin').onclick = spin;

// ---------- library ----------

/** Everything that rewrites the saved library runs one at a time, or one change could undo another. */
let queue = Promise.resolve();
const inTurn = (task) => (queue = queue.then(task));

async function useLibrary(fresh) {
  while (spinning) await new Promise((r) => setTimeout(r, 200));
  library = fresh;
  renderAll(true);
  if ($('settings').open) renderSettings();
}

function sync(quiet = false) {
  return inTurn(async () => {
    $('sync').disabled = true;
    $('sync').textContent = t('syncing');
    try {
      await useLibrary(await invoke('refresh', { lang: t('steam') }));
      if (!quiet) toast(t('sync_done'));
    } catch (e) {
      if ($('settings').open) $('settings-error').textContent = errorText(e);
      else toast(errorText(e));
    }
    $('sync').disabled = false;
    $('sync').textContent = t('sync');
  });
}

function applyLang() {
  setLang(state.lang);
  document.documentElement.lang = state.lang;
  for (const node of document.querySelectorAll('[data-t]')) node.textContent = t(node.dataset.t);
  $('update').hidden = !newVersion;
  $('update').textContent = newVersion && t(newVersion.ready ? 'update_install' : 'update', newVersion.version);
}

function renderAll(keepGame = false) {
  const shown = keepGame && current ? gameById(current.id) : null;
  renderModes();
  renderFilters();
  renderPool();
  if (shown) showGame(shown);
}

async function start() {
  installed = new Set(await invoke('installed'));
  const others = (await invoke('accounts')).filter((a) => a.id !== library.steam_id);
  $('local-accounts').replaceChildren(...others.map((a) => el('option', { value: a.id }, a.name)));
  if (state.mode !== 'all' && !BUILTIN[state.mode] && !customMode()) state.mode = 'all';
  $('setup').hidden = true;
  $('app').hidden = false;
  renderAll();
  $('spin').focus();
}

async function setup() {
  $('setup').hidden = false;
  const accounts = await invoke('accounts');
  $('account').replaceChildren(
    ...accounts.map((a) => el('option', { value: a.id }, a.name)),
    el('option', { value: '' }, t('account_other')),
  );
  const toggle = () => { $('profile-field').hidden = $('account').value !== ''; };
  $('account').onchange = toggle;
  $('account-field').hidden = !accounts.length;
  toggle();
  $('key').focus();
  $('get-key').onclick = () => invoke('open', { target: 'key', appid: 0 }).catch((e) => { $('setup-error').textContent = errorText(e); });
  $('setup-form').onsubmit = async (e) => {
    e.preventDefault();
    const button = $('connect');
    button.disabled = true;
    button.textContent = t('connecting');
    $('setup-error').textContent = '';
    try {
      library = await invoke('connect', { key: $('key').value, profile: $('account').value || $('profile').value, lang: t('steam') });
      $('key').value = '';
      await start();
    } catch (error) {
      $('setup-error').textContent = errorText(error);
    }
    button.disabled = false;
    button.textContent = t('connect');
  };
}

$('update').onclick = async () => {
  if (!newVersion.ready) return openSteam('update', 0);
  $('update').disabled = true;
  $('update').textContent = t('update_installing');
  try {
    await invoke('install_update');
  } catch (e) {
    newVersion.ready = false; // leaves the button as a link to the download page
    $('update').disabled = false;
    applyLang();
    toast(errorText(e));
  }
};
invoke('new_version').then((version) => { newVersion = version; applyLang(); });

applyLang();
library = await invoke('load');
if (library) {
  await start();
  if (Date.now() / 1000 - library.synced > 3600 || library.lang !== t('steam')) sync(true);
} else {
  await setup();
}
