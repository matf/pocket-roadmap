// GitHub's GraphQL API, called from the browser with the person's own token.

const ENDPOINT = 'https://api.github.com/graphql';

export class ApiError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind; // 'token' | 'notfound' | 'network' | 'other'
  }
}

async function gql(token, query, variables) {
  let res;
  try {
    res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
      cache: 'no-store',
    });
  } catch {
    throw new ApiError('network', 'GitHub could not be reached.');
  }
  if (res.status === 401) throw new ApiError('token', 'GitHub refused the token: it may have expired or been revoked.');
  if (!res.ok) throw new ApiError('other', `GitHub answered ${res.status}.`);
  const body = await res.json();
  return body; // { data, errors? }: partial answers are used where they make sense
}

const ITEMS = (owner) => `query($login: String!, $number: Int!, $after: String) {
  ${owner}(login: $login) {
    projectV2(number: $number) {
      title url
      fields(first: 50) { nodes { ... on ProjectV2SingleSelectField { name options { name color } } } }
      items(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id isArchived
          fieldValues(first: 20) { nodes {
            __typename
            ... on ProjectV2ItemFieldSingleSelectValue { name field { ... on ProjectV2FieldCommon { name } } }
            ... on ProjectV2ItemFieldMilestoneValue { milestone { title } }
          } }
          content {
            __typename
            ... on Issue { id number title url state updatedAt repository { nameWithOwner } parent { id } }
            ... on PullRequest { id number title url state updatedAt repository { nameWithOwner } }
            ... on DraftIssue { id title updatedAt }
          }
        }
      }
    }
  }
}`;

export async function fetchProject(token, { kind, owner, number }) {
  const kinds = kind ? [kind] : ['organization', 'user'];
  let lastError = null;
  for (const k of kinds) {
    let project = null;
    let after = null;
    try {
      do {
        const body = await gql(token, ITEMS(k), { login: owner, number, after });
        const p = body.data?.[k]?.projectV2;
        if (!p) {
          const msg = body.errors?.[0]?.message ?? 'not found';
          throw new ApiError('notfound', `Project ${number} of ${owner} was not found, or the token may not read it (${msg}).`);
        }
        if (!project) project = { ...p, items: { nodes: [] } };
        project.items.nodes.push(...p.items.nodes);
        after = p.items.pageInfo.hasNextPage ? p.items.pageInfo.endCursor : null;
      } while (after);
      return project;
    } catch (e) {
      if (e.kind !== 'notfound') throw e;
      lastError = e;
    }
  }
  throw lastError;
}

const PRS = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    open: pullRequests(states: OPEN, first: 30, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { ...pr } }
    merged: pullRequests(states: MERGED, first: 8, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { ...pr mergedAt } }
  }
}
fragment pr on PullRequest {
  number title url isDraft updatedAt headRefName
  repository { nameWithOwner }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
}`;

/** Open and recently merged pull requests of the project's repositories. Never fails the page. */
export async function fetchPullRequests(token, repos) {
  const open = [];
  const merged = [];
  let failed = false;
  await Promise.all(
    repos.slice(0, 5).map(async (full) => {
      const [owner, name] = full.split('/');
      try {
        const body = await gql(token, PRS, { owner, name });
        const r = body.data?.repository;
        if (!r) { failed = true; return; }
        open.push(...(r.open?.nodes ?? []).filter(Boolean));
        merged.push(...(r.merged?.nodes ?? []).filter(Boolean));
      } catch {
        failed = true;
      }
    }),
  );
  open.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  merged.sort((a, b) => (b.mergedAt ?? '').localeCompare(a.mergedAt ?? ''));
  return { open, merged: merged.slice(0, 8), failed };
}
