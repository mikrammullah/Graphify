# Brand Stories

Launch site for a luxury clothing brand. Anyone can share a story under a username, as text, a voice recording, or both. Nothing goes public until the author has given consent **and** a moderator approves it.

## Run

```bash
cd brand-stories
ADMIN_TOKEN='choose-a-long-secret' BRAND_NAME='Your Brand' npm start
```

- Site: http://localhost:3000
- Moderation desk: http://localhost:3000/admin (sign in with `ADMIN_TOKEN`)
- Tests: `npm test`

Needs Node 18 or newer and has no dependencies. Data lives in `./data` (`stories.json` and `audio/`); set `DATA_DIR` to change that.

## How a story flows

1. A visitor writes a story and/or records up to 3 minutes of audio in the browser, then ticks the consent box. The exact consent wording and its version are saved with the story.
2. The story is saved as **pending**. Pending text and audio can't be reached publicly, and the audio URL returns 404.
3. A moderator approves it, rejects it, unpublishes it later, or deletes it permanently (the audio file is deleted too).
4. Approved stories appear on the Stories wall. Visitors can play the author's recording or have the text read aloud by the browser.

## Not production-ready yet

- **Storage:** a JSON file and local disk. Fine for one server; data is lost on hosts with temporary disks (Heroku, most serverless platforms). Move to Postgres plus S3/R2 before launch.
- **Admin auth:** one shared token. There are no per-moderator accounts and no audit log of who approved what.
- **Self-service removal:** authors can't delete their own stories. Removal goes through you, as the footer says. Under GDPR and similar laws you must act on these requests promptly.
- **Spam limits:** a honeypot field plus 5 submissions per IP per hour, kept in memory. Add a CAPTCHA or Turnstile if you get abuse.
- **Placeholders:** the brand name, product names, and image blocks are all placeholders.
