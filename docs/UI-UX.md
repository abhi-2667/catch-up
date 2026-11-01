# hearth. — Complete UI/UX Reference

A full map of how every screen, surface, token and behavior in the client is built.
Written so a change request can be pinpointed to an exact file/class without reading the code first.

- Stack: **Vite + React 18 (JSX) + Tailwind v3** (`darkMode: "class"`), `react-router-dom v6`, `socket.io-client`, `react-markdown` (+ custom `remarkMentions` plugin), `emoji-picker-react` (code-split), `lucide-react` icons. **No CSS framework beyond Tailwind, no new deps.**
- Design language: a quiet charcoal-blue workspace. Dark-first: canvas `#0B0C10`, sidebar shell `#111218`, elevated panels `#191B24` on the signature blue-purple accent (`#5145E5`, hover `#6558F5`), compact density (9–13px type), 10–16px radii, minimal borders, Instagram-inspired Notes / profiles / requests, iMessage-inspired bubbles. (Redesign v2 — Oct 2026; values below are as-built.)
- Entry: `client/index.html` (`lang="en"`, `class="dark"` default, theme-color `#09090b`, Inter 400–700 from Google Fonts, PWA manifest + icons) → `client/src/main.jsx` (`initTheme()`, registers `/sw.js`, `<React.StrictMode>` → `AuthProvider` → `App`).

---

## 1. Theming

| File | Role |
|---|---|
| `client/src/lib/theme.js` | `hearth.theme` in localStorage. `initTheme()` at boot: **dark unless saved `light`** (toggles `.dark` on `<html>`). `setTheme(dark)` persists. |
| `client/tailwind.config.js` | Binds every token as `rgb(var(--x) / <alpha-value>)` so opacity modifiers work everywhere (`bg-accent/15` etc.). `darkMode: "class"`. |
| `client/src/index.css` | The two `:root` / `.dark` variable tables + all component classes below. |

### Color tokens

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--app` | `244 245 249` | `11 12 16` (#0B0C10) | Page/workspace background, message column |
| `--shell` | `255 255 255` | `17 18 24` (#111218) | Sidebar background, modals, header |
| `--panel` | `255 255 255` | `25 27 36` (#191B24) | Cards, bubbles, menus, popovers, inputs-on-shell |
| `--raised` | `241 242 247` | `30 32 44` | Inputs, subtle fills |
| `--hover` | `235 237 243` | `34 36 49` (#222431) | Hover fills (`bg-hover`) |
| `--line` | `226 229 238` | `43 45 58` (#2B2D3A) | Borders, rings |
| `--ink` | `24 26 35` | `245 246 250` (#F5F6FA) | Primary text (opacity variants everywhere) |
| `--muted` | `106 112 133` | `163 166 184` (#A3A6B8) | Secondary text |
| `--accent` | `81 69 229` (#5145E5) | same | Filled actions, my bubbles, badges |
| `--accent-hover` | `70 54 216` | `101 88 245` (#6558F5) | Filled-action hover |
| `--accent-text` | `68 54 199` | `166 168 250` | Accent-colored *text* on dark surfaces |
| `--accent-surface` | `236 234 250` | `33 31 67` (#211F43) | Selected rows/tabs, reply banner, pinned chip, unread banner |
| `--ok` | `14 159 110` | `54 214 160` (#36D6A0) | Presence dot, "typing…", online states |

Selection language is unified: **selected = `accent-surface` + hairline accent ring/inset**, hover = neutral `hover`. Amber survives only as the semantic alert hue (mention badge, drafts, offline, requests count, warnings).

Supporting hues used inline: `amber-400/500` (drafts, requests, warnings, muted state), `red-300/400/500` (danger, failures, deletes). Sun/dark switch lives in Settings → Profile and in the ⌘K palette ("Switch to light/dark mode"); palette flips dispatch a `hearth:theme` window event so other toggles stay in sync.

### Typography, radii, shadows, motion (tailwind.config.js)

- Font: **Inter** (sans = `Inter, ui-sans-serif, …`), feature settings `"cv11","ss01"`, antialiased. Type scale is intentionally small: 9–9.5px meta/labels, 10–11px secondary, 12–13px body, 15px chat names, 20px sidebar title, 26px hero lines.
- Keyframes (all `both`, ease-out): `bubble-in` (0.18s, rise 6px + scale .99), `fade-in` (0.2s), `slide-in-right` (0.22s, 24px — info drawer), `pop-in` (0.18s, scale .96 + 4px — every popup).
- Shadows: `bubble` (1px 2px rgba(16,24,40,.06), **removed in dark** via `dark:shadow-none`), `card`, `pop`, `float` (menus/modals), `lift`.
- Motion & shadows live only here; components reference `animate-*` / `shadow-*`.

### Component classes (`index.css @layer components`)

| Class | Definition |
|---|---|
| `.icon-btn` | 40×40 rounded-xl, muted icon, hover bg-hover, active scale .96 |
| `.icon-btn-sm` | 28×28 rounded-lg variant |
| `.btn-primary` | accent fill, min-h 40, rounded-xl, px-4 py-2.5, text-[13px] semibold, hover accent-hover + shadow-md, active scale .98 |
| `.btn-ghost` | hairline border ghost button, text-[13px] |
| `.field` | standard input: rounded-xl, border-line, bg-raised/60, px-3 py-2, text-[13px], focus ring-4 accent/10 |
| `.menu` / `.menu-item` | dropdown skin: rounded-2xl border shadow-float p-1.5 / rows px-2.5 py-2 text-[13px] |
| `.surface` | plain card face |

### Infrastructure CSS

- `.slim-scroll` — 6px translucent scrollbar (all scroll areas).
- `.notes-scroll` — scrollbar fully hidden (Notes rail stays swipeable).
- `.chat-bg` — messages area stays `--app` so content is the only texture.
- `.workspace` — `isolation`, full viewport, `overflow:hidden`; **`@supports (height:100dvh)` → `100dvh`** so the mobile keyboard doesn't cover the composer.
- `.message-bubble--mine` — literal accent fill (used by the send button too).
- `img` sizing, `::selection` (accent/28), global `:focus-visible` outline 2px accent/85, `.skeleton` pulse (1.4s).
- `.dark` **compat layer** remaps stray `zinc-*/indigo-*` utility classes onto the tokens (auth/settings, legacy surfaces).
- `@media (prefers-reduced-motion: reduce)` — every animation/transition collapsed to 0.01ms.
- `.avatar-tone-0…9` — 10 light/dark pastel pairs for initials avatars.
- `.md-bubble` — markdown typography inside bubbles: tight paragraphs (0.35rem gap), `code` 0.82em on 7–12% tint, `pre` zinc-950 block padded .6/.75 radius .7rem (dark adds white/8 border), underlined links, disc/decimal lists.

---

## 2. App shell, routing & data flow — `client/src/App.jsx`

- Top element: `h-screen w-full overflow-hidden supports-[height:100dvh]:h-[100dvh]` → `SocketProvider` → `BrowserRouter` → `Shell` on every route: `/c/:channelId`, `/u/:username` (profile deep link), `/settings`, `*`.
- Boot states in order: **loading skeleton** (accent logo tile + two text skeletons + 3 faux conversation rows + "Loading Hearth…" caption) → `AuthPage` if no user → `/settings` renders `SettingsModal page` + Toaster alone (with return-path memory: opens from `/c/:id` navigates back there) → the two-pane workspace.
- Layout: sidebar column `w-full md:w-[304px] lg:w-[336px] xl:w-[360px]`, hidden on mobile when a chat is open (`activeId ? "hidden md:block" : "block"`); chat pane takes the rest (`activeId ? "block" : "hidden md:block"`).
- State model: `channels` (sorted newest-activity-first), `users` directory, `presence` map, `messagesByChannel`, `typingByChannel`, `pageInfo {hasMore, hasMoreAfter}`, `unreadAnchor` (captured from `firstUnreadId` **before** mark-read wipes it), `blockedUsers`, overlay flags (`lightbox`, `profileUser`, `paletteOpen`, `noteEditorOpen`), `peopleRefreshKey` (bumped on every social-graph change so the People rail refetches).
- `openChannel(id)` = set active + `rememberRecent(id)` (feeds ⌘K Recents) + zero the unread/mentions badges + capture the unread anchor. Chat selection is a **navigation** (`/c/:id`), so Back/Forward and refresh restore it; unknown ids bounce to `/`.
- Global keys (window-level): **⌘/Ctrl+K** toggles the palette, **⌘/Ctrl+,** opens settings.
- Read receipts: opening a chat runs REST `markRead` (which itself broadcasts `messages_read` — no duplicate socket emit). Receiving a message in the open, non-mine case marks read immediately. The tab title becomes `(n) Hearth — Real-time Chat` with total unread.
- New DM / group: POST → refresh → join_room + emit `channel_created` (so members' lists update live) → navigate.
- Moderation: block/unblock (optimistic, directory resync), report message (toast). Groups: rename, set/remove image (image ≤10 MB), add/remove members (leaving removes you locally), invite policy, make/dismiss admin.

### Socket events (all wired inside `App`)

`receive_message` (deduped via `seenIdsRef` capped at 5000 → 2500; badge only for non-mine in non-active rooms; sound + hidden-tab Notification when enabled; clears that sender's typing; marks read if open) · `mention` (separate badge channel `mentions`; cuts through per-room mute that's the point) · `message:pin` (patches bubble chips + sidebar pin glyph) · `message_updated` / `message_deleted` / `reaction_updated` / `poll_updated` · `typing` (with a 5 s safety clear per user) · `messages_read` (stamps `isRead`/`readAt` on my messages + sidebar preview) · `presence:update` (merged — never erases note fields) · `channel:new/updated/removed` · `follow:updated` (toast for incoming, packaged people refresh) · `connect` (rejoin room + refetch everything missed offline).

`SocketContext.jsx`: one `io()` with `withCredentials` (auth via httpOnly session cookie); exposes `socket` + `connected`; auth-failure connect errors dispatch `hearth:unauthorized` → `AuthContext` drops to the login screen. `AuthContext` also catches any API 401 the same way.

### Reliable send lifecycle

Optimistic row (`pending`, `temp:{clientId}`) → `emitAck("send_message")` → ack replaces twin (`reconcileList`, `playSend`) / server rejection or socket-down flips to **failed** (toast "Message not delivered — tap Retry"). `Retry` re-emits with the same clientId (attachments, polls and reply quotes included); `Discard` removes it. Edits/deletes prefer socket ack, REST fallback offline. Poll votes/close go over REST; the server fans `poll_updated` to everyone including the sender.

### History windowing

`loadOlder/loadNewer` page 50 messages around a `(createdAt, id)` cursor (same-ms safe). Search-result jumps use an `around` window; the jump target is highlighted for 2.6 s. `loadBusyRef` prevents concurrent page fetches per channel.

---

## 3. Loading & Auth screens

- **Skeleton** (above) — only `bg-app` surfaces, no modals.
- **`AuthPage.jsx`** — centered card (`max-w-5xl rounded-[24px] border bg-shell shadow-card`, two columns ≥lg; right form, left brand panel with logo, 40px headline "A little closer…", a decorative faux chat card ≥900px height, emerald status line).
  - Log in / Sign up segmented control (`grid-cols-2` in a raised track, active = `bg-shell shadow-sm`).
  - Fields: username (signup only, ≥2 chars, ≤30), email, password (≥6, show/hide eye, 44px inputs, focus ring accent).
  - Inline `aria-live` validation line; server errors surface in a red `role="alert"` card.
  - **2FA step**: after a correct password the login API returns `requires2FA` + temp token → the form swaps to a shield icon, "A quick security check", a centered mono code input (`autoComplete="one-time-code"`, formatting strips non-alphanumerics, accepts 6-digit TOTP or 8-char backup codes), "← Back to login".
  - CTA: `.btn-primary` full-width with arrow; `Loader2` spinner while busy.

---

## 4. Sidebar — `client/src/components/Sidebar.jsx`

Vertical stack (from top), all values current:

1. **Top bar** — one `h-14` row (`px-4 gap-2`, `border-b border-line/60`) replacing the old stacked brand + account rows: 32px accent logo tile (`MessageCircleHeart 17`), wordmark `text-[15.5px] font-bold tracking-[-0.03em]` → `hearth.` (final dot `text-accent-text`) over a `text-[10.5px]` handle line (`@username`; **amber** "Reconnecting…" when the socket drops); avatar button (size **34**, `online={connected}`) opens the account popup `.menu w-60` anchored `right-0` (identity block, **Settings**, **Log out** red); then mark-all-read `icon-btn h-8 w-8` (`CheckCheck 15`, only when unread > 0), the accent **new-chat** button (`h-8 w-8 rounded-[10px]`, `MessageSquarePlus 16`) and the **Settings** `icon-btn h-8 w-8`.
2. **Search** — wrapper `px-4 pt-3`: `h-9` rounded-[11px] field on `bg-panel`: `Search 14`, placeholder "Search chats, people, messages", clear ✕ only when query present, focus ring `ring-2 accent/15`. *(The old Ctrl-K hint chip was removed; the shortcut itself is global.)*
3. **Notes rail** — see §5 (borderless now — chrome gets a single bottom border under the tabs).
4. **Segmented filters** — wrapper `px-4 pt-2 pb-2.5 border-b border-line/60` (the one rule that separates ALL chrome from the list): All / Direct / Groups, `grid-cols-3 gap-1 rounded-[12px] bg-raised/70 p-1`, tabs `h-8 rounded-[9px] text-[11.5px]`, **active = `bg-accent-surface` + inset 1px `accent/0.22` ring** (no white blocks). Badges are **unread-driven** — a tab shows a solid accent pill (`bg-accent text-white`, 99+ capped) only when its segment has unread messages (All = non-request DMs+groups; Direct = DMs; Groups = group rooms); with nothing unread the tab is just the label.
5. **Global message search results** (while query ≥2 chars, server search, debounced 250ms, top 15) — `max-h-[38%]` list under a "MESSAGES" caption; rows (avatar 32) with conversation name, `timeAgo`, snippet with the term highlighted (`mark bg-accent/25`); click **jumps** to the anchored window + highlight.
6. **Archived toggle** — appears only when archives exist; swaps the whole list for the archived section.
7. **Conversation list** — `flex-1 min-h-0 space-y-0.5 px-2 pt-2 pb-3` (role=list)
   - **Message requests card** (hidden on the Groups tab): neutral card (`border-line/80 bg-panel/50`, rounded-[12px]), amber glyph tile (`h-5 w-5 bg-amber-500/15` around `Inbox 11`) + amber count chip, compact rows (avatar 30, hover neutral), footnote explaining seen-on-open.
   - **Rows** (rounded-[11px], `py-2 pl-3 pr-3`): avatar **40** (`ChannelAvatar` for groups); active row = `bg-accent-surface` + 2px accent bar on the left edge (no inset ring); **unread rows get a 6px accent dot** at the left edge (`shadow` halo, hidden once active); idle hover `bg-hover/60`; name `text-[13px]` (semibold when active/unread) with 11px mute/pin glyphs; right stamp = `Draft` (amber, tiny caps) or `listStamp` (time today → "Yesterday" → weekday → date); second line `text-[12px]`: typing (`text-ok`), my last message with Check/CheckCheck receipt, or preview (`📊` for polls, "Photo", filename, "This message was deleted."); unread badge `min-w-[19px]` accent (amber with `@n` when it mentions you).
   - **People you may know** — `PeopleRail` (from `NotesRail.jsx`), pinned to the *end* of the list on the All tab without a query: `w-[88px]` cards, avatar **42**, rel line ("Follows you", "n mutual", @handle), accent Follow/"Request" chip + 21px message button; optimistic follow states; refetched whenever `peopleRefreshKey` changes.
   - **Empty state** — 44px accent-tinted tile (`bg-accent-surface ring-accent/15`), "No conversations yet" (13px semibold), CTA button when not filtered.
8. **New-conversation modal** (`showNew`) — `z-40` dimmed backdrop; `max-w-[420px] max-h-[86vh]` rounded-[18px] panel: incoming **follow requests** (accept/decline chips on `accent-surface/70`), people search (`h-9` field, debounced server search or "People you may know" default), suggestion rows (avatar 32, online pill or last-seen), then a **Group room** composer (name field + Create, member chips, tap-people toggles). Clicking a person starts a DM. Esc/backdrop closes; search auto-focuses.
9. **Row context menu** (right-click any row) — fixed `.menu w-56` clamped into the viewport: Mark as read (when unread), Mute/unmute notifications, Archive/unarchive, **Delete conversation** (DMs only, red). Backdrop + Esc close.

Sidebar-relative times re-render on a shared 30 s tick.

---

## 5. Notes rail — `client/src/components/NotesRail.jsx` (exact geometry)

Compact strip under the search field, capped so conversations stay dominant; horizontally swipeable (`notes-scroll`, `snap-x`), one **92px column** per note.

- **Column layout** — `flex flex-col items-center gap-1 shrink-0 snap-start`; strip aligns `items-end` so columns bottom-align without pushing avatars down. **Your** column is `w-[92px]`; **friends'** are narrower at `w-[78px]` (label follows the column width).
- **Header** — "NOTES" `text-[9.5px] font-semibold uppercase tracking-[0.13em]` + `Sparkles 10` accent glyph. No separate "+" button — the avatar badge and your bubble are the add/edit affordances.
- **Bubble** — `rounded-[13px] px-2 py-1 text-[10.5px] font-medium leading-[1.3]`, **line-clamp-3** so a full note (max 22 chars) stays readable in the narrower box; your bubble `min-h-[38px] w-[86px]`, friends' slimmer `min-h-[30px] w-[74px]`; connected to the avatar by a 7px rotated-square tail (`-bottom-[3px]`).
  - **Your note**: filled `bg-accent-surface ring-1 ring-accent/25` (or dashed "Add a note" placeholder); opens `NoteEditor`.
  - **Friend notes**: `bg-panel ring-1 ring-line/80`, hover `bg-hover`.
- **Avatar** — yours **42** with `ring-2 ring-accent/30 ring-offset-2 ring-offset-shell` when a note is live (18px accent corner badge: `Pencil 9` edit / `Plus 11` add); friends' **36** (presence dot). Presence dot scale is handled inside `Avatar`.
- **Label** — `Your note` / username: single line, `w-[92px] truncate text-center text-[9.5px] font-semibold`.
- Clicking a friend's note bubble opens their DM (existing channel or new). Note text max **22 chars** (`NOTE_TEXT_MAX`), expiry rules from `lib/note.js`.

---

## 6. ChatView — `client/src/components/ChatView.jsx`

Three zones + overlays; whole pane is a **drag-drop target** (overlay: dashed accent card "Drop to attach", routes the file into the composer via `useImperativeHandle`).

### Empty state (no channel selected, ≥md)
Centered, deliberately small: rotated accent-tinted backdrop square + **52px** panel tile (`MessagesSquare 22`) + **20px** sparkle badge; eyebrow "A LITTLE CLOSER, EVERY DAY" (9.5px caps, accent), headline "Good conversations start here." (**20px**, tight tracking), muted one-liner, `.btn-primary` "Find a conversation" (opens the palette), hint "or choose a chat from the sidebar".

### Header (`min-h-[58px]`, solid `bg-shell`, border-b)
Back arrow (mobile only · `onBack` = home route) · avatar **40** (`online` for DM peers) · clickable name block (`text-[14px]` semibold) whose subtitle swaps: **typename…** (accent, while anyone types) → "Active now"/"Active 5m ago"/"Offline" (DM; `text-ok` when online) → "N members" (groups). Offline chip (amber pill, ≥sm). Right cluster (all icon-btn **h-9 w-9**, icons 16): **shared media** (`Images`), **search-in-chat** toggle, **info drawer** toggle — open ones get `bg-accent-surface text-accent-text ring-accent/25`.

### In-chat search bar (`h-11`, under header)
Debounced (250ms) **whole-conversation** server search (limit 50, oldest-first). UI: input + `x/y+` counter + prev/next chevrons (Enter also steps; Enter/ShiftEnter set direction) + close. Matches work on the *loaded window* only — matches inside it get ring highlights (`ring-1 accent/40`, active `ring-2` offset), off-screen hits pull a window around themselves via the jump loader.

### Offline handling
Mobile: full-width amber banner "Reconnecting — messages send when you're back online."; desktop: amber chip in the header; composer disabled with "Reconnecting…" placeholder.

### Message request bar (replaces composer until accepted / declined)
Amber inbox tile + "Message request" copy + **Accept** (primary) / **Decline** (ghost).

### Info drawer (all breakpoints)
Overlay `z-30`, right `aside` `max-w-[320px]`, `bg-shell`, `shadow-float`, `slide-in-right` animation; Esc/backdrop close. Sections top→bottom:
1. Identity card — ChannelAvatar 44 (+ **camera badge** to change/remove room image when you moderate) or Avatar 44; name; subtitle.
2. **Mute notifications** row (amber when muted, right status "On/Off").
3. **Archive** row ("Hidden/Shown").
4. **Pinned · n** — fetched on open and live-refreshed on `message:pin`: rows (avatar 26, sender, timeAgo, snippet) that jump to the message.
5. **Reports** (moderated groups only) — report cards with snippet + reporter, **Delete message** / **Dismiss**.
6. **Members · n** (groups) — rename button + inline form; member rows (avatar 30, presence dot, name, amber 👑 admin badge, "you"); admin-only hover actions: `ShieldCheck` promote/demote, ✕ remove.
7. **Who can add members** — segmented Everyone/Admins-only (admin gated).
8. **Add members** — expanding panel with candidate search, avatar rows + Add buttons, Done.
9. **Leave group** (red, full-width).
10. Markdown cheat card pinned to the bottom (`**bold**`, `*italic*`, `` `code` ``).

Shared errors render as a red card at the bottom.

### Shared-media modal (`z-[95]`)
`max-w-2xl max-h-[85vh]` panel; photo grid `grid-cols-3 sm:grid-cols-4` (aspect-square, cover, hover zoom + accent ring) opening the Lightbox; file list with sender/time, jump link, download.

---

## 7. MessageList — `client/src/components/MessageList.jsx`

- **Viewport**: scroller `slim-scroll h-full overflow-y-auto px-3 py-4 sm:px-6` carries the attribute **`data-chat-scroll`** (the bubble toolbar navigates to it via `closest()`). Content column: `mx-auto w-full max-w-[920px]`.
- ⚠️ **Invariant: no `space-y-*` ever on this column.** Each row owns its margin — new thread `mt-3`, grouped `mt-1`, first `first:mt-0` (Tailwind sibling selectors beat per-child margins otherwise).
- **Grouping**: same sender within **3 minutes**, same day, not deleted (and not after a day divider). Equally: `showSender` (names) only for groups.
- **Day dividers**: hairlines `bg-line/50` + pill (`bg-panel/50` border, 9px caps) → Today / Yesterday / "Wed, Oct 23".
- **Unread anchor**: an inline "NEW MESSAGES" rule (accent hairlines, 9px caps) inserted above the first unread message; plus a dismissible **banner** at the top of the list ("↑ N unread messages", accent card) that scrolls the anchor to center.
- **Paging**: "Load earlier messages" / "Load newer messages" pill buttons at the top/bottom (spinner pill while in flight); scrolling within 60px of the top auto-fetches older. When a page prepends, `scrollTop` is compensated by the height delta so the viewport doesn't slide (the classic chat-jump fix).
- **Scroll behavior**:
  - `stuck` = farther than 120px from the bottom; `farFromBottom` = >480px.
  - Arrivals while scrolled up only bump the **"N new messages" pill** (accent, bottom-center, `pop-in`); your own sends always snap to bottom; other people's messages follow only if you were stuck near the bottom; a typing indicator nudges you down once if you're not stuck.
  - **"Latest" pill** (neutral ring style) appears when you're simply far from the bottom; the accent variant counts unseen arrivals; both scroll to bottom and retire. Pill shows only when `stuck && (newCount > 0 || farFromBottom)`.
- **Skeleton/pulse pills** for both directions while loading.
- **Typing row**: left bubble with three 6px bounce dots (130ms stagger) + "name and name… typing…" (10.5px).
- **ReadFooter** (extra component): right-aligned "Seen <TimeAgo>" under the list when **all** of my delivered messages are read.
- Rows are keyed `msg-<id>` (scroll anchors for jumps/highlights), `scroll-mt-16`, and highlight as: search match `ring-1 ring-accent/40`, active match `ring-2 ring-accent` with offset — both via a `rounded-2xl` wrapper so the ring is pill-shaped.
- Empty conversation: neutral centered tile + "No messages yet / Say hello…" copy.

---

## 8. MessageBubble — `client/src/components/MessageBubble.jsx`

The single most detailed component; desktop hover/focus toolbar + mobile tap-pill menu + info modal live inside it.

### Bubble body
- Row: `flex justify-start|justify-end animate-bubble-in`; enter/focus on the row drives the toolbar position (`onMouseEnter` / `onFocusCapture` → `placeToolbar`).
- Bubble: `relative max-w-[86%] sm:max-w-[70%] rounded-2xl px-3.5 py-2 text-[13px] leading-[1.5]`
  - mine: `bg-accent text-white` + `rounded-br-[6px]` + soft accent glow (`shadow-[0_2px_12px_-2px_rgba(81,69,229,0.35)]`); theirs: `bg-panel ring-1 ring-line/50` + `rounded-bl-[6px]`; `opacity-70` while pending; red ring when failed.
  - **bare mode** (iMessage-style): image-only messages (image + no caption/poll/reply/pin/name line) collapse to `p-1` with a `px-2.5` meta row.
- **Deleted**: dashed-border ghost "This message was deleted." (Trash glyph).
- **Sender name** (groups): hash-stable color from a 7-classé palette (`text-{indigo,emerald,amber,pink,sky,purple,orange}-600/400`), click opens the profile card.
- **Reply quote**: left-accented strip inside the bubble (white-tinted on mine); shows quoted sender + snippet (or "Message deleted"/"Attachment"); click jumps to the original.

### Media
- **Images**: cached natural sizes in a module `imgMeta` Map (re-measure-proof across the constant re-renders of a live list). Caps: `IMG_MAX_W = 360`, `IMG_MAX_H = 300` — the box is `min(360px wide, 300px tall at its ratio, natural width)`, rendered with an exact `aspectRatio` style; **never upscaled, never cropped**, never dominates the column. Until dimensions are known: `max-h-[min(45vh,320px)]`. Click → **Lightbox**. `loading="lazy" decoding="async"`.
- **Files**: accent/panel tile card — 40px `FileText` square, name (12px, truncate), formatted size; whole card is a download link.

### Rich content
- **Text** through `react-markdown` + `remarkMentions`: mentions become chips (own name highlighted, "you were mentioned" tooltip); external links underlined, `target=_blank`; code/pre styling from `.md-bubble`.
- **PollCard** (inside the bubble, `min-w-[220px]`): question + options where each option row carries a live fill bar (`width: pct%`, 500ms transition); Check + highlight on your choice; footer "N votes · you voted/tap to vote · closed" with 🔒 when closed; creator or a moderator can Close / Reopen. Voting over REST, bars refresh live.

### Reactions
- Quick set `❤️ 👍 😂 😮 😢 🙏`.
- **One chip per bubble** straddling the bottom edge (`-bottom-2.5`, right for mine, left for others): shows *your* emoji if you reacted, else the top emoji + count. Opens the **who-reacted menu** (`w-56`, grouped rows emoji + count + names + ✓ on yours; tap again to remove; closes on outside/Esc or when reactions vanish).

### Meta & failures
- Meta row (9.5px): timestamp (tabular) · "edited" · spinner "sending" · mine receipt `Check` (sent) / `CheckCheck` (read).
- Failed: "Not delivered" strip with red **Retry** and ghost **Discard** (retryable content: text, attachments, polls, quotes).

### Desktop toolbar (`canAct = !editing && !pending && !failed`)
- Anchored panel: `absolute` `-top-9` (or `top-full mt-1.5` when the bubble would clip — placement computed from the gap to the `[data-chat-scroll]` scroller), `hidden md:group-hover:flex md:group-focus-within:flex` (never on touch), `bg-panel/95 border rounded-xl p-0.5 shadow-float`.
- Contents: 5 quick reactions · `SmilePlus` full picker (lazy 300×370) · **Reply** · **Copy text** (if text) · **Pin/Unpin** (canPin: either DM side, group admins) · **Report** (others' messages) · divider · **Info** (opens the read-by/delivered-to modal) · **Edit** (only your text messages, not polls) · **Delete** (mine or moderator).

### Mobile menu
- A **`...` pill opposite the reaction chip** (`h-6 w-6` circle, `md:hidden`), opening the same actions as a `w-44` menu: 6-emoji grid, More reactions, Reply, Copy, Pin, Edit/Info (mine), Delete (mine/moderator), Report + Close (others'), full emoji picker 300×370.

### Message info modal (`z-50`)
"Read by · n" (names + times) and "Delivered to · n" lists for your own messages (skeleton/exception states included).

Shared helpers exported here: `formatTime`, `listStamp`, `timeAgo`, `lastSeenText`, `TimeAgo` (see §12).

---

## 9. Composer — `client/src/components/MessageInput.jsx`

Wrap: `px-3 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-2.5 sm:px-6 sm:pt-3`, content `max-w-[920px]`.

- **Shell**: `flex items-end gap-1 rounded-[18px] border bg-panel p-1.5 sm:p-2 shadow-card` + focus ring (`ring-4 ring-accent/10`).
- **Buttons** (`h-10 w-10 sm:h-9 sm:w-9 rounded-xl`): 📎 attach · 📊 poll toggle (accent tint when open) · 😊 emoji toggle (accent tint when open) · **send** (accent disc, `SendHorizonal 18`; spinner while uploading; muted grey when empty).
- **Textarea**: `min-h-[36px] max-h-[140px] px-1.5 py-2`, auto-grows to 140px cap; **16px** font on mobile → 14px ≥sm (prevents iOS zoom); `placeholder="Write a message…"`, `Enter` sends / `Shift+Enter` newline (IME-safe); maxLength 2000.
- **Char counter** — appears at ≤200 remaining; red ≤20, amber ≤100 (`aria-live="polite"`).

*(No hint line — the composer keeps only the input surface and controls; the explanatory "Enter to send / Markdown supported" strip was removed in the redesign. The shortcuts still work and the input's `title` carries the hint for pointer users.)*

### States & popovers (both anchored `bottom-[64px] sm:bottom-[84px]`)
- **Emoji picker**: code-split `emoji-picker-react`, 320×360, `pop-in`.
- **@mention typeahead**: triggers on `(^|[\s(])@word` before the caret; lists up to 6 members (not you); ↑↓ navigate, Enter/Tab insert `@name ` at the caret, Esc dismiss; footer legend.
- **Reply banner**: left-accent card "Replying to X" + ✕ to cancel; the pending message carries `replyTo`.
- **File preview card**: image thumbnail (object URL) or file tile, name + size or "Uploading…", ✕ remove; validation — images/PDF/txt/md/zip, ≤ **10 MB**; inline error card. Files also arrive by **paste** (screenshot → stage) and by **drag-drop** (ChatView → `stageFile`).
- **Poll composer**: accent-tinted card; question (≤200) + 2–6 options (≤100, unique, required); "Add option"; Enter builds / Esc cancels; validation hint; "Start poll" button.
- **Drafts**: text stashed per channel in a module Map; restored/unstash across switches and remounts, deleted on send; the sidebar reads `getDraft()` to badge "Draft".
- **Typing signals**: `typing_start` on first char, `typing_stop` after 1.4s idle, on send, or on clear.
- **Send**: `api.upload` first (if attachment) → optimistic pending row → acked emit; acks/failures handled in App (§2).

---

## 10. Overlays

| Overlay | File | Facts |
|---|---|---|
| **Lightbox** | `Lightbox.jsx` | `z-[100] bg-black/95`; click-outside/Esc/X close; image `max-h-[85vh] object-contain`; caption row with name, formatted size, **download-original** button. |
| **⌘K Command palette** | `CommandPalette.jsx` | `z-[60]`, top-anchored (`pt-[12vh]`), `max-w-lg` panel. Input ("Jump to a chat, find a person, search messages…") + `esc` kbd. **Browse mode**: recent (localStorage `hearth.palette.recent`, ≤5) → Commands → 12 conversations → 6 people (online first). **Search mode**: one ranked flat list (≤25) — token scoring (prefix > word-boundary > mid-word > loose subsequence), every query token required in every field, message hits penalized +50; ties → shorter label. Sections Recent/Commands/Conversations/People/Messages with 9px caps headers; message rows (server, debounced, ≤8) jump with an anchored window; commands include settings, mark-all-read, theme toggle, copy-chat-link, mute/archive current chat, log out. Rows: 16px icon, highlighted label (`Highlight`, accent), subline, amber/@mention-style badges, online dot, hints. Keyboard: ↑↓/Home/End/Enter + global Esc; footer legend + `i/N` counter. |
| **User profile card** | `UserProfileCard.jsx` | `z-50`, `max-w-[340px]` centered card: Avatar 76 (ring), username (+🔒 when private), presence (server masks it for private strangers), stats strip (Followers / Following / Mutuals), shared-rooms line, **incoming follow request** card (Accept/Decline), Follow-state button (Follow/Request → Requested → Following) + **Message** button (closes + starts DM), share `/u/:username` link, block/unblock ghost row (hidden for self). Opened from bubbles, search results, and the `/u/:handle` deep link. |
| **Note editor** | `NoteEditor.jsx` | `z-[95]`, `max-w-[360px]` panel; header ✕ / "Your note" / **Share|Done**; body: live mini speech-bubble preview, quick-emoji button (lazy picker), 22-char text field, "clear after" chips (never / 30m / 1h / 4h / end of today); trash row clears the note. Saves via `updateMe({statusEmoji, statusText, statusClearAt})`. |
| **Settings** | `SettingsModal.jsx` | One component, two skins: **full page** (when at `/settings` — back button + `max-w-3xl` card) or **modal** (`z-[90]`, `max-w-xl max-h-[85vh]`, used by openSettings elsewhere). Tab bar: Profile / Notifications / Privacy / Security. <br>· **Profile**: identity card (Avatar 64, email, connected pill), photo upload/remove (≤10 MB), message-sounds + appearance toggles, `/u/…` link copy, blocked-users list with Unblock, Log out. <br>· **Notifications**: browser-notification switch driving `lib/push.js` (permission + VAPID subscribe + `hearth.notify` flag), unsupported/denied states explained. <br>· **Privacy**: private-account switch (hides presence/last-seen/note from non-followers; messages still arrive as requests). <br>· **Security**: signed-in devices list (device-label from UA, "This device" chip, revoke / revoke-others), password change (3 fields; signs other devices out), **2FA**: setup with password → QR + secret → verify → one-time backup-codes grid → enabled state with code-or-password disable. |
| **Message info** | inside `MessageBubble.jsx` | `z-50`, read-by/delivered-to lists, skeleton/error states. |
| **Toasts** | `Toaster.jsx` + `lib/toast.js` | `toast(msg, kind)` dispatches `hearth:toast`; Toaster stacks ≤3 (`z-[100]`, bottom-center), icons per kind (✓/!/i), auto-dismiss 2.6 s, `role="status"`. |

---

## 11. Shared components

- **`Avatar.jsx`** — `size` in px (`minWidth/Height` locks it), `ringClass` passthrough, photo if `avatarUrl` else **initials** (first two letters of the username, uppercase) on one of **10 hash-stable pastel tones** (`.avatar-tone-N`, light/dark pairs), font-size `max(10, size*0.34)`; optional presence dot: `max(9, size*0.28)` circle with `border-2 border-shell`, `bg-ok` online / `bg-muted/60` offline, tooltips.
- **`ChannelAvatar.jsx`** — group face: image or accent-hash **#** tile (`bg-accent/10 text-accent-text ring-1 ring-accent/20`); `rounded-2xl ≥40px` else `rounded-lg`; `tileClass` override for active rows.
- **`NoteChip.jsx`** — inline amber sticky-note pill for a user's note (two sizes); renders nothing when the note is inactive; clickable for "your note" surfaces.
- **`PollCard.jsx`** — described in §8.

---

## 12. Small `lib/` layer

- **`note.js`** — `NOTE_TEXT_MAX 22`, `activeNote()` (emoji+text, expiry honored), "clear after" presets, presets ↔ deadline mapping.
- **`mentions.js`** — `MENTION_TOKEN_RE`; `remarkMentions` text-node rewriter → `mention:@name` links (word-boundary guarding so emails stay untouched; code spans natural skip).
- **`sound.js`** — `hearth.muted`; tiny WebAudio blips (send 620→880 Hz, receive 520→660 Hz), no assets.
- **`toast.js`** — event-bus toast (see Toaster).
- **`push.js`** — one notification concept, two surfaces: in-tab sound/notification when allowed + Web-Push via `/sw.js`; single `hearth.notify` flag.
- **`theme.js`** — §1.
- **`emitAck.js`** — promise-wrapped socket emit + `makeClientId()`.
- **`AuthContext.jsx` / `SocketContext.jsx`** — §2.

---

## 13. Keyboard shortcuts (complete list)

| Key | Action |
|---|---|
| ⌘/Ctrl + K | Toggle command palette (anywhere) |
| ⌘/Ctrl + , | Open settings |
| Enter | Send message (≤sm composer too) |
| Shift + Enter | New line |
| ↑ / ↓ · Enter/Tab · Esc | Navigate/insert/dismiss @mention list — arrows also drive the palette list |
| Home / End | Palette selection jump |
| Esc | Close: palette, modals (note, profile, settings, info, media, lightbox), new-chat modal, context/profile menus, search bar, info drawer, in-place message edit |
| Enter / Shift+Enter | Next / previous in-chat search match |
| Click a bubble with keyboard = hover | Toolbar appears via `group-focus-within` |

---

## 14. Z-index map (single source of truth)

| z | Owner |
|---|---|
| 0–10 | scrapers behind popovers; bubble toolbar (`z-10`); reaction chip `z-20`; reaction/pickers/menu `z-30`; composer popovers `z-30`; info drawer `z-30` |
| 40 | profile-menu & context-menu backdrops, new-chat modal backdrop (menus at **50**) |
| 50 | account menu, context menu, user profile card, message-info modal |
| 60 | command palette |
| 90 | settings modal |
| 95 | note editor, shared-media modal |
| 100 | lightbox, toaster |

---

## 15. Accessibility

- Semantics: `role="list/listitem"` (sidebar), `listbox/option` (palette, mentions), `menu/menuitem` (row menu, who-reacted, mobile actions), `tablist/tab` (filters, settings), `toolbar` (bubble actions), `dialog + aria-modal` (every modal), `switch` (toggles), `status` (toasts), `aria-live` (char counter), `aria-selected/expanded/current/activedescendant` wiring throughout.
- Focus: global `:focus-visible` accent outline; toolbar appears on `group-focus-within` (not mouse-only); menus are reachable and Esc-closable; palette trapslisting order + `scrollIntoView(nearest)` on arrow.
- Reduced motion: all animation/transition collapsed under `prefers-reduced-motion`.
- Contrast is served by tokens (ink/muted/accent-text) rather than ad-hoc colors; min touch sizes maintained on pills/badges.

---

## 16. Performance decisions

- **Code splits**: `emoji-picker-react` (imported lazily in composer, bubble pickers, note editor) and `qrcode` (2FA setup only).
- **TimeAgo** uses `useSyncExternalStore` over **one shared 30s clock** for every bubble (previously dozens of intervals).
- **imgMeta** caches image natural sizes once per URL so acks/receipts re-renders can't reflow media.
- Repeat-render list reconciliation is idempotent (`dedupeMessages` + `reconcileList`); duplicate-delivery side effects suppressed via `seenIdsRef`.
- History pages are 50-message windows with height-compensated prepends; recaps/resyncs reuse the retry states.
- Send/typing paths avoid re-render storms via refs (`valueRef`, `typingOn`).

---

## 17. "Where to change what" — file map

| I want to change… | File(s) |
|---|---|
| Colors, alpha variants, zinc/indigo legacy mapping | `client/src/index.css` (token tables) + `client/tailwind.config.js` |
| Buttons/inputs/menu skin, skeleton, markdown type | `client/src/index.css` |
| Motion, shadows, breakpoint-independent dims | `client/tailwind.config.js` |
| Routing, sockets, receipts, paging, marks, moderation, title badge | `client/src/App.jsx` |
| Sidebar frame, account row, search, filters, rows, requests card, context menu, new-chat modal | `client/src/components/Sidebar.jsx` |
| Notes rail (sizes, bubbles, avatars, labels) + People rail | `client/src/components/NotesRail.jsx` |
| Chat header, banners, request bar, info drawer, shared media, empty state, drop zone | `client/src/components/ChatView.jsx` |
| List grouping, dividers, unread anchor, pills, autoscroll, ReadFooter, typing bubble | `client/src/components/MessageList.jsx` |
| Bubble geometry/colors, images caps (`IMG_MAX_W/H`), mentions chips, toolbar, mobile menu, reactions, receipts, info modal | `client/src/components/MessageBubble.jsx` |
| Composer shell, popovers, drafts, poll composer, typing, file rules | `client/src/components/MessageInput.jsx` |
| Avatar/ChannelAvatar/NoteChip/PollCard specifics | respective files |
| Palette contents/ranking/keys | `client/src/components/CommandPalette.jsx` |
| Settings tabs content | `client/src/components/SettingsModal.jsx` |
| Note grammar/expiry | `client/src/lib/note.js` |
| Sounds, toasts, push, theme | `client/src/lib/*.js` |

### Engineering invariants (don't break these)
1. **No `space-y-*` in `MessageList`'s message column** — per-row `mt-*` owns spacing (the Tailwind sibling selector beats child margins).
2. The scroller keeps `data-chat-scroll`; `MessageBubble.placeToolbar` finds it with `closest()`.
3. Image caps live as `IMG_MAX_W`/`IMG_MAX_H` constants + the `imgMeta` cache at the top of `MessageBubble.jsx` — keep the aspect-ratio sizing approach (no cropping, no upscaling).
4. Read-receipt flows go through REST `markRead`/`readAll` only (they broadcast themselves); no extra socket emits.
5. Tokens (`bg-panel`, `text-muted`, …) beat raw `zinc-*`/`indigo-*` classes in new code.
6. `dvh` rule keeps the composer above the mobile keyboard — don't replace `.workspace` sizing.
7. `openChannel` must zero badges *and* capture the unread anchor before `markRead`.

---

*Generated from the working tree — reflects the as-built redesign (v2): new charcoal-blue token system with the preserved `#5145E5` accent, compact sidebar shell (304/336/360), accent-surface selection language, tightened Notes rail (92px columns / 86×38 bubbles / 42px avatars), slimmer chat header + restrained empty state, hint-free composer. Source of truth is always the code; this doc explains intent + exact values.*
