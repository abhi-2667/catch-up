# Hearth — Real-time Chat (local, no Docker)

Warm, hand-crafted chat app: React (Vite) + Tailwind + Socket.io client, Express + Socket.io + Prisma + SQLite.

## Quick start

```bash
# 1. install everything
npm run install:all

# 2. create the SQLite database
npm run db:push

# 3. start the server (terminal 1)
npm run dev:server
# → http://localhost:5000

# 4. start the client (terminal 2)
npm run dev:client
# → http://localhost:5173
```

Open two browser windows (or a normal + incognito window), sign up as two different users,
then start a DM from the compose (+) button. Typing indicators, presence dots, unread badges,
read receipts (✓ → ✓✓), markdown and emoji all sync live.

History pages in from the top (infinite scroll / "Load earlier messages"), the search box in a
conversation queries the server-side index (not just loaded messages), and the sidebar search
finds message bodies across **all** conversations — clicking a hit jumps straight to that
message.

## Validation

Every REST body/query/params and every Socket.io payload is parsed by the
shared zod schemas in `server/src/validation.js` before it reaches Prisma.
Parsing also normalizes: strings are trimmed, emails lower-cased, page limits
clamped, member ids de-duplicated, booleans parsed strictly (`"false"` is no
longer truthy), date cursors checked, and unknown keys dropped. Bad REST input
returns `400 { error, details }`; a rejected socket event acks `{ error }`
immediately instead of timing out.

## Config

- `server/.env` — `PORT`, `DATABASE_URL="file:./dev.db"`, `JWT_SECRET`, `CLIENT_URL`
  (optionally `TOTP_ENCRYPTION_KEY`; it falls back to `JWT_SECRET`)
- `client` talks to the API via Vite proxy (`/api` → `localhost:5000`), so no CORS setup needed.
- To use Postgres instead, change `provider` to `postgresql` in `server/prisma/schema.prisma`
  and set `DATABASE_URL` accordingly, then `npm run prisma:push` in `server/`.

## Socket events

`join_room` · `leave_room` · `send_message {channelId, content, clientId?, attachment?}` → `receive_message` · `typing_start`/`typing_stop` →
`typing` · `mark_read` → `messages_read` · `presence:update` · `channel_created` → `channel:new` ·
`edit_message` → `message_updated` · `delete_message` → `message_deleted` · `toggle_reaction` → `reaction_updated`

## Uploads

`POST /api/uploads` (multipart `file`, max 10 MB; images, PDF, txt/md, zip) → `{ attachment: { url, name, mimeType, size } }`,
then attach the descriptor to `send_message`. Files are served from `/uploads` (also proxied by Vite in dev).

## Messages API

- `GET /api/messages/:channelId?limit=100&before=<ISO>` → `{ messages, hasMore }` — oldest-first page; `before` pages further back.
- `GET /api/messages/:channelId?around=<messageId>&limit=50` → `{ messages, hasMore, hasMoreAfter, anchorId }` — window centered on one message (search-result jumps).
- `GET /api/messages/search?q=…&channelId=&limit=` → `{ results, hasMore }` — searches message bodies across the caller's conversations (deleted messages excluded).
