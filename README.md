# Pocket Roadmap

A GitHub project at a glance, made for a phone: progress by milestone, what is moving now, and
the pull requests in flight. A static page with no build step and no dependencies; it reads the
project live from GitHub's API with your own token.

**Open it:** https://matf.github.io/pocket-roadmap/

## Use it

1. Make a fine-grained token on GitHub (*Settings → Developer settings → Fine-grained tokens*):
   - **Resource owner:** the organization or user that owns the project.
   - **Organization permissions:** *Projects*, read-only.
   - **Repositories:** the ones the project tracks, with *Issues*, *Pull requests* and
     *Metadata* read-only; *Commit statuses* read-only shows whether checks pass.
   - A project owned by a user needs a classic token with `read:project` instead.
2. Open the page, paste the project's address (`https://github.com/orgs/<owner>/projects/<n>`)
   and the token.
3. On an iPhone: *Share → Add to Home Screen*, then enter the address and token **in the home
   screen app**. It keeps its own storage, separate from Safari.

## How it shows a project

- **Milestones** are issues that have sub-issues: each becomes a card with its sub-issues and a
  bar of their statuses, in the project's order. Without parent issues, items are grouped by
  their *Milestone* field.
- **Sub-issues of an item** (a feature's follow-ups, say) show as a quiet line under that item,
  with their number. They never become a milestone of their own and do not count in the bars.
- **Status** comes from the project's *Status* field, coloured as on GitHub. Names such as
  *Done* or *Reached* count as done; *In progress* puts a milestone under **Now**.
- **Pull requests** of the project's repositories are listed when open, and linked to an item
  when their branch or title holds the item's key (`feature/billing.invoices` →
  `billing.invoices: send invoices`).

## Privacy

The address and the token are stored only in your browser (`localStorage`), with the last
answer, so the page opens at once. The page talks to `api.github.com` and nothing else; a
content security policy forbids any other connection and any script from elsewhere. Every page
under one `*.github.io` domain shares that storage: use a read-only token, and revoke it on GitHub
if a device is lost.

## Develop

No build: serve the folder (`python3 -m http.server`) and open it. Tests: `node --test test/`. Icons:
`node tools/make-icons.mjs`.

## License

MIT
