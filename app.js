import { parseProjectUrl, buildModel, barOrder, prsFor, ago, checkState } from './model.js';
import { fetchProject, fetchPullRequests } from './api.js';

const CONFIG_KEY = 'pocket-roadmap.config';
const CACHE_KEY = 'pocket-roadmap.cache';
const REFRESH_AFTER_MS = 60_000;

const store = {
  get(key) {
    try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: works for this visit */ }
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch { /* nothing stored */ }
  },
};

const state = {
  config: store.get(CONFIG_KEY),
  cache: store.get(CACHE_KEY), // { project, prs, at }
  loading: false,
  error: null,
  view: 'board',
};

const $main = document.getElementById('main');
const $title = document.getElementById('title');
const $sub = document.getElementById('sub');
const $refresh = document.getElementById('refresh');
const $settings = document.getElementById('settings');

// ---- tiny DOM helper: text is always set as text, never as HTML ----
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [p, val] of Object.entries(v)) el.style.setProperty(p, val);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const colorVar = (c) => `var(--s-${String(c ?? 'GRAY').toLowerCase()})`;

// ---- loading ----
async function refresh() {
  if (!state.config || state.loading) return;
  state.loading = true;
  state.error = null;
  renderHeader();
  try {
    const project = await fetchProject(state.config.token, state.config);
    const model = buildModel(project);
    const prs = await fetchPullRequests(state.config.token, model.repos);
    state.cache = { project, prs, at: new Date().toISOString(), for: configId(state.config) };
    store.set(CACHE_KEY, state.cache);
  } catch (e) {
    state.error = e;
  } finally {
    state.loading = false;
    render();
  }
}

const configId = (c) => `${c.owner}/${c.number}`;

// ---- rendering ----
function render() {
  renderHeader();
  $main.replaceChildren();
  if (!state.config || state.view === 'settings') return renderSettings();
  if (state.error) $main.append(renderError(state.error));
  const cache = state.cache?.for === configId(state.config) ? state.cache : null;
  if (!cache) {
    if (!state.error) $main.append(h('p', { class: 'muted center' }, 'Loading the project…'));
    return;
  }
  renderBoard(buildModel(cache.project), cache.prs);
}

function renderHeader() {
  const cache = state.cache;
  $title.textContent = state.view === 'settings' || !cache ? 'Pocket Roadmap' : buildTitle(cache);
  $sub.textContent = state.loading ? 'Updating…' : cache?.at && state.view !== 'settings' ? `Updated ${ago(cache.at)}` : '';
  $refresh.hidden = !state.config || state.view === 'settings';
  $refresh.classList.toggle('spinning', state.loading);
  $settings.hidden = !state.config;
  $settings.setAttribute('aria-pressed', state.view === 'settings' ? 'true' : 'false');
}

function buildTitle(cache) {
  return cache.project?.title ?? 'Project';
}

function renderError(e) {
  const box = h('div', { class: 'banner', role: 'alert' }, h('p', {}, e.message ?? String(e)));
  if (e.kind === 'token' || e.kind === 'notfound') {
    box.append(h('button', { class: 'btn small', onclick: () => { state.view = 'settings'; render(); } }, 'Change settings'));
  } else {
    box.append(h('button', { class: 'btn small', onclick: refresh }, 'Try again'));
  }
  if (state.cache) box.append(h('p', { class: 'muted small' }, `Showing what was loaded ${ago(state.cache.at)}.`));
  return box;
}

function statusBar(items, statuses, { big = false } = {}) {
  const total = items.length;
  const bar = h('div', { class: big ? 'bar-track big' : 'bar-track', role: 'img' });
  const parts = [];
  for (const s of barOrder(statuses)) {
    const n = items.filter((i) => i.status === s.name).length;
    if (!n) continue;
    parts.push(`${n} ${s.name}`);
    bar.append(h('span', { class: 'bar-seg', style: { 'flex-grow': String(n), background: colorVar(s.color) } }));
  }
  const none = items.filter((i) => !i.status).length;
  if (none) bar.append(h('span', { class: 'bar-seg', style: { 'flex-grow': String(none), background: 'var(--line)' } }));
  if (!total) bar.classList.add('empty');
  bar.setAttribute('aria-label', parts.join(', ') || 'Nothing yet');
  return bar;
}

function chip(status, statuses) {
  const s = statuses.find((x) => x.name === status);
  return h('span', { class: 'chip', style: { '--chip': colorVar(s?.color) } }, status ?? 'No status');
}

function prChip(pr) {
  const st = checkState(pr);
  return h('a', { class: `pr-chip ${st ?? ''}`, href: pr.url, target: '_blank', rel: 'noopener' },
    h('span', { class: 'dot' }), `#${pr.number}`);
}

function itemRow(item, statuses, prs) {
  const s = statuses.find((x) => x.name === item.status);
  const linked = prsFor(item.key, prs);
  return h('li', { class: `item ${item.category}` },
    h('span', { class: 'dot', style: { background: colorVar(s?.color) }, title: item.status ?? '' }),
    h('a', { class: 'item-main', href: item.url ?? '#', target: '_blank', rel: 'noopener' },
      item.key ? h('span', { class: 'key' }, item.key) : null,
      h('span', { class: 'text' }, item.text)),
    linked.length ? h('span', { class: 'prs' }, linked.map(prChip)) : null);
}

// A sub-issue of an item (a feature's follow-ups): a quiet line under it, not counted.
function subRow(sub, statuses) {
  const s = statuses.find((x) => x.name === sub.status);
  return h('li', { class: `item sub ${sub.category}` },
    h('span', { class: 'dot', style: { background: colorVar(s?.color) }, title: sub.status ?? '' }),
    h('a', { class: 'item-main', href: sub.url ?? '#', target: '_blank', rel: 'noopener' },
      h('span', { class: 'key' }, sub.key ?? sub.text),
      h('span', { class: 'text' }, `#${sub.number}${sub.category === 'done' ? ' · closed' : ''}`)));
}

function groupCard(g, model, prs, open) {
  const doneText = g.items.length ? `${g.done}/${g.items.length}` : '';
  const summary = h('summary', {},
    h('div', { class: 'g-top' },
      g.key ? h('span', { class: 'g-key' }, g.key) : null,
      h('span', { class: 'g-title' }, g.title),
      g.head ? chip(g.head.status, model.statuses) : null),
    g.items.length ? h('div', { class: 'g-bottom' },
      statusBar(g.items, model.statuses),
      h('span', { class: 'g-count' }, doneText)) : null);
  const openItems = g.items.filter((i) => i.category !== 'done');
  const doneItems = g.items.filter((i) => i.category === 'done');
  const rows = (list) => h('ul', { class: 'items' }, list.flatMap((i) =>
    [itemRow(i, model.statuses, prs.open), ...(i.subs ?? []).map((s) => subRow(s, model.statuses))]));
  let body;
  if (!g.items.length) body = h('p', { class: 'muted small pad' }, 'No items yet.');
  else if (openItems.length && doneItems.length) {
    body = h('div', {}, rows(openItems),
      h('details', { class: 'done-fold' },
        h('summary', {}, `${doneItems.length} done`),
        rows(doneItems)));
  } else body = rows(g.items);
  const foot = g.head?.url
    ? h('a', { class: 'g-link', href: g.head.url, target: '_blank', rel: 'noopener' }, `Open #${g.head.number} on GitHub`)
    : null;
  return h('details', { class: `group ${g.category}${g.items.length ? '' : ' empty'}`, open: open || null }, summary, body, foot);
}

function renderBoard(model, prs) {
  const leaves = model.leaves;
  const done = leaves.filter((i) => i.category === 'done').length;
  const present = barOrder(model.statuses).filter((s) => leaves.some((i) => i.status === s.name));

  $main.append(h('section', { class: 'card summary' },
    h('div', { class: 'sum-top' },
      h('span', { class: 'sum-num' }, String(done)),
      h('span', { class: 'sum-of' }, `of ${leaves.length} done`),
      h('span', { class: 'sum-pct' }, leaves.length ? `${Math.round((done / leaves.length) * 100)} %` : '')),
    statusBar(leaves, model.statuses, { big: true }),
    h('ul', { class: 'legend' }, present.map((s) => h('li', {},
      h('span', { class: 'dot', style: { background: colorVar(s.color) } }),
      `${s.name} `, h('b', {}, String(model.counts[s.name] ?? 0))))),
    milestoneBar(model)));

  const current = model.groups.filter((g) => g.current);
  if (current.length) {
    $main.append(h('h2', {}, 'Now'));
    for (const g of current) $main.append(groupCard(g, model, prs, true));
  }

  if (prs?.open?.length) {
    $main.append(h('h2', {}, 'In flight', h('span', { class: 'count' }, String(prs.open.length))));
    $main.append(h('ul', { class: 'card list' }, prs.open.map((p) => prRow(p, p.updatedAt))));
  }

  $main.append(h('h2', {}, 'Everything'));
  for (const g of model.groups) if (!g.current) $main.append(groupCard(g, model, prs, false));

  if (prs?.merged?.length) {
    $main.append(h('h2', {}, 'Recently merged'));
    $main.append(h('ul', { class: 'card list' }, prs.merged.map((p) => prRow(p, p.mergedAt, true))));
  }
  if (prs?.failed) $main.append(h('p', { class: 'muted small center' }, 'Some pull requests could not be read with this token.'));

  if (model.url) $main.append(h('p', { class: 'center foot' }, h('a', { href: model.url, target: '_blank', rel: 'noopener' }, 'Open the project on GitHub')));
}

// The milestones themselves, by their own status: how far to reaching them all.
function milestoneBar(model) {
  const heads = model.groups.map((g) => g.head).filter(Boolean);
  if (heads.length < 2) return null;
  const reached = heads.filter((i) => i.category === 'done').length;
  return h('div', { class: 'ms' },
    h('div', { class: 'ms-top' },
      h('span', {}, h('b', {}, String(reached)), ` of ${heads.length} milestones reached`),
      h('span', { class: 'ms-pct' }, `${Math.round((reached / heads.length) * 100)} %`)),
    milestoneTrack(heads, model.statuses));
}

function milestoneTrack(heads, statuses) {
  // One cell per milestone, in order, coloured by its status: the roadmap in a line.
  const track = h('div', { class: 'ms-track', role: 'img' });
  for (const i of heads) {
    const s = statuses.find((x) => x.name === i.status);
    track.append(h('span', { class: `ms-cell ${i.category}`, title: `${i.key ?? i.text}: ${i.status ?? 'no status'}`,
      style: { background: i.category === 'idle' ? 'var(--line)' : colorVar(s?.color) } }));
  }
  track.setAttribute('aria-label', heads.map((i) => `${i.key ?? i.text} ${i.status ?? ''}`).join(', '));
  return track;
}

function prRow(p, when, merged = false) {
  const st = merged ? 'merged' : checkState(p);
  const label = { pass: 'Checks passed', fail: 'Checks failed', running: 'Checks running', merged: 'Merged' }[st] ?? 'No checks';
  return h('li', {},
    h('a', { class: 'pr', href: p.url, target: '_blank', rel: 'noopener' },
      h('span', { class: `dot ${st ?? ''}`, title: label, 'aria-label': label }),
      h('span', { class: 'pr-main' },
        h('span', { class: 'pr-title' }, p.title),
        h('span', { class: 'pr-meta' },
          `#${p.number}`,
          p.isDraft ? ' · draft' : '',
          ` · ${ago(when)}`,
          !merged && st ? ` · ${label.toLowerCase()}` : ''))));
}

function renderSettings() {
  const c = state.config;
  const url = c ? `https://github.com/${c.kind === 'user' ? 'users' : 'orgs'}/${c.owner}/projects/${c.number}` : '';
  const $url = h('input', { id: 'url', type: 'url', inputmode: 'url', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'https://github.com/orgs/acme/projects/1', value: url, required: true });
  const $token = h('input', { id: 'token', type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: c ? 'Saved; leave empty to keep it' : 'github_pat_…', required: !c });
  const $msg = h('p', { class: 'form-msg', role: 'alert' });

  const form = h('form', { class: 'card form', onsubmit: (ev) => {
    ev.preventDefault();
    const p = parseProjectUrl($url.value);
    if (!p) { $msg.textContent = 'That is not a project address. Copy it from the project page on GitHub.'; return; }
    const token = $token.value.trim() || c?.token;
    if (!token) { $msg.textContent = 'A token is needed.'; return; }
    state.config = { ...p, token };
    store.set(CONFIG_KEY, state.config);
    state.view = 'board';
    state.error = null;
    render();
    refresh();
  } },
  h('label', { for: 'url' }, 'Project address'),
  $url,
  h('p', { class: 'hint' }, 'The address of a GitHub project, as in your browser.'),
  h('label', { for: 'token' }, 'GitHub token'),
  $token,
  h('details', { class: 'hint' },
    h('summary', {}, 'Which token?'),
    h('ol', {},
      h('li', {}, 'On GitHub: Settings → Developer settings → Fine-grained tokens → Generate new token.'),
      h('li', {}, 'Resource owner: the organization or user that owns the project.'),
      h('li', {}, 'Organization permissions: Projects, read-only.'),
      h('li', {}, 'Repositories: those the project tracks, with Issues, Pull requests and Metadata read-only (Commit statuses read-only shows the checks).'),
      h('li', {}, 'A user\'s own project needs a classic token with read:project instead.'))),
  $msg,
  h('button', { class: 'btn', type: 'submit' }, c ? 'Save' : 'Show the project'));

  $main.append(
    c ? null : h('section', { class: 'intro' },
      h('h2', {}, 'A GitHub project, at a glance'),
      h('p', {}, 'Progress by milestone, what is moving now, and the pull requests in flight. Read live from GitHub with your own token.')),
    form,
    h('p', { class: 'muted small center' }, 'The address and the token stay on this device. Nothing is sent anywhere but to GitHub.'),
    c ? h('div', { class: 'center' },
      h('button', { class: 'btn ghost', type: 'button', onclick: () => { state.view = 'board'; render(); } }, 'Back'),
      h('button', { class: 'btn danger', type: 'button', onclick: forget }, 'Forget the token and the project')) : null,
  );
}

function forget() {
  store.remove(CONFIG_KEY);
  store.remove(CACHE_KEY);
  state.config = null;
  state.cache = null;
  state.error = null;
  state.view = 'board';
  render();
}

$refresh.addEventListener('click', refresh);
$settings.addEventListener('click', () => {
  state.view = state.view === 'settings' ? 'board' : 'settings';
  render();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !state.config) return;
  const at = state.cache?.at ? Date.parse(state.cache.at) : 0;
  if (Date.now() - at > REFRESH_AFTER_MS) refresh();
  else renderHeader();
});
setInterval(() => { if (document.visibilityState === 'visible') renderHeader(); }, 30_000);

render();
if (state.config) refresh();
