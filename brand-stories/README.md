# Brand Stories

Launch site for a luxury clothing brand with a community story wall. Anyone can share a story under a username, as text, a voice recording, or both.

- A story goes public only after the author consents **and** a moderator approves it.
- Publishing on social media is a **separate, optional** consent.
- Authors can withdraw at any time. Anything that needs a person to act raises **urgent, repeating alerts** until it's done.

---

## Choose where to host it

| | **A. One server (VPS)** | **B. Managed platform** |
|---|---|---|
| Examples | Hetzner, DigitalOcean Droplet, Lightsail | Render, Railway, Fly.io, Heroku-style hosts |
| Database | SQLite file on the server | **Postgres** (`DATABASE_URL`) |
| Recordings | Files on the server | **S3-compatible bucket** (`S3_BUCKET`) |
| Survives redeploys | Yes, via a Docker volume | Yes. The app keeps nothing on its own disk |
| You must handle | Off-site backups | Nothing extra (providers back up) |

**If your host wipes the disk on redeploy, you must use B.** Production refuses to start with S3 configured but no database URL, so you can't half-configure it.

### A. One server with Docker (about 15 minutes)
1. Point your domain's DNS **A record** at the server's IP.
2. Install Docker:
   ```bash
   curl -fsSL https://get.docker.com | sh
   ```
3. Copy the app to the server, then create your settings file:
   ```bash
   cp .env.example .env && nano .env
   ```
   Fill in the **Site**, **Urgent alerts** and **Legal** sections. Leave **Storage** blank.
4. Start it. Caddy gets the HTTPS certificate automatically:
   ```bash
   docker compose up -d --build
   ```
5. Sign in at `https://yourdomain/admin`, then delete `ADMIN_PASSWORD` from `.env`.
6. Schedule nightly backups, and copy `./backups` off the server (for example with `rclone` to a bucket):
   ```bash
   (crontab -l 2>/dev/null; echo "30 3 * * * cd $PWD && docker compose exec -T -u root app node --disable-warning=ExperimentalWarning scripts/backup.js") | crontab -
   ```

### B. Managed platform with Postgres + S3
1. Create a **Postgres** database (Neon, Supabase, Render Postgres, RDS…) and copy its connection URL into `DATABASE_URL`. Set `DATABASE_SSL=require`, or `no-verify` if the provider's docs say so.
2. Create a **private** bucket on Cloudflare R2, AWS S3 or Backblaze B2, plus an access key limited to that bucket. Set the `S3_*` variables. For R2: `S3_REGION=auto` and `S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`.
3. Deploy this folder using its `Dockerfile`. Set every variable from `.env.example` in the platform's settings, except `DOMAIN` and the storage values you aren't using. The platform provides HTTPS.
4. Set the health check path to `/healthz`. It reports `{"db":"postgres","files":"s3"}` when configured correctly.
5. Turn on the database provider's automated backups (point-in-time recovery if offered), and versioning on the bucket.

The schema is created automatically on first start, and several app instances can run at once.

---

## Withdrawals and removal requests

| Situation | What happens automatically | What a person must do |
|---|---|---|
| Author uses their private withdraw link | Story + recording deleted from the site immediately | Nothing, *unless* it was shared on social media (below) |
| …and they had allowed social media sharing | An **urgent "delete social posts" task** opens | Delete the posts, then mark the task done with a note |
| Author lost their link and fills in the request form on `/withdraw` | An **urgent removal request** opens, with their stories listed | Verify it's theirs, delete, email them, mark done |

How the moderator is reminded:
- An **[URGENT]** alert goes out immediately by Slack/Discord and/or email (highest priority).
- The alert **repeats every `REMINDER_HOURS`** (default 12) until the task is marked done. Several app instances never send duplicates.
- The moderation desk shows a **red banner** on every screen, and the browser tab reads `(2) URGENT`.
- Each task shows the internal target (`REMOVAL_SLA_HOURS`, default 72 h) and the **legal deadline**: one calendar month, as GDPR Art. 12(3) requires.
- A task can't be closed without a note, and every action is recorded in the Activity log.

Production refuses to start without at least one alert channel, so requests can't go unnoticed.

---

## Legal pages

`/privacy` (Privacy Notice) and `/terms` (Story Terms) are filled in from the **Legal** settings. Any value you forget shows up highlighted as `[not set: …]`, and production won't start until all of them are set. The consent wording lives in `lib/legal.js`. Each story stores the exact wording and version (`2026-12-v4`) the author agreed to.

These were reviewed by an AI legal-review agent against UK/EU GDPR, the DSA, CCPA/CPRA and consumer law. Its required fixes are applied:
- **Separate consent:** social media now has its own optional box.
- **Explicit consent for sensitive data** stories reveal (Art. 9).
- **Corrected legal bases** for record-keeping.
- **Stated separately:** the right to object, and a notice for people mentioned in stories.
- **Specific, accurate disclosures:** named international transfers, and an honest statement about hosting logs.
- **Added notices:** a California notice, plus a short notice next to the submit button.
- **Moderation and reporting wording** aligned with the DSA.
- **Calendar-month legal deadline.**

**That review is not legal advice.** Before launch, ask a lawyer in your jurisdiction:
1. Do we meet any CCPA/CPRA or other US state privacy-law threshold?
2. Is this story wall a "hosting service" under the EU DSA, or a "user-to-user service" under the UK Online Safety Act, or does an exemption apply? What would we owe?
3. Is the explicit-consent checkbox a sufficient Art. 9 basis? What covers other people's data inside stories?
4. Which regulator leads for us, and do we need an EU (Art. 27) or UK representative?
5. What is our defamation exposure for pre-moderated user content?
6. Are 730 days for the activity log, and our archive policy, defensible?

---

## Day-to-day commands
Run these in `brand-stories/` on the server. On a managed platform, run the same `node …` part in its shell.

**Add a moderator, or reset a password:**
```bash
docker compose exec app node --disable-warning=ExperimentalWarning scripts/create-admin.js them@yourbrand.com
```

**See the logs:**
```bash
docker compose logs -f app
```

**Update after code changes:**
```bash
git pull && docker compose up -d --build
```

**Back up now** (SQLite setup only):
```bash
docker compose exec -T -u root app node --disable-warning=ExperimentalWarning scripts/backup.js
```

## The moderation desk (`/admin`)
The desk is a small React app in `admin-ui/` (React, TanStack Router and Query, Tailwind with shadcn/ui components, adapted from [full-stack-fastapi-template](https://github.com/fastapi/full-stack-fastapi-template)). The public pages are plain HTML and don't use it.

- **Docker builds it for you.** `docker compose up -d --build` and the `Dockerfile` compile it in a separate stage. Only the finished files ship.
- **Without Docker**, build it once before starting, and again after any change in `admin-ui/`:
  ```bash
  npm run build
  ```
  If you forget, `/admin` shows a message telling you to.
- **To work on it with live reload**, run `npm start` (without `PUBLIC_URL` set), and in a second terminal:
  ```bash
  npm run dev:admin
  ```
  Then open `http://localhost:5173/admin/`.

## Running the tests
```bash
npm install && npm test
```
This tests SQLite + local disk. To test Postgres + S3 as well, set `TEST_DATABASE_URL`, `TEST_S3_BUCKET`, `TEST_S3_ENDPOINT`, `TEST_S3_ACCESS_KEY_ID` and `TEST_S3_SECRET_ACCESS_KEY` (any S3-compatible server works, e.g. SeaweedFS). Requires Node 22.13+.

## Known limits
- **Spam limits are per app instance.** They're kept in memory, so with several instances each enforces its own limit. The login limit is affected the same way.
- **No moderator 2FA or reset-password email.** Use the `create-admin` script.
- **Lost-link verification is manual.** A moderator decides whether the requester really wrote the story.
- **Placeholders remain:** product names, the grey image blocks, and the homepage line shown until the first story is published, all in `public/index.html`.
- **The homepage features a story automatically:** the newest published story with a recording (else the newest with text). Unpublish a story to stop featuring it.
