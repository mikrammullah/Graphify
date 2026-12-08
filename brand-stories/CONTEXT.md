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
| A new public page | `PAGES` in `server.js`; scripts as separate files | The CSP blocks inline scripts and styles |
| An `/api/admin` response | The matching type in `admin-ui/src/lib/api.ts`, then `npm run build` | The desk's type check catches the screens that break |
| A new desk screen | A file in `admin-ui/src/routes/_layout/`, a `NavItem` in `admin-ui/src/components/Sidebar/AppSidebar.tsx` | The sidebar is hand-listed |
| Add a UI library to the desk | Check it injects no `<style>` tag, or that it reads the nonce via `get-nonce` | `/admin` allows only nonce-tagged styles; Sonner was dropped for this |
| Moderator-side storage (cookies, localStorage) | `public/privacy.html` section 7 | It promises moderators one session cookie only |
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

## Facts that live in code

- Homepage hero ("Voices First", chosen 2026-12-08 over a full-bleed cover and a collection index): features the newest published story with a recording, else the newest with text. `public/hero.js`.

- `/admin` serving (nonce, immutable assets, 503 if unbuilt): `serveAdmin` in `server.js`. Tests point it at a fake build with `ADMIN_DIST_DIR`.
- Third-party code and licences in the desk: `admin-ui/THIRD_PARTY_NOTICES.txt`.

## Known leftovers

- Placeholder product names, grey image blocks, and the hero's no-stories-yet line in `public/index.html`.
