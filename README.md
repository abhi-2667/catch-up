# Catch Up

[Live application](https://catch-up-abhi.onrender.com/) · [Automated checks](https://github.com/abhi-2667/catch-up/actions)

The portfolio deployment runs on Render, Neon PostgreSQL and Brevo, with verified email and browser push notifications. The free hosting instance can take about a minute to wake after a period of inactivity.

Catch Up pairs private real-time messaging with a personal follow-up list. Find someone by their full @username, start a conversation, and link your next step to the message that prompted it. The single-service deployment serves a React and Vite client, an Express API, and Socket.IO. Prisma connects it to PostgreSQL. Message sending and reconciliation use TypeScript.

**Reading spots.** Save an exact message as your private reading spot. The inbox’s **Resume reading** section shows chats with spots and how many messages came after each one. They are stored per account, separate from shared pins and read receipts. [Discussion about losing your place in a long WhatsApp chat](https://www.reddit.com/r/whatsapp/comments/10kk4xr)

**Offline outbox.** Send text, replies, or attachments while an open chat is disconnected. IndexedDB keeps the queue on that browser and account, and the client retries with the same send ID after reconnect. Reopening the workspace still requires a working session check. Browser storage limits and clearing site data affect queued sends.

**Reminders and decisions.** Schedule a private reminder on a follow-up and jump back to its source message. The inbox shows due reminders, and configured browser push can notify you when Catch Up is closed. Group administrators can record decisions from message actions, and members can find them again in the group’s **Group decisions** summary.

**Catch-up digest.** Open Catch up in the inbox to see unread conversations and saved reading spots, private follow-ups due within seven days, open decisions assigned to you, and decisions marked in your groups during the last seven days. The digest loads on demand and shows up to 12 items per section.

**Decision ownership.** A group administrator can assign a decision to a current group member and set a calendar deadline. The assigned member can complete it with a shared outcome or reopen it. Removing a member clears their assignments and the original decision stays linked to the message.

**File sharing.** Catch Up supports private S3-compatible object storage as well as database-backed storage. The server checks upload ownership and conversation access before attaching or serving files, validates supported file types, and preserves existing database-backed attachments when switching storage providers. [Object storage setup](docs/DEPLOYMENT.md#4-private-object-storage-recommended-for-file-sharing)

**Moderation.** Server administrators can review reports at `/moderation`, download a reported attachment, dismiss a report, or remove a reported message. Resolution records the reviewer and timestamp. Ordinary members and group administrators cannot access the server-wide dashboard.

**Account recovery.** Configure the server’s transactional email provider to send verification and password reset links. Password reset revokes the account’s device sessions. [Email setup](docs/DEPLOYMENT.md#before-opening-registration)

**Conversation privacy.** Personal archive preserves shared message history. Blocking pauses direct sends, reactions, and typing in existing DMs; either person can still review their prior conversation. Group messages remain available to group members.

## Run locally

Use Node.js 26 and PostgreSQL 17. Run `docker compose up -d postgres` for a local database, or set `DATABASE_URL` to an existing PostgreSQL database. Copy [server/.env.example](server/.env.example) to `server/.env` and generate a JWT secret using the command in that file.

```bash
npm run install:all
npm --prefix server run prisma:generate
npm run db:migrate
```

Run `npm run dev:server` and `npm run dev:client` in separate terminals, then open <http://localhost:5173>. Vite proxies the API, uploads, and Socket.IO to port 5000 in development.

The PostgreSQL migrations create the schema and backfill sequence numbers for messages already in PostgreSQL. Any previous SQLite database file stays intact. Import SQLite records separately if you need that history.

## Interview demo

1. Create two accounts in separate browser profiles. Start a chat using the second account’s full @username. Try a partial handle first to see how the empty lookup behaves. Accept the direct message on the second account.
2. Use **Save as follow-up** from a message’s actions. Set a due date, review the item in **Due now**, then finish it in the inbox’s **Follow-ups** panel and use **Jump to message** to check the original context. Show the second account’s empty list in the same conversation.
3. Interrupt the recipient’s connection and send several messages. Show how the client retrieves missing sequence numbers from PostgreSQL on reconnect without creating duplicates.

Suggested résumé bullet

> Built a React and Socket.IO messaging app with exact-handle discovery, PostgreSQL-backed private follow-ups linked to messages, and retry-safe message delivery with reconnect recovery.

## Demo message delivery

Run `npm run demo:seed` while the development server is running. The script creates two local demo accounts, a private group called **Delivery demo**, and a welcome message. It prints temporary sign-in details.

1. Open the group in two browser sessions. In the recipient’s tab, set the network to **Offline** in DevTools. Wait for Catch Up’s **Reconnecting** banner.
2. Send a few messages from the other session. Restore the recipient’s connection and watch the missing messages appear once each.
3. Run the delivery integration tests to demonstrate acknowledgment loss, process restart, and concurrent retries. The restart test submits a message without requesting an acknowledgment, confirms the database commit, stops that Node process, and retries the same send against a new one.

## System design

```mermaid
flowchart LR
  Browser["React client"]
  Server["Express and Socket.IO"]
  Database[("PostgreSQL and stored attachments")]
  Files[("Optional persistent upload volume")]
  Browser <-->|"REST history and WebSocket events"| Server
  Server <-->|"Prisma transactions"| Database
  Server <-->|"Authorized attachments"| Files
```

- **Discover.** PostgreSQL uses an index on lowercased handles for whole-name lookup. The server filters blocks in both directions and limits presence updates to existing conversation members. Signup creates no room membership.
- **Follow up.** The server checks ownership and current membership on every read and mutation. Creation uses a client-generated UUID so retries reuse the same item. The source must belong to the same conversation. Deleting a message leaves the personal note usable without the link.
- **Send.** The client generates a retry key before displaying an optimistic message. The server checks membership and serializes sends for the conversation. It assigns a sequence and writes the message, attachment metadata, poll, and mentions in one transaction. A unique constraint on sender and client ID makes retries converge on the committed message. The server acknowledges after the commit.
- **Recover.** The active conversation checks history after reconnect, when the tab regains focus, and when a live message exposes a gap. It fetches every page after its last contiguous sequence up to a snapshot boundary. It merges history and live events by message ID. The latest history page also refreshes recent edits, deletions, reactions, and read state. Typing and presence stay ephemeral.
- **Remind.** Due reminders remain available in the inbox. With web push configured, a worker claims reminders in PostgreSQL, retries temporary failures with backoff, and reclaims unfinished work after its lease expires. Repeated pushes use the same notification tag.
- **Deploy.** The first release runs one Node instance. The database row lock serializes sends within each conversation, and different conversations can accept sends concurrently. Socket delivery and push are best effort. PostgreSQL supplies reconnect history if the process stops before broadcasting.

## Verify

Use a dedicated PostgreSQL test database for integration and browser tests. Set `DATABASE_URL` and `JWT_SECRET` in the test environment and apply migrations first.

```bash
npm --prefix server test
npm --prefix client run typecheck
npm --prefix client run build
npm --prefix client exec -- playwright install chromium
npm --prefix client run test:e2e
```

Browser tests exercise exact-handle discovery, group invitations, mobile replies, authorized uploads, private follow-ups, and reconnect recovery in the built app. To run it with installed Chrome, set `PLAYWRIGHT_CHANNEL=chrome`. To record the recipient’s view, set `HEARTH_DEMO_VIDEO` to an absolute `.webm` output path.

## Deployment

See the [deployment checklist](docs/DEPLOYMENT.md) for hosting, HTTPS, PostgreSQL, backups, persistent uploads, admin setup, and release checks.

## Validation

Every REST body/query/params and every Socket.io payload is parsed by the
shared Zod schemas before it reaches Prisma.
Parsing also normalizes: strings are trimmed, emails lower-cased, page limits
clamped, member ids de-duplicated, booleans parsed strictly (`"false"` is no
longer truthy), date cursors checked, and unknown keys dropped. Bad REST input
returns `400 { error, details }`; a rejected socket event acks `{ error }`
immediately instead of timing out.

## Socket events

`join_room` · `leave_room` · `send_message {channelId, content, clientId, attachment?}` → `receive_message` · `typing_start`/`typing_stop` →
`typing` · `mark_read` → `messages_read` · `presence:update` · `channel_created` → `channel:new` ·
`edit_message` → `message_updated` · `delete_message` → `message_deleted` · `toggle_reaction` → `reaction_updated`

## Uploads

`POST /api/uploads` (multipart `file`, max 10 MB; images, PDF, txt/md, zip) → `{ attachment: { url, name, mimeType, size } }`,
then attach the descriptor to `send_message`. Files are served from `/uploads` (also proxied by Vite in dev).

## Inbox API

- `GET /api/channels?limit=25` returns the newest page and a `nextCursor`. Pass that cursor with the same `view` and `q` to fetch older chats.
- `view` supports `all`, `dms`, `groups`, and `archived`. The app uses `attention=1` on its first inbox request to include a bounded set of recent message requests and saved reading spots.
- `GET /api/channels/:channelId` loads a single member-visible conversation for a direct link or live update. Calling `GET /api/channels` without pagination parameters still returns the full list for existing callers.

## Messages API

- `GET /api/messages/:channelId?afterSequence=10&throughSequence=50&limit=25` returns messages in sequence order and a `hasMoreAfter` flag. The latest history page returns the `latestSequence` for a bounded catch-up.
- `GET /api/messages/:channelId?limit=100&before=<ISO>` → `{ messages, hasMore }` — oldest-first page; `before` pages further back.
- `GET /api/messages/:channelId?around=<messageId>&limit=50` → `{ messages, hasMore, hasMoreAfter, anchorId }` — window centered on one message (search-result jumps).
- `GET /api/messages/search?q=…&channelId=&limit=` → `{ results, hasMore }` — searches message bodies across the caller's conversations (deleted messages excluded).
