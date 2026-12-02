import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseProjectUrl, splitTitle, category, barOrder, buildModel, prsFor } from '../model.js';

test('reads a project address of an organization or a user', () => {
  assert.deepEqual(parseProjectUrl('https://github.com/orgs/acme/projects/3/views/1'), { kind: 'organization', owner: 'acme', number: 3 });
  assert.deepEqual(parseProjectUrl('github.com/users/jane-doe/projects/12'), { kind: 'user', owner: 'jane-doe', number: 12 });
  assert.equal(parseProjectUrl('https://example.com/'), null);
});

test('splits a key from a title', () => {
  assert.deepEqual(splitTitle('M2 — A team tracks work'), { key: 'M2', text: 'A team tracks work' });
  assert.deepEqual(splitTitle('billing.invoices: send invoices'), { key: 'billing.invoices', text: 'send invoices' });
  assert.deepEqual(splitTitle('Fix the login'), { key: null, text: 'Fix the login' });
});

test('reads what a status means', () => {
  assert.equal(category('Not ready'), 'idle');
  assert.equal(category('Not started'), 'idle');
  assert.equal(category('Ready'), 'ready');
  assert.equal(category('In progress'), 'active');
  assert.equal(category('Done'), 'done');
  assert.equal(category('Reached'), 'done');
  assert.equal(category(null, true), 'done');
});

test('orders the bar: done, in progress, ready, the rest, the field order within each', () => {
  const statuses = ['Not started', 'Not ready', 'Ready', 'In progress', 'In review', 'Done', 'Reached']
    .map((name) => ({ name, category: category(name) }));
  assert.deepEqual(barOrder(statuses).map((s) => s.name),
    ['Done', 'Reached', 'In progress', 'In review', 'Ready', 'Not started', 'Not ready']);
  assert.deepEqual(barOrder([{ name: 'Backlog' }, { name: 'Shipped' }]).map((s) => s.name), ['Shipped', 'Backlog']);
  assert.deepEqual(barOrder(undefined), []);
});

const sv = (name) => ({ __typename: 'ProjectV2ItemFieldSingleSelectValue', name, field: { name: 'Status' } });
const issue = (id, title, status, parent) => ({
  id: `item-${id}`,
  fieldValues: { nodes: [sv(status)] },
  content: { __typename: 'Issue', id, number: Number(id.slice(1)), title, url: `https://github.com/acme/app/issues/${id}`, state: 'OPEN', repository: { nameWithOwner: 'acme/app' }, parent: parent ? { id: parent } : null },
});
const project = {
  title: 'Plan',
  fields: { nodes: [{ name: 'Status', options: [{ name: 'Ready', color: 'BLUE' }, { name: 'In progress', color: 'YELLOW' }, { name: 'Done', color: 'GREEN' }] }] },
  items: { nodes: [
    issue('I1', 'M1 — First', 'In progress'),
    issue('I2', 'a.one: do one', 'Done', 'I1'),
    issue('I3', 'a.two: do two', 'In progress', 'I1'),
    issue('I4', 'M2 — Second', 'Ready'),
    issue('I5', 'Loose end', 'Ready'),
  ] },
};

test('groups items under their parent issue, in the project order', () => {
  const m = buildModel(project);
  assert.deepEqual(m.groups.map((g) => g.key ?? g.title), ['M1', 'M2', 'Other']);
  const [first, second] = m.groups;
  assert.equal(first.current, true);
  assert.equal(first.done, 1);
  assert.deepEqual(first.items.map((i) => i.key), ['a.two', 'a.one']); // the active one first
  assert.equal(second.items.length, 0);
  assert.equal(m.leaves.length, 3);
  assert.deepEqual(m.counts, { Done: 1, 'In progress': 1, Ready: 1 });
});

test('groups by milestone when there are no parent issues', () => {
  const flat = structuredClone(project);
  for (const n of flat.items.nodes) {
    n.content.parent = null;
    n.content.title = n.content.title.replace(/^M\d — /, 'Goal ');
    n.fieldValues.nodes.push({ milestone: { title: n.id === 'item-I5' ? 'v2' : 'v1' } });
  }
  const m = buildModel(flat);
  assert.deepEqual(m.groups.map((g) => g.title), ['v1', 'v2']);
});

test('finds the pull requests that name an item', () => {
  const prs = [{ number: 7, headRefName: 'feature/a.two', title: 'x' }, { number: 8, headRefName: 'other', title: 'y' }];
  assert.deepEqual(prsFor('a.two', prs).map((p) => p.number), [7]);
  assert.deepEqual(prsFor(null, prs), []);
});

test('a sub-issue of an item hangs under it, never as a milestone or in the counts', () => {
  const nested = structuredClone(project);
  nested.items.nodes.push(issue('I6', 'Follow-ups: a.one', 'Ready', 'I2'), issue('I7', 'Follow-ups: deeper', 'Ready', 'I6'));
  const m = buildModel(nested);
  assert.deepEqual(m.groups.map((g) => g.key ?? g.title), ['M1', 'M2', 'Other']);
  const one = m.groups[0].items.find((i) => i.key === 'a.one');
  assert.deepEqual(one.subs.map((s) => s.number), [6, 7]);
  assert.equal(m.leaves.length, 3);
  assert.deepEqual(m.counts, { Done: 1, 'In progress': 1, Ready: 1 });
  assert.equal(m.groups[0].done, 1);
});
