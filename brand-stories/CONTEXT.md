# Brand Stories: change impact

What a change in one place forces elsewhere. Code is the home of every fact; this file only names the partners.

## Change impact

| If you change | Also change | Why |
|---|---|---|
| Consent wording in `lib/legal.js` | Bump `CONSENT_VERSION` | Each story stores the version and text it agreed to; an unbumped edit makes old records lie |
| Add a legal setting | `REQUIRED_LEGAL` in `lib/legal.js`, `.env.example`, the `data-cfg` slot in `public/privacy.html` or `public/terms.html`, `README.md` | Production refuses to start without each one; a missing slot shows `[not set: …]` |
| Add any other setting | `loadConfig` in `server.js`, `.env.example` (comments on their own line), `README.md` if the owner sets it | An inline `.env` comment becomes the value |
| Database schema | Both blocks in `lib/db.js`: SQLite (plus a column migration in `sqliteStore`) and Postgres | Each store is used in production by some host |
| A store method | Same method in `sqliteStore` and `postgresStore` | Server code calls one interface |
| A new page | `PAGES` in `server.js`; scripts as separate files | The CSP blocks inline scripts and styles |
| Removal or withdraw behavior | `README.md` "Withdrawals and removal requests" table | The owner's procedure is written there |
| Anything | `npm test` | Set the `TEST_*` variables (see `README.md`) to also test Postgres + S3 |

## Names that collide

| UI says | Code says |
|---|---|
| Published | status `approved` |
| Declined | status `rejected` |
| Withdraw link | token in the URL fragment; only its hash is stored |
| Removal request: lost link | kind `lost_link` |
| Removal request: delete social posts | kind `social_takedown` |

## Known leftovers

- `public/_explore/`: hero previews, not linked from the site. Delete when a hero is chosen and built.
- Placeholder product names and grey image blocks in `public/index.html`.
