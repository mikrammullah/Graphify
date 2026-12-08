# Brand Stories: agent entry

Launch site for a luxury clothing brand with a consent-based, moderated story wall (text + voice). Node 22, no framework.

## Where things live

| Path | What it is |
|---|---|
| `server.js` | Config check (`loadConfig`), every HTTP route, page map (`PAGES`), maintenance loop |
| `lib/db.js` | Storage: SQLite and Postgres stores with the same methods |
| `lib/blobs.js` | Recordings: local disk or S3 |
| `lib/legal.js` | Consent wording, `CONSENT_VERSION`, required legal settings |
| `lib/security.js` | Validation, limits, hashing, rate limiter |
| `lib/notify.js` | Urgent alerts: webhook and email |
| `public/` | Public pages and their scripts (`index`, `withdraw`, `privacy`, `terms`) and `styles.css` |
| `admin-ui/` | Moderation desk at `/admin`: React app, built to `admin-ui/dist` by `npm run build` |
| `admin-ui/src/routes/` | One file per desk screen; `_layout.tsx` holds sign-in check, sidebar, urgent banner |
| `admin-ui/src/lib/api.ts` | Every `/api/admin` call and its response type |
| `public/_explore/` | Temporary hero previews; delete once a direction is built |
| `scripts/` | `create-admin.js`, `backup.js` (SQLite only) |
| `test/server.test.js` | All tests |
| `Dockerfile`, `docker-compose.yml`, `Caddyfile`, `.env.example` | Deployment |
| `README.md` | Owner guide: hosting, removals, legal, commands |
| `_tools/links.py` | Checks that links in these notes resolve |

## Route by what just happened

| Task | Read first |
|---|---|
| Any change | [CONTEXT.md](CONTEXT.md): what each change also touches |
| Consent or legal wording | `lib/legal.js`, then `public/privacy.html` / `public/terms.html` |
| New setting | `server.js` (`loadConfig`), `.env.example` |
| Database change | `lib/db.js` (both stores) |
| Removal or withdraw flow | `server.js`, `public/withdraw.js`, `admin-ui/src/components/Desk/RemovalCard.tsx` |
| Moderation desk screen | `admin-ui/src/routes/`, `admin-ui/src/components/Desk/` |
| Look and feel, public site | `public/index.html`, `public/styles.css` |
| Look and feel, desk | `admin-ui/src/index.css` (brand tokens), `admin-ui/src/components/ui/` |
| Deploy question | `README.md` |

## The one rule

Run `npm test` (and `npm run build` if `admin-ui/` changed) before every commit, and walk the change-impact list in `CONTEXT.md`: a change that skips a listed partner ships a bug.
