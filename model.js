// Pure functions: parse settings, turn GitHub's answer into what the page shows.
// No DOM, no network: tested with `node --test`.

/** Reads a project's address: https://github.com/orgs/<owner>/projects/<n> or …/users/… */
export function parseProjectUrl(text) {
  const m = String(text ?? '').trim().match(/github\.com\/(orgs|users)\/([A-Za-z0-9-]+)\/projects\/(\d+)/);
  if (!m) return null;
  return { kind: m[1] === 'orgs' ? 'organization' : 'user', owner: m[2], number: Number(m[3]) };
}

/** "M2 — A team plans…" → { key: "M2", text: "A team plans…" }; "work.issues: create…" likewise. */
export function splitTitle(title) {
  const t = String(title ?? '');
  for (const sep of [' — ', ' – ', ': ']) {
    const i = t.indexOf(sep);
    if (i > 0 && i <= 40) return { key: t.slice(0, i), text: t.slice(i + sep.length) };
  }
  return { key: null, text: t };
}

/** What a status name means, for ordering and for "now". */
export function category(name, closed = false) {
  const n = String(name ?? '').toLowerCase();
  if (!n) return closed ? 'done' : 'idle';
  if (/\bnot\b/.test(n)) return 'idle';
  if (/^(done|reached|completed?|shipped|closed|released|finished)$/.test(n)) return 'done';
  if (/progress|doing|review|active|building|started/.test(n)) return 'active';
  if (/ready|to ?do|next|planned|backlog/.test(n)) return 'ready';
  return 'idle';
}

const RANK = { active: 0, ready: 1, idle: 2, done: 3 };

const BAR_RANK = { done: 0, active: 1, ready: 2, idle: 3 };

/** The statuses in the order a status bar shows them: done, in progress, ready, the rest; the field's order within each. */
export function barOrder(statuses) {
  return (statuses ?? [])
    .map((s, i) => ({ s, i, r: BAR_RANK[s.category ?? category(s.name)] ?? BAR_RANK.idle }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.s);
}

/**
 * project: GitHub's projectV2 object with every item page merged into items.nodes.
 * Returns { title, url, statuses, groups, leaves }.
 */
export function buildModel(project) {
  const selects = (project.fields?.nodes ?? []).filter((f) => f && Array.isArray(f.options));
  const statusField = selects.find((f) => f.name === 'Status') ?? selects[0] ?? null;
  const statuses = (statusField?.options ?? []).map((o) => ({ name: o.name, color: o.color, category: category(o.name) }));

  const items = (project.items?.nodes ?? [])
    .filter((n) => n && !n.isArchived && n.content)
    .map((n) => {
      const values = (n.fieldValues?.nodes ?? []).filter(Boolean);
      const status = values.find((v) => v.__typename === 'ProjectV2ItemFieldSingleSelectValue' && v.field?.name === statusField?.name)?.name ?? null;
      const milestone = values.find((v) => v.milestone)?.milestone ?? null;
      const c = n.content;
      const closed = c.state === 'CLOSED' || c.state === 'MERGED';
      return {
        id: n.id,
        contentId: c.id ?? n.id,
        type: c.__typename,
        number: c.number ?? null,
        url: c.url ?? null,
        repo: c.repository?.nameWithOwner ?? null,
        parentId: c.parent?.id ?? null,
        status,
        category: category(status, closed),
        milestone: milestone?.title ?? null,
        updatedAt: c.updatedAt ?? null,
        ...splitTitle(c.title),
        title: c.title ?? '',
      };
    });

  const byContent = new Map(items.map((i) => [i.contentId, i]));
  const children = new Map();
  for (const i of items) {
    if (i.parentId && byContent.has(i.parentId)) {
      if (!children.has(i.parentId)) children.set(i.parentId, []);
      children.get(i.parentId).push(i);
    }
  }

  // Only top-level items head a group. An item's own sub-issues (a feature's follow-ups, a
  // sub-issue of a sub-issue) are not milestones: they hang under that item, outside the counts.
  const onProject = (i) => Boolean(i.parentId && byContent.has(i.parentId));
  const descendants = (i) => (children.get(i.contentId) ?? []).flatMap((c) => [c, ...descendants(c)]);
  for (const i of items) i.subs = [];

  const groups = [];
  if (children.size > 0) {
    const orphans = [];
    for (const i of items) {
      if (onProject(i)) continue;
      if (children.has(i.contentId)) {
        const members = children.get(i.contentId);
        for (const m of members) m.subs = descendants(m);
        groups.push({ head: i, items: members });
      } else {
        // A head without children yet (a later milestone) is a group of its own.
        if (looksLikeHead(i, items)) groups.push({ head: i, items: [] });
        else orphans.push(i);
      }
    }
    groups.push(...byMilestone(orphans, 'Other'));
  } else {
    groups.push(...byMilestone(items, 'No milestone'));
  }

  for (const g of groups) {
    g.title = g.head ? g.head.text : g.title;
    g.key = g.head ? g.head.key : null;
    g.counts = count(g.items);
    g.done = g.items.filter((i) => i.category === 'done').length;
    const headCat = g.head?.category;
    g.category = headCat ?? summary(g.items);
    g.current = g.category === 'active' || g.items.some((i) => i.category === 'active');
    g.items.sort((a, b) => RANK[a.category] - RANK[b.category]);
  }

  const leaves = groups.flatMap((g) => g.items);
  return {
    title: project.title ?? 'Project',
    url: project.url ?? null,
    statuses,
    groups,
    leaves,
    counts: count(leaves),
    repos: [...new Set(items.map((i) => i.repo).filter(Boolean))],
  };
}

function looksLikeHead(item, items) {
  // A milestone-like item: no parent, and its key follows the heads' pattern (M4 beside M0–M3).
  if (!item.key) return false;
  const heads = items.filter((i) => !i.parentId && i.key && /^[A-Za-z]+\d+$/.test(i.key));
  return heads.length > 1 && /^[A-Za-z]+\d+$/.test(item.key);
}

function byMilestone(items, rest) {
  const map = new Map();
  for (const i of items) {
    const k = i.milestone ?? rest;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(i);
  }
  const keys = [...map.keys()].sort((a, b) => (a === rest) - (b === rest) || a.localeCompare(b, undefined, { numeric: true }));
  return keys.map((k) => ({ head: null, title: k, items: map.get(k) }));
}

function count(items) {
  const c = {};
  for (const i of items) c[i.status ?? ''] = (c[i.status ?? ''] ?? 0) + 1;
  return c;
}

function summary(items) {
  if (items.length === 0) return 'idle';
  if (items.every((i) => i.category === 'done')) return 'done';
  if (items.some((i) => i.category === 'active')) return 'active';
  return items.some((i) => i.category === 'done') ? 'active' : 'idle';
}

/** Open pull requests whose branch or title names an item's key. */
export function prsFor(key, prs) {
  if (!key) return [];
  return prs.filter((p) => p.headRefName?.includes(key) || p.title?.includes(key));
}

export function ago(iso, now = Date.now()) {
  if (!iso) return '';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

export function checkState(pr) {
  const s = pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state;
  if (!s) return null;
  if (s === 'SUCCESS') return 'pass';
  if (s === 'FAILURE' || s === 'ERROR') return 'fail';
  return 'running';
}
