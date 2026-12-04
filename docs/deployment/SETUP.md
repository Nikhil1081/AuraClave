# AuraClave setup and deployment

Everything needed to run AuraClave locally and to deploy it. Work through
section 1 and 2 first; the integrations in section 3 are each optional and the
app tells you which are missing.

---

## 1. Local development

### Prerequisites

- Node.js 20 or newer
- A MongoDB connection string (Atlas free tier, or a local `mongod`)

### Install

```bash
git clone https://github.com/Nikhil1081/AuraClave.git
cd AuraClave
npm run install:all
```

### Configure

```bash
cp backend/.env.example backend/.env
cp nexmeet/.env.example nexmeet/.env
```

In `backend/.env` the only two required values are:

```bash
MONGODB_URI=mongodb+srv://...        # section 2
JWT_SECRET=                          # generate below
JWT_REFRESH_SECRET=                  # generate below
```

Generate the secrets:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Run it twice and use different values. They must be at least 32 characters in
production, and the server refuses to start without them there.

`nexmeet/.env` can stay as shipped for local work: an empty `VITE_API_URL`
makes the Vite dev server proxy `/api` and `/socket.io` to
`http://localhost:5000`.

### Run

Two terminals:

```bash
npm run dev:backend     # http://localhost:5000
npm run dev:frontend    # http://localhost:5173
```

Check the backend first:

```bash
curl http://localhost:5000/health
```

`"status": "degraded"` is the expected answer on a fresh setup — the database is
connected and the optional integrations are not configured yet. `"unhealthy"`
means MongoDB is not reachable; fix that before anything else.

### Seed some data (optional)

```bash
cd backend && npm run seed:dev
```

Creates a workspace with three accounts (`owner@`, `admin@`, `member@` at
`auraclave.dev`, password `auraclave123`), three channels, a team and two
tasks. It refuses to run with `NODE_ENV=production`, and seeds no messages,
meetings or AI summaries — those should be real.

### Migrate the legacy accounts

```bash
cd backend && npm run migrate:users
```

Imports `backend/data/users.json` into MongoDB with passwords intact. Safe to
re-run.

---

## 2. MongoDB Atlas

1. Sign in at **cloud.mongodb.com** and create a project.
2. **Build a Database → M0 (Free)**. Pick a region close to where the backend
   will run — a cross-continent hop adds latency to every request.
3. **Database Access → Add New Database User.** Password authentication, a
   strong generated password, role **Read and write to any database**. Save the
   password; it is shown once.
4. **Network Access → Add IP Address.**
   - Local only: **Add Current IP Address**.
   - For Render: Render's free instances have **no static outbound IP**, so
     allow `0.0.0.0/0`. The strong database password is what protects the
     cluster; make sure it is a real one. Upgrade to a paid Render plan if you
     need IP allowlisting.
5. **Database → Connect → Drivers → Node.js** and copy the string. Then:
   - replace `<password>` with the real password (URL-encode `@ : / ? # [ ] %`),
   - insert the database name before the `?`:

```
mongodb+srv://auraclave:PASSWORD@cluster0.ab12c.mongodb.net/auraclave?retryWrites=true&w=majority
                                                              ^^^^^^^^^
```

Omitting the database name silently uses `test`, which is the most common
setup mistake here.

Indexes are created by mongoose on first connection. Nothing to run by hand.

**M0 limits:** 512 MB storage, shared CPU, no backups. Transcripts are the
growth risk; `fullText` is capped at 500 KB per meeting and notifications
expire after 90 days, but plan on M10 for real use.

---

## 3. Optional integrations

Each is independent. Without one, its endpoints return **503 with the variable
names to set**, and the UI says so rather than failing on click.

### LiveKit — video and audio meetings

1. **cloud.livekit.io** → create a project (the free tier is generous).
2. **Settings → Keys → Create key.**
3. Copy three values:

```bash
LIVEKIT_URL=wss://your-project.livekit.cloud
LIVEKIT_API_KEY=API...
LIVEKIT_API_SECRET=...
```

`LIVEKIT_URL` is the `wss://` project URL. The server converts it to `https://`
for the management API itself — do not change it.

**Webhook (recommended).** In **Settings → Webhooks**, add
`https://YOUR-API-HOST/api/v1/webhooks/livekit`. It keeps meeting status and
attendance correct when a meeting ends without anyone pressing "End". The
signature is verified against your API secret, so an unsigned request is
rejected — no extra configuration.

Verify: start a meeting from the app, join from a second browser profile, share
a screen, and mute the other participant as host.

### Groq — AI summaries, action items, assistant, transcription

1. **console.groq.com** → **API Keys** → create one.

```bash
GROQ_API_KEY=gsk_...
GROQ_MODEL=llama-3.3-70b-versatile
GROQ_TRANSCRIPTION_MODEL=whisper-large-v3-turbo
```

`GROQ_MODEL` is a preference, not a requirement: the server checks it against
Groq's live model list and falls back with a logged warning if it has been
retired. A model name going stale will not break AI.

Verify: open **Settings → Server status** and confirm Groq shows as configured,
then hold a meeting with transcription on, end it, and generate a summary from
**Meeting history**. Then ask the assistant something the meeting did not
cover — it should say the transcripts do not contain it rather than inventing an
answer.

### Cloudinary — file and image uploads

1. **cloudinary.com** → Dashboard → **Product Environment Credentials**.

```bash
CLOUDINARY_CLOUD_NAME=...
CLOUDINARY_API_KEY=...
CLOUDINARY_API_SECRET=...
```

The API secret signs browser-direct uploads and is never sent to the client.
Files are stored under `auraclave/<workspaceId>/`. Default limit 10 MB
(`MAX_UPLOAD_BYTES`); larger files should use the signed browser-direct route.

### SMTP — verification, reset and invitation emails

```bash
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=...
SMTP_PASS=...
SMTP_FROM=AuraClave <no-reply@yourdomain.com>
```

**Without SMTP these flows still complete.** Outside production the API returns
the link in its response so the flow is testable, and logs a warning rather
than pretending mail was sent. **Configure this before anyone outside your team
signs up** — otherwise nobody can verify an email or reset a password without
your help.

Any SMTP provider works: Resend, SendGrid, Mailgun, Postmark, Amazon SES, or
Gmail with an app password for low volume.

---

## 4. Deploying the backend to Render

1. **render.com** → **New → Web Service** → connect the GitHub repository.
2. Settings:

| Field | Value |
|---|---|
| Root Directory | `backend` |
| Runtime | Node |
| Build Command | `npm ci --include=dev && npm run build` |
| Start Command | `npm start` |
| Health Check Path | `/health` |

`--include=dev` is required: the build runs `tsc`, which is a devDependency.

Or use the committed blueprint: **New → Blueprint**, point it at the repo, and
Render reads `backend/render.yaml`.

3. **Environment variables.** Set everything from section 1 and whichever
   integrations you configured. Two notes:

   - `JWT_SECRET` and `JWT_REFRESH_SECRET`: use Render's **Generate** button.
     They persist across deploys. A changing secret signs every user out on each
     deploy.
   - `FRONTEND_URL`: **required.** Comma-separated origins, no trailing slash.
     Without it the API refuses every browser request, by design. Include every
     origin you serve the frontend from, preview deployments included:

     ```
     FRONTEND_URL=https://auraclave.vercel.app,https://www.auraclave.app
     ```

4. Deploy, then verify:

```bash
curl https://YOUR-API.onrender.com/health
```

Expect `"status": "healthy"` or `"degraded"`, and `"database": "connected"`.

### Free-instance behaviour

A free Render instance **sleeps after about 15 minutes of inactivity**, and the
next request takes 30–60 seconds while it wakes. Consequences worth knowing:

- The frontend's network error message says the server may be starting up,
  rather than showing a bare failure.
- Socket reconnection backs off to 10 seconds instead of hammering a sleeping
  instance.
- Scheduled jobs (meeting reminders, task due reminders) **do not run while
  asleep**. A reminder for a meeting during a quiet period may not fire. A paid
  instance, or an external pinger, fixes this.
- 750 instance-hours per month across the account, and the free tier has no
  persistent disk — which is exactly why the JSON user store had to go.

### Scaling past one instance

Two things must change first, or the app will look broken in confusing ways:

1. **Socket.IO needs a shared adapter** (`@socket.io/redis-adapter`). Without
   one, users on different instances do not see each other's messages in real
   time. Messages still persist and appear on reload.
2. **Scheduled jobs need a shared scheduler or a lock.** They are in-process
   intervals, so every instance would send every reminder.

---

## 5. Deploying the frontend

The frontend is a static bundle and deploys independently. **Do not deploy it
to Render.**

### Vercel

| Field | Value |
|---|---|
| Root Directory | `nexmeet` |
| Framework Preset | Vite |
| Build Command | `npm run build` |
| Output Directory | `dist` |

Environment variable:

```bash
VITE_API_URL=https://YOUR-API.onrender.com
```

No trailing slash. Only `VITE_`-prefixed variables reach the browser, and
everything that does **is public** — never put a secret here.

`nexmeet/vercel.json` already rewrites all paths to `index.html`, which
client-side routing needs.

### Netlify, Cloudflare Pages, or any static host

Base directory `nexmeet`, build `npm run build`, publish `dist`, and add a
catch-all rewrite to `/index.html`. Set `VITE_API_URL` the same way.

### After deploying

1. Add the frontend origin to the backend's `FRONTEND_URL` and redeploy the
   backend. Until you do, the browser sees CORS failures.
2. Open the app, register an account, create a workspace, send a message in
   `#general`, and confirm it survives a page reload — that exercises auth,
   MongoDB, CORS and Socket.IO in one pass.
3. Open **Settings → Server status** to see what the server has configured.

---

## 6. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Every API call fails with a CORS error | `FRONTEND_URL` missing or has a trailing slash | Set it to the exact origin, no trailing slash, and redeploy |
| `/health` says `"database": "disconnected"` | Atlas IP allowlist, or a bad password | Allow `0.0.0.0/0` for Render; URL-encode special characters in the password |
| Server exits with `JWT_SECRET is not set` | Working as intended | Set both secrets. Do not remove this guard |
| Everyone is signed out after each deploy | `JWT_SECRET` is being regenerated | Use Render's generated value, which persists |
| First request takes a minute | Free instance waking | Expected. Upgrade or ping it |
| Meetings return 503 | LiveKit not configured | Set the three `LIVEKIT_*` variables |
| AI returns 503 | No Groq key | Set `GROQ_API_KEY` |
| Summary returns 400 "no transcript" | Transcription was off, or nobody consented | Enable it on the meeting **and** in each participant's Settings |
| Uploads disabled | Cloudinary not configured | Set the three `CLOUDINARY_*` variables |
| Verification emails never arrive | SMTP not configured | Set the `SMTP_*` variables. Until then the API returns the link in its response |
| Real-time works for some users, not others | More than one instance without a socket adapter | Scale to one instance, or add a Redis adapter |
