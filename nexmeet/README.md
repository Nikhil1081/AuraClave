# AuraClave frontend

React 19 + TypeScript + Vite. Deploys as a static bundle, independently of the
API.

Setup, deployment and troubleshooting live in
[`../docs/deployment/SETUP.md`](../docs/deployment/SETUP.md).

## Run it

```bash
npm install
cp .env.example .env
npm run dev          # :5173, proxies /api and /socket.io to :5000
```

```bash
npm run build        # typecheck + production bundle into dist/
npm run preview      # serve the built bundle
npm run typecheck
```

## Configuration

One variable matters:

```bash
VITE_API_URL=https://your-api.onrender.com   # empty in development
```

Only `VITE_`-prefixed variables reach the browser, and everything that does is
**public**. No secret belongs in this workspace — API keys, JWT secrets and
database URLs are backend-only.

## Layout

```
src/
  api/           client.ts (base URL, envelope, token refresh), types, endpoints
  components/
    layout/      AppShell — sidebar, top bar, notifications
    ui/          Avatar, Modal, Field, EmptyState, Alert, badges, formatters
    AuraWeaveConference.tsx    the LiveKit meeting room
  contexts/      Auth, Workspace, Theme, Language
  hooks/         useSocketEvent
  lib/           socket.ts, auraweave.ts (LiveKit hook)
  pages/
    app/         the thirteen signed-in pages
  styles/        design-system.css, app-shell.css
```

`index.css` holds the pre-2.0 marketing, auth and meeting-room styles and is
unchanged. The 2.0 design system is additive and namespaced `ac-`, so the
working meeting room could be preserved exactly.

## Two things to know when working on this

**The API client owns token refresh,** and does it single-flight. Five
concurrent 401s must not each try to rotate the refresh token: the server
treats a reused refresh token as theft and revokes every session, so racing
them would sign the user out mid-use.

**Writes go over HTTP, not the socket.** The socket carries notification of a
change; MongoDB is the source of truth. A client that posts also receives its
own `message:new` echo — deduplicate by id rather than suppressing it, since
the HTTP response may arrive either side of the socket event.
