import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  AtSign,
  CheckCheck,
  Hash,
  Link2,
  LogOut,
  MessageSquare,
  Moon,
  Search,
  Settings,
  Sun,
  UserRound,
  Volume2,
  VolumeX,
} from "lucide-react";
import { isDark, setTheme } from "../lib/theme.js";
import { useAuth } from "../context/AuthContext.jsx";
import { api } from "../api.js";
import { toast } from "../lib/toast.js";
import { useFocusTrap } from "../lib/focusTrap.js";
import { listStamp } from "./MessageBubble.jsx";

// ---- recents -------------------------------------------------------------
// App's openChannel calls rememberRecent() on every chat open (sidebar
// clicks, palette jumps, deep links alike), so this list reflects what the
// user actually visits — not just what has the newest message.
const RECENT_KEY = "hearth.palette.recent";
export function rememberRecent(channelId) {
  if (!channelId) return;
  try {
    const cur = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    const next = [channelId, ...(Array.isArray(cur) ? cur : [])].filter((id, i, a) => a.indexOf(id) === i).slice(0, 8);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* private mode / quota — recents are a nicety, never fatal */
  }
}
function loadRecent() {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

// ---- matching ------------------------------------------------------------
function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Score ONE token against text — lower is better:
//   0        exact prefix ("des" → "design")
//   2·pos    word-start hit ("app" → "team app")
//   2·pos+1  mid-word hit    ("app" → "mapping")
//   1000+Δ   loose subsequence, penalised by how far it stretches
// null = no match at all.
function tokenScore(tok, text) {
  const t = text.toLowerCase();
  const pos = t.indexOf(tok);
  if (pos !== -1) {
    if (pos === 0) return 0;
    const boundary = /[\s/_.\-#@(,]/.test(t[pos - 1]);
    return pos * 2 + (boundary ? 0 : 1);
  }
  let i = t.indexOf(tok[0]);
  if (i === -1) return null;
  let last = i;
  for (const ch of tok.slice(1)) {
    const j = t.indexOf(ch, last + 1);
    if (j === -1) return null;
    last = j;
  }
  return 1000 + (last - i + 1 - tok.length);
}

// Every token must land somewhere (across the concatenated fields);
// scores add up so multi-word queries ("gen alc") rank sensible hits first.
function matchScore(tokens, ...fields) {
  const text = fields.filter(Boolean).join(" ").toLowerCase();
  let total = 0;
  for (const tok of tokens) {
    const s = tokenScore(tok, text);
    if (s === null) return null;
    total += s;
  }
  return total;
}

// Highlight each query token's first occurrence (case-insensitive).
function Highlight({ text, tokens }) {
  const str = String(text ?? "");
  if (!tokens?.length || !str) return <>{str}</>;
  const re = new RegExp(`(${tokens.map(escapeRe).join("|")})`, "ig");
  const parts = str.split(re);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded-[3px] bg-transparent font-semibold text-accent-text">
            {p}
          </mark>
        ) : (
          <span key={i}>{p}</span>
        )
      )}
    </>
  );
}

const kbdClass =
  "rounded-md border border-line/80 bg-raised/80 px-1.5 py-0.5 text-[9.5px] font-bold text-muted shadow-xs";

// Cmd/Ctrl+K palette: jump to a recent/open chat, find a person, search
// message text, run commands. Fully keyboard-driven — ↑↓ + Enter + Esc.
export default function CommandPalette({
  open,
  onClose,
  channels,
  users,
  active = null,
  presence = {},
  onJump,
  onNewDM,
  onMarkAllRead,
  onJumpToMessage,
  onToggleMute,
  onToggleArchive,
  onOpenSettings,
}) {
  const { logout } = useAuth();
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const [themeTick, setThemeTick] = useState(0); // re-read isDark() after flips
  const [recentIds, setRecentIds] = useState([]);
  const [msgResults, setMsgResults] = useState([]);
  const [msgLoading, setMsgLoading] = useState(false);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const dialogRef = useRef(null);
  // keyboard focus stays inside the palette while it's open
  useFocusTrap(dialogRef, open);

  // every open starts fresh: clear query, reload recents, refocus, and
  // re-check the theme so the toggle row's label/icon can't go stale
  useEffect(() => {
    if (!open) return;
    setQ("");
    setIdx(0);
    setMsgResults([]);
    setMsgLoading(false);
    setRecentIds(loadRecent());
    setThemeTick((n) => n + 1);
    const t = setTimeout(() => inputRef.current?.focus(), 0);
    const onTheme = () => setThemeTick((n) => n + 1);
    window.addEventListener("hearth:theme", onTheme);
    return () => {
      clearTimeout(t);
      window.removeEventListener("hearth:theme", onTheme);
    };
  }, [open]);

  // Esc closes even when focus drifted off the input (e.g. after a click)
  useEffect(() => {
    if (!open) return;
    function onKey(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // global message-body search (debounced, server-side) — ≥2 chars,
  // cancelled whenever the palette closes or the query moves on
  useEffect(() => {
    const ql = q.trim();
    if (!open || ql.length < 2) {
      setMsgResults([]);
      setMsgLoading(false);
      return;
    }
    let cancelled = false;
    setMsgLoading(true);
    const t = setTimeout(async () => {
      try {
        const { results } = await api.searchMessages(ql, { limit: 8 });
        if (!cancelled) setMsgResults(results);
      } catch {
        if (!cancelled) setMsgResults([]);
      } finally {
        if (!cancelled) setMsgLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, open]);

  const channelById = useMemo(() => new Map(channels.map((c) => [c.id, c])), [channels]);
  const tokens = useMemo(() => q.trim().toLowerCase().split(/\s+/).filter(Boolean), [q]);

  // ---- candidate rows (searchText feeds ranking; label feeds display) ----
  const commandItems = useMemo(() => {
    const list = [
      {
        id: "cmd:settings",
        section: "Commands",
        label: "Open settings",
        hint: "profile, note, notifications, security",
        icon: Settings,
        searchText: "open settings profile account preferences notifications privacy security",
        run: onOpenSettings,
      },
      {
        id: "cmd:mark-all",
        section: "Commands",
        label: "Mark all conversations as read",
        icon: CheckCheck,
        searchText: "mark all read unread conversations",
        run: onMarkAllRead,
      },
      {
        id: "cmd:theme",
        section: "Commands",
        label: isDark() ? "Switch to light mode" : "Switch to dark mode",
        icon: isDark() ? Sun : Moon,
        searchText: "toggle dark light theme mode appearance",
        run: () => {
          setTheme(!isDark());
          // keep any other theme listeners (sidebar/profile) in sync
          window.dispatchEvent(new CustomEvent("hearth:theme"));
        },
      },
    ];
    if (active) {
      list.push(
        {
          id: "cmd:copy",
          section: "Commands",
          label: "Copy link to this chat",
          hint: active.name,
          icon: Link2,
          searchText: "copy link url permalink share",
          run: () => {
            const url = `${window.location.origin}/c/${active.id}`;
            navigator.clipboard
              ?.writeText(url)
              .then(() => toast("Link copied to clipboard", "success"))
              .catch(() => toast("Couldn't copy the link", "error"));
          },
        },
        {
          id: "cmd:mute",
          section: "Commands",
          label: active.muted ? "Unmute this chat" : "Mute this chat",
          hint: active.name,
          icon: active.muted ? Volume2 : VolumeX,
          searchText: "mute unmute notifications sound silence",
          run: () => onToggleMute?.(active.id, !active.muted),
        },
        {
          id: "cmd:archive",
          section: "Commands",
          label: active.archived ? "Unarchive this chat" : "Archive this chat",
          hint: active.name,
          icon: active.archived ? ArchiveRestore : Archive,
          searchText: "archive unarchive hide shelve",
          run: () => onToggleArchive?.(active.id, !active.archived),
        }
      );
    }
    list.push({
      id: "cmd:logout",
      section: "Commands",
      label: "Log out",
      icon: LogOut,
      searchText: "log out sign off quit exit",
      run: () => logout(),
    });
    return list;
  }, [active, onMarkAllRead, onToggleMute, onToggleArchive, onOpenSettings, logout, themeTick]);

  const conversationItems = useMemo(
    () =>
      channels.map((c) => {
        const online = !!c.peer && (presence[c.peer.id]?.status === "ONLINE" || c.peer.status === "ONLINE");
        const hint = online
          ? "online"
          : c.archived
            ? "archived"
            : c.muted
              ? "muted"
              : c.isGroup
                ? "group"
                : "dm";
        const mentions = c.mentions ?? 0;
        const unread = c.unread ?? 0;
        return {
          id: `c:${c.id}`,
          section: "Conversations",
          label: c.name || (c.isGroup ? "Group chat" : "Direct message"),
          icon: c.isGroup ? Hash : AtSign,
          hint,
          online,
          badge: mentions > 0 ? mentions : unread,
          badgeAmber: mentions > 0,
          searchText: `${c.name ?? ""} ${c.peer?.username ?? ""} ${c.isGroup ? "group chat" : "dm direct message chat"}`,
          run: () => {
            rememberRecent(c.id);
            onJump(c.id);
          },
        };
      }),
    [channels, presence, onJump]
  );

  const peopleItems = useMemo(
    () =>
      users.map((u) => ({
        id: `u:${u.id}`,
        section: "People",
        label: u.username,
        icon: UserRound,
        hint: u.status === "ONLINE" ? "online" : "",
        online: u.status === "ONLINE",
        searchText: `${u.username} ${u.email ?? ""} person people user direct message`,
        run: () => onNewDM(u.id),
      })),
    [users, onNewDM]
  );

  const messageItems = useMemo(
    () =>
      msgResults.map((m) => {
        const chan = channelById.get(m.channelId);
        const text = (m.content || "").replace(/\s+/g, " ").trim();
        const chanName = chan ? (chan.isGroup ? `#${chan.name}` : chan.name) : "conversation";
        return {
          id: `m:${m.id}`,
          section: "Messages",
          icon: MessageSquare,
          label: text || (m.attachment ? `Attachment · ${m.attachment.name}` : "message"),
          sub: `${m.sender?.username ?? "someone"} · ${chanName}`,
          hint: listStamp(m.createdAt),
          searchText: `${text} ${m.sender?.username ?? ""} ${chan?.name ?? ""}`,
          run: () => {
            rememberRecent(m.channelId);
            onJumpToMessage?.(m.channelId, m.id);
          },
        };
      }),
    [msgResults, channelById, onJumpToMessage]
  );

  // ---- assemble the visible list ----
  const items = useMemo(() => {
    if (tokens.length === 0) {
      // browse mode: recents first (what you actually open), then commands,
      // the rest of the conversations, then people — capped so the list
      // stays scannable
      const recent = recentIds
        .map((id) => conversationItems.find((c) => c.id === `c:${id}`))
        .filter(Boolean)
        .slice(0, 5)
        .map((it) => ({ ...it, section: "Recent" }));
      const recentSet = new Set(recent.map((r) => r.id));
      const convs = conversationItems.filter((c) => !recentSet.has(c.id)).slice(0, 12);
      const people = [...peopleItems].sort((a, b) => Number(b.online) - Number(a.online)).slice(0, 6);
      const arr = [...recent, ...commandItems, ...convs, ...people];
      // section header above the first row of each run
      return arr.map((it, i) =>
        i === 0 || arr[i - 1].section !== it.section ? { ...it, head: it.section } : it
      );
    }
    // search mode: one flat relevance list — names beat message hits
    // (messages carry a penalty), ties broken by shorter labels
    const scored = [];
    const consider = (it, penalty) => {
      const s = matchScore(tokens, it.searchText, it.label);
      if (s !== null) scored.push({ it, score: s + penalty });
    };
    commandItems.forEach((it) => consider(it, 0));
    conversationItems.forEach((it) => consider(it, 0));
    peopleItems.forEach((it) => consider(it, 0));
    messageItems.forEach((it) => consider(it, 50));
    scored.sort((a, b) => a.score - b.score || a.it.label.length - b.it.label.length);
    return scored.slice(0, 25).map((s) => s.it);
  }, [tokens, recentIds, commandItems, conversationItems, peopleItems, messageItems]);

  // keep the selection inside the list as results shift under it…
  useEffect(() => {
    setIdx((i) => Math.min(i, Math.max(items.length - 1, 0)));
  }, [items.length]);

  // …and keep the selected row in view while arrowing down/up
  useEffect(() => {
    const el = listRef.current?.querySelector('[data-active="true"]');
    el?.scrollIntoView?.({ block: "nearest" });
  }, [idx, items]);

  useEffect(() => {
    setIdx(0);
  }, [q]);

  if (!open) return null;

  function runItem(it) {
    if (!it) return;
    try {
      const r = it.run();
      // handlers like start-a-DM toast their own failures — just don't
      // leave an unhandled rejection behind when the palette closes
      if (r && typeof r.catch === "function") r.catch(() => {});
    } finally {
      onClose();
    }
  }

  function onKey(e) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setIdx((i) => Math.min(i + 1, items.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === "Home") {
      e.preventDefault();
      setIdx(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setIdx(Math.max(items.length - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      runItem(items[idx]);
    }
    // (Escape is handled globally so it works after clicking a row too)
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex animate-fade-in items-start justify-center bg-black/60 p-4 pt-[12vh] backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div
        ref={dialogRef}
        className="frosted-card w-full max-w-lg overflow-hidden rounded-[26px] border border-blue-500/30 bg-shell/95 shadow-2xl animate-pop-in backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* input */}
        <div className="flex items-center gap-3 border-b border-line/70 px-4.5 py-1">
          <Search size={18} className="shrink-0 text-blue-400" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKey}
            placeholder="Type a command, jump to a chat, or search messages…"
            aria-label="Command palette input"
            aria-controls="cp-results"
            aria-activedescendant={items[idx] ? `cp-opt-${idx}` : undefined}
            className="w-full bg-transparent py-3.5 text-[13.5px] text-ink outline-none placeholder:text-muted/60"
          />
          <kbd className={kbdClass + " hidden shrink-0 sm:block"}>esc</kbd>
        </div>

        {/* results */}
        <div
          id="cp-results"
          ref={listRef}
          role="listbox"
          aria-label="Results"
          className="slim-scroll max-h-[46vh] overflow-y-auto p-1.5"
        >
          {items.length === 0 && (
            <div className="px-4 py-8 text-center">
              <p className="text-[12px] text-muted">
                {tokens.length ? (
                  <>
                    No matches for “{q.trim()}”
                  </>
                ) : (
                  "Nothing here yet"
                )}
              </p>
              {tokens.length > 0 && (
                <p className="mt-1 text-[10.5px] text-muted">
                  Search chats, people, commands, or words from a message.
                </p>
              )}
            </div>
          )}

          {items.map((it, i) => (
            <Fragment key={it.id}>
              {it.head && (
                <div
                  role="presentation"
                  className="px-3 pb-1 pt-2.5 text-[9px] font-semibold uppercase tracking-[0.14em] text-muted"
                >
                  {it.head}
                </div>
              )}
              <button
                id={`cp-opt-${i}`}
                role="option"
                aria-selected={i === idx}
                data-active={i === idx}
                onMouseEnter={() => setIdx(i)}
                onClick={() => runItem(it)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[12px] transition ${
                  i === idx
                    ? "bg-accent-surface text-ink shadow-[inset_0_0_0_1px_rgb(var(--accent)/0.25)]"
                    : "text-ink/80 hover:bg-hover hover:text-ink"
                }`}
              >
                <it.icon size={16} className="shrink-0 opacity-70" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">
                    {tokens.length ? <Highlight text={it.label} tokens={tokens} /> : it.label}
                  </span>
                  {it.sub && (
                    <span className="mt-0.5 block truncate text-[10px] text-muted">
                      {tokens.length ? <Highlight text={it.sub} tokens={tokens} /> : it.sub}
                    </span>
                  )}
                </span>
                {it.badge > 0 && (
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold text-white ${
                      it.badgeAmber ? "bg-amber-500" : "bg-accent"
                    }`}
                  >
                    {it.badge}
                  </span>
                )}
                {it.online && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ok" />}
                {it.hint && <span className="shrink-0 text-[9.5px] text-muted">{it.hint}</span>}
              </button>
            </Fragment>
          ))}

          {msgLoading && tokens.length >= 2 && (
            <div
              role="presentation"
              className="flex items-center gap-2 px-3 py-2 text-xs text-muted"
            >
              <span className="h-3 w-3 animate-spin rounded-full border-2 border-line border-t-accent" />
              Searching messages…
            </div>
          )}
        </div>

        {/* footer */}
        <div className="flex items-center gap-3 border-t border-line/70 px-4 py-2 text-[9.5px] text-muted">
          <span className="flex items-center gap-1">
            <kbd className={kbdClass}>↑</kbd>
            <kbd className={kbdClass}>↓</kbd>
            navigate
          </span>
          <span className="flex items-center gap-1">
            <kbd className={kbdClass}>↵</kbd>
            open
          </span>
          <span className="flex items-center gap-1">
            <kbd className={kbdClass}>esc</kbd>
            close
          </span>
          {items.length > 0 && <span className="ml-auto tabular-nums">{idx + 1}/{items.length}</span>}
        </div>
      </div>
    </div>
  );
}
