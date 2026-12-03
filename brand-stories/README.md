# Brand Stories

Launch site for a luxury clothing brand with a community story wall. Anyone can share a story under a username, as text, a voice recording, or both. A story goes public only after the author gives consent **and** a moderator approves it. Authors can withdraw their story at any time with a private link.

No third-party packages: Node's built-in HTTP server and SQLite, plus Caddy for HTTPS.

---

## Deploy to a server (about 15 minutes)

**You need:** a Linux VPS with at least 1 GB RAM (Hetzner, DigitalOcean, Lightsail, etc.), a domain name, and SSH access.

> Serverless and "free tier" app hosts (Vercel, Netlify, Heroku-style) **won't work**: stories and voice recordings need a persistent disk.

### 1. Point your domain at the server
At your domain registrar, create an **A record** for `yourbrand.com` (and `www`) pointing at the server's IP address. Wait until `ping yourbrand.com` shows that IP.

### 2. Install Docker on the server
```bash
curl -fsSL https://get.docker.com | sh
```

### 3. Copy the app to the server and configure it
```bash
git clone <your-repo-url> && cd <repo>/brand-stories
```
```bash
cp .env.example .env && nano .env
```
Set `DOMAIN`, `PUBLIC_URL`, `BRAND_NAME`, `ADMIN_EMAIL`, and an `ADMIN_PASSWORD` of at least 12 characters.

### 4. Start it
```bash
docker compose up -d --build
```
Caddy gets an HTTPS certificate automatically. Open `https://yourbrand.com`, then sign in at `https://yourbrand.com/admin`.

### 5. Remove the bootstrap password
Once you've signed in, delete the `ADMIN_PASSWORD` line from `.env`. It's only used to create the first moderator when none exists yet.

### 6. Schedule nightly backups
```bash
(crontab -l 2>/dev/null; echo "30 3 * * * cd $PWD && docker compose exec -T -u root app node --disable-warning=ExperimentalWarning scripts/backup.js") | crontab -
```
Snapshots go to `./backups/` (the newest 14 are kept). **Also copy them off the server** (e.g. `rclone` to S3/Backblaze), or a disk failure loses everything.

---

## Day-to-day

| Task | Command (run in `brand-stories/` on the server) |
|---|---|
| Add a moderator / reset a password | `docker compose exec app node --disable-warning=ExperimentalWarning scripts/create-admin.js them@yourbrand.com` |
| See logs | `docker compose logs -f app` |
| Update after code changes | `git pull && docker compose up -d --build` |
| Back up now | `docker compose exec -T -u root app node --disable-warning=ExperimentalWarning scripts/backup.js` |
| Restore | `docker compose stop app`, copy a snapshot's `stories.db` and `audio/` into the `app-data` volume, `docker compose start app` |

Set `NOTIFY_WEBHOOK_URL` to a Slack or Discord webhook to get a ping whenever a story is waiting for review. The site promises review within 48 hours.

## Run locally
```bash
ADMIN_EMAIL=you@test.com ADMIN_PASSWORD='a-long-local-password' npm start
```
Open http://localhost:3000. Tests: `npm test`. Requires Node 22.13 or newer.

---

## How a story flows
1. A visitor writes and/or records up to 3 minutes of audio, then ticks consent. The exact consent wording and its version are stored with the story.
2. The visitor gets a **private withdraw link**. Only a hash of it is stored, and the link isn't shown again.
3. The story is **pending**: neither its text nor its audio is publicly reachable.
4. A moderator approves, rejects, unpublishes or deletes it. Every action is written to the **Activity** log with the moderator's email.
5. Rejected stories are deleted automatically after `REJECTED_RETENTION_DAYS` (default 30).

## What's in place
- **Moderator accounts:** scrypt-hashed passwords; HttpOnly, Secure, SameSite=Strict session cookies; login rate limiting; an audit log.
- **CSRF defence:** an Origin check on every POST, and JSON-only request bodies.
- **Strict security headers:** CSP with no inline scripts and no third-party origins, plus clickjacking protection. HSTS is set by Caddy.
- **Upload checks:** audio type is verified from the file's bytes, not the browser's claim. Size limits apply. Reserved usernames (`admin`, `official`, your brand name) are blocked.
- **Safari support:** audio playback honours Range requests.
- **No tracking:** fonts are self-hosted (no Google Fonts), there are no analytics, and visitors get no cookies.
- **Operations:** a health check, graceful shutdown, JSON logs with rotation, and a non-root container.

## Known limits (deliberate, for a launch-sized site)
- **One server only.** Rate limits live in memory and the database is a single SQLite file. That's fine for thousands of stories. Running several app instances would need Postgres plus shared storage.
- **No moderator 2FA or password-reset email.** Reset passwords with the `create-admin` script.
- **The privacy notice is a template.** `public/privacy.html` has `[bracketed]` placeholders, and a lawyer should review it and the consent text in `server.js` before launch.
- **Lost withdraw links** are handled by email (`CONTACT_EMAIL`). You verify the person yourself.
- **Placeholders:** the brand name is set by env, but product names and the grey image blocks need your real photography and copy in `public/index.html`.
