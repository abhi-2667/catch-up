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
  Keyboard,
  CalendarDays,
  NotebookPen,
  ArrowUpRight,
  X,
} from "lucide-react";
import { isDark, setTheme } from "../lib/theme.js";
import { useAuth } from "../context/AuthContext.jsx";
import { api } from "../api.js";
import { toast } from "../lib/toast.js";
import { useFocusTrap } from "../lib/focusTrap.js";
import { useScopedInbox } from "../lib/useScopedInbox.js";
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

const scopes = [["all", "All"], ["Conversations", "Chats"], ["Messages", "Messages"], ["Follow-ups", "Follow-ups"], ["Commands", "Actions"]];

// Cmd/Ctrl+K palette: jump to a recent/open chat, find a person, search
// message text, run commands. Fully keyboard-driven — ↑↓ + Enter + Esc.
export default function CommandPalette({
  open,
  onClose,
  channels,
  active = null,
  presence = {},
  onJump,
  onFindPeople,
  onOpenDue,
  onOpenFollowUp,
  onMarkAllRead,
  onJumpToMessage,
  onToggleMute,
  onToggleArchive,
  onOpenSettings,
  onOpenShortcuts,
}) {
  const { logout } = useAuth();
  const [q, setQ] = useState("");
  const [scope, setScope] = useState("all");
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [noteResults, setNoteResults] = useState(null);
  const [noteError, setNoteError] = useState(false);
  const [noteLoading, setNoteLoading] = useState(false);
  const [noteAttempt, setNoteAttempt] = useState(0);
  const [activeItemId, setActiveItemId] = useState(null);
  const [themeTick, setThemeTick] = useState(0); // re-read isDark() after flips
  const [recentIds, setRecentIds] = useState([]);
  const [msgResults, setMsgResults] = useState([]);
  const [msgError, setMsgError] = useState(false);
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
    const previous = document.activeElement;
    setQ("");
    setScope("all");
    setMsgError(false);
    setNoteResults(null);
    setNoteError(false);
    setActiveItemId(null);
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
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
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
    setMsgError(false);
    setMsgResults([]);
    if (!open || ql.length < 2 || !["all", "Messages"].includes(scope)) {
      setMsgLoading(false);
      return;
    }
    const controller = new AbortController();
    setMsgLoading(true);
    const t = setTimeout(async () => {
      try {
        const { results } = await api.searchMessages(ql, { limit: 8, signal: controller.signal });
        if (!controller.signal.aborted) setMsgResults(results);
      } catch {
        if (!controller.signal.aborted) setMsgError(true);
      } finally {
        if (!controller.signal.aborted) setMsgLoading(false);
      }
    }, 250);
    return () => {
      controller.abort();
      clearTimeout(t);
    };
  }, [q, open, scope, searchAttempt]);

  const wantsFollowUps = open && (scope === "Follow-ups" || (scope === "all" && q.trim().length >= 2));
  useEffect(() => {
    if (!wantsFollowUps || noteResults) return;
    const controller = new AbortController();
    setNoteLoading(true);
    setNoteError(false);
    api.followUps(undefined, controller.signal)
      .then(({ notes }) => {
        if (!controller.signal.aborted) setNoteResults(notes);
      })
      .catch(() => {
        if (!controller.signal.aborted) setNoteError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setNoteLoading(false);
      });
    return () => {
      controller.abort();
      setNoteLoading(false);
    };
  }, [wantsFollowUps, noteResults, noteAttempt]);

  const queryText = q.trim().slice(0, 120);
  const inboxSearch = useScopedInbox({ enabled: open && !!queryText && ["all", "Conversations"].includes(scope), q: queryText });
  const channelById = useMemo(() => {
    const byId = new Map(inboxSearch.channels.map((channel) => [channel.id, channel]));
    for (const channel of channels) byId.set(channel.id, channel);
    return byId;
  }, [channels, inboxSearch.channels]);
  const tokens = useMemo(() => q.trim().toLowerCase().split(/\s+/).filter(Boolean), [q]);

  // ---- candidate rows (searchText feeds ranking; label feeds display) ----
  const commandItems = useMemo(() => {
    const list = [
      {
        id: "cmd:due",
        section: "Commands",
        label: "Review due follow-ups",
        icon: CalendarDays,
        searchText: "due today deadlines overdue tasks notes follow ups",
        run: onOpenDue,
      },
      {
        id: "cmd:settings",
        section: "Commands",
        label: "Open settings",
        hint: "profile, notifications, security",
        icon: Settings,
        searchText: "open settings profile account preferences notifications privacy security",
        run: onOpenSettings,
      },
      {
        id: "cmd:find-person",
        section: "Commands",
        label: "Find by @username",
        icon: UserRound,
        searchText: "find person people exact username handle new chat",
        run: onFindPeople,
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
        id: "cmd:shortcuts",
        section: "Commands",
        label: "Keyboard shortcuts",
        hint: "?",
        icon: Keyboard,
        searchText: "keyboard shortcuts keys help reference",
        run: onOpenShortcuts,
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
  }, [onFindPeople, onOpenDue, active, onMarkAllRead, onToggleMute, onToggleArchive, onOpenSettings, onOpenShortcuts, logout, themeTick]);

  const conversationItems = useMemo(
    () =>
      [...channelById.values()].map((c) => {
        const online = !!c.peer && (presence[c.peer.id] ? presence[c.peer.id].status : c.peer.status) === "ONLINE";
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
    [channelById, presence, onJump]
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

  const followUpItems = useMemo(() => (noteResults ?? []).map((note) => {
    const channel = channelById.get(note.channelId);
    const state = note.completedAt ? "Completed" : "Open";
    return {
      id: "follow-up:" + note.id,
      label: note.body.replace(/\s+/g, " ").trim(),
      sub: [channel?.name, state].filter(Boolean).join(" · "),
      icon: NotebookPen,
      searchText: [note.body, channel?.name, state, note.dueOn].filter(Boolean).join(" "),
      run: () => onOpenFollowUp(note.id),
    };
  }), [noteResults, channelById, onOpenFollowUp]);

  const items = useMemo(() => {
    const include = (section) => scope === "all" || scope === section;
    if (!tokens.length && scope === "all") {
      const byId = new Map(conversationItems.map((item) => [item.id, item]));
      const recent = recentIds.map((id) => byId.get("c:" + id)).filter(Boolean);
      const starter = (recent.length ? recent : conversationItems).slice(0, 4);
      const quick = commandItems.filter((item) => ["cmd:due", "cmd:find-person"].includes(item.id));
      return [
        ...starter.map((item, index) => ({ ...item, head: index === 0 ? (recent.length ? "Recent chats" : "Chats") : null })),
        ...quick.map((item, index) => ({ ...item, head: index === 0 ? "Quick actions" : null })),
      ];
    }

    const sections = [
      ["Conversations", "Chats", conversationItems],
      ["Messages", "Messages", messageItems],
      ["Follow-ups", "Follow-ups", followUpItems],
      ["Commands", "Actions", commandItems],
    ];
    const groups = sections.filter(([section]) => include(section)).flatMap(([, title, candidates]) => {
      const matches = candidates.map((item) => ({ item, rank: matchScore(tokens, item.label, item.searchText) }))
        .filter(({ rank }) => rank !== null)
        .sort((left, right) => left.rank - right.rank)
        .slice(0, scope === "all" ? 6 : 18);
      return matches.length ? [{ title, matches, rank: matches[0].rank }] : [];
    });
    return groups.sort((left, right) => left.rank - right.rank).flatMap(({ title, matches }) =>
      matches.map(({ item }, index) => ({ ...item, head: index === 0 ? title : null }))
    );
  }, [tokens, scope, recentIds, commandItems, conversationItems, messageItems, followUpItems]);

  const idx = Math.max(0, items.findIndex((item) => item.id === activeItemId));

  // …and keep the selected row in view while arrowing down/up
  useEffect(() => {
    const el = listRef.current?.querySelector('[data-active="true"]');
    el?.scrollIntoView?.({ block: "nearest" });
  }, [idx, items]);

  useEffect(() => {
    setActiveItemId(null);
  }, [q, scope]);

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
    if (e.nativeEvent.isComposing || !items.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveItemId(items[Math.min(idx + 1, items.length - 1)].id);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveItemId(items[Math.max(idx - 1, 0)].id);
    } else if (e.key === "Enter") {
      e.preventDefault();
      runItem(items[idx]);
    }
    // (Escape is handled globally so it works after clicking a row too)
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/65 px-2.5 pt-3 sm:px-5 sm:pt-[10dvh]"
      onClick={onClose} role="dialog" aria-modal="true" aria-label="Workspace search">
      <div ref={dialogRef} className="workspace-search flex max-h-[calc(100dvh-24px)] w-full max-w-[620px] flex-col overflow-hidden rounded-xl border border-line shadow-2xl sm:max-h-[76dvh]"
        onClick={(event) => event.stopPropagation()}>
        <div className="flex min-h-[61px] shrink-0 items-center gap-2.5 px-3.5 sm:px-5">
          <Search size={19} className="shrink-0 text-muted" aria-hidden="true" />
          <input ref={inputRef} value={q} onChange={(event) => setQ(event.target.value)} onKeyDown={onKey}
            placeholder="Search chats and messages…" aria-label="Search workspace" maxLength={100} role="combobox"
            aria-controls="cp-results" aria-expanded="true" aria-autocomplete="list"
            aria-activedescendant={items[idx] ? "cp-opt-" + idx : undefined}
            className="min-w-0 flex-1 bg-transparent py-3 text-base text-ink outline-none placeholder:text-muted focus:outline-none focus-visible:outline-none" />
          {q && <button type="button" className="btn-quiet shrink-0 px-2" onClick={() => { setQ(""); inputRef.current?.focus(); }}>Clear</button>}
          <button type="button" aria-label="Close search" className="icon-btn" onClick={onClose}><X size={18} aria-hidden="true" /></button>
        </div>

        <div className="flex shrink-0 flex-wrap gap-1.5 border-b border-line px-3.5 pb-3 sm:px-5" role="group" aria-label="Search filters">
          {scopes.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={scope === id} onClick={() => { setScope(id); inputRef.current?.focus(); }}
              className={"min-h-8 rounded-md border px-2.5 text-sm font-medium transition-colors " + (scope === id ? "border-line bg-raised text-ink" : "border-transparent text-muted hover:bg-hover")}>
              {label}
            </button>
          ))}
        </div>

        {msgError && <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-2 text-sm">
          <p role="status" className="text-muted">Message search couldn’t load.</p>
          <button type="button" className="btn-quiet px-2" onClick={() => setSearchAttempt((value) => value + 1)}>Retry</button>
        </div>}
        {inboxSearch.error && <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-2 text-sm">
          <p role="status" className="text-muted">Chat search couldn’t load.</p>
          <button type="button" className="btn-quiet px-2" onClick={inboxSearch.retry}>Retry</button>
        </div>}

        {wantsFollowUps && noteError && <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-2 text-sm">
          <p role="status" className="text-muted">Follow-ups couldn’t load.</p>
          <button type="button" className="btn-quiet px-2" onClick={() => setNoteAttempt((value) => value + 1)}>Retry</button>
        </div>}

        <div id="cp-results" ref={listRef} role="listbox" aria-label="Search results"
          className="slim-scroll min-h-0 flex-1 overflow-y-auto p-2 sm:p-3">
          {items.length === 0 && !msgLoading && !noteLoading && !inboxSearch.pending && !inboxSearch.error && !msgError && !(wantsFollowUps && noteError) && (
            <p className="px-3 py-8 text-sm text-muted">
              {tokens.length ? "No results for “" + q.trim() + "”." : scope === "Messages" ? "Enter at least two characters to search messages." : scope === "Follow-ups" ? "No saved follow-ups yet." : "Nothing here yet."}
            </p>
          )}
          {items.map((item, index) => (
            <Fragment key={item.id}>
              {item.head && <div role="presentation" className="px-2.5 pb-1 pt-2.5 text-xs font-semibold text-muted">{item.head}</div>}
              <button type="button" id={"cp-opt-" + index} role="option" tabIndex={-1}
                aria-selected={index === idx} data-active={index === idx} onClick={() => runItem(item)}
                className={"flex min-h-11 w-full items-center gap-2.5 rounded-lg border border-transparent px-2.5 py-1.5 text-left " + (index === idx ? "search-result-selected text-ink" : "text-ink hover:bg-hover")}>
                <span className="grid size-8 shrink-0 place-items-center rounded-md bg-app text-muted">
                  <item.icon size={16} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium"><Highlight text={item.label} tokens={tokens} /></span>
                  {item.sub && <span className="block truncate text-xs text-muted"><Highlight text={item.sub} tokens={tokens} /></span>}
                </span>
                {item.hint && <span className="hidden max-w-[7rem] shrink-0 truncate text-xs text-muted sm:block">{item.hint}</span>}
                {item.badge > 0 && <span className="rounded-md border border-line px-1.5 text-xs tabular-nums text-muted">{item.badge}</span>}
                {index === idx && <ArrowUpRight size={15} className="shrink-0 text-muted" aria-hidden="true" />}
              </button>
            </Fragment>
          ))}
        </div>

        {(msgLoading || noteLoading || inboxSearch.pending) && <p role="status" className="flex shrink-0 items-center gap-2 px-4 py-2 text-sm text-muted">
          <span className="size-4 animate-spin rounded-full border border-line border-t-muted" aria-hidden="true" /> {msgLoading ? "Searching messages…" : inboxSearch.pending ? "Searching chats…" : "Loading follow-ups…"}
        </p>}
        <footer className="hidden shrink-0 items-center gap-4 border-t border-line px-5 py-2 text-xs text-muted sm:flex">
          <span><kbd className="kbd">↑</kbd> <kbd className="kbd">↓</kbd> Move</span>
          <span><kbd className="kbd">↵</kbd> Open</span>
          <span className="ml-auto"><kbd className="kbd">Esc</kbd> Close</span>
        </footer>
      </div>
    </div>
  );
}
