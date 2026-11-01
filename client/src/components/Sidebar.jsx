import { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Plus,
  MessageSquarePlus,
  LogOut,
  X,
  Users,
  Check,
  CheckCheck,
  Trash2,
  Volume2,
  VolumeX,
  Pin,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Inbox,
  Lock,
  UserPlus,
  Pencil,
  Settings,
  MessageCircleHeart,
} from "lucide-react";
import { useAuth } from "../context/AuthContext.jsx";
import { listStamp, timeAgo } from "./MessageBubble.jsx";
import Avatar from "./Avatar.jsx";
import ChannelAvatar from "./ChannelAvatar.jsx";
import { getDraft } from "./MessageInput.jsx";
import { api } from "../api.js";
import { toast } from "../lib/toast.js";
import { useFocusTrap } from "../lib/focusTrap.js";
import { NotesRail, PeopleRail } from "./NotesRail.jsx";

const TABS = [
  ["all", "All"],
  ["dms", "Direct"],
  ["groups", "Groups"],
];

// message-body snippet with the search term highlighted
function Snippet({ text, q }) {
  if (!text) return null;
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return <>{text.length > 90 ? `${text.slice(0, 90)}…` : text}</>;
  const start = Math.max(0, i - 30);
  const end = Math.min(text.length, i + q.length + 40);
  return (
    <>
      {start > 0 ? "…" : ""}
      {text.slice(start, i)}
      <mark className="rounded bg-accent/25 px-0.5 text-inherit">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length, end)}
      {end < text.length ? "…" : ""}
    </>
  );
}

export default function Sidebar({
  channels,
  activeId,
  onSelect,
  onNewDM,
  onNewGroup,
  onJumpToMessage,
  onMarkRead,
  onMarkAllRead,
  onToggleMute,
  onToggleArchive,
  onDeleteChannel,
  presence,
  connected,
  typingByChannel = {},
  onOpenSettings,
  onOpenNote,
  onOpenProfile,
  peopleRefreshKey = 0,
}) {
  const { user, logout } = useAuth();
  const [tab, setTab] = useState("all");
  const [profileMenu, setProfileMenu] = useState(false);
  const [query, setQuery] = useState("");
  const [msgResults, setMsgResults] = useState([]); // global message search
  const [msgSearching, setMsgSearching] = useState(false);
  const [ctxMenu, setCtxMenu] = useState(null); // right-click menu { channelId, x, y }
  const [showArchived, setShowArchived] = useState(false); // archived sidebar section
  const [showNew, setShowNew] = useState(false);
  const [userQuery, setUserQuery] = useState("");
  const [people, setPeople] = useState([]); // server-searched/suggested people
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [followReqs, setFollowReqs] = useState([]); // incoming follow requests
  const [groupName, setGroupName] = useState("");
  const [picked, setPicked] = useState([]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const newModalSearchRef = useRef(null);
  const newModalRef = useRef(null);
  // keyboard focus stays inside the new-chat dialog while it's open
  useFocusTrap(newModalRef, showNew);

  // autofocus new-chat search when opened + Esc to close dialogs
  useEffect(() => {
    if (showNew) {
      setUserQuery("");
      setCreateError("");
      setTimeout(() => newModalSearchRef.current?.focus(), 40);
    }
  }, [showNew]);

  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") {
        setShowNew(false);
        setProfileMenu(false);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // "/" jumps the cursor into the conversation search (anywhere that isn't
  // already an editable field) — same convention as every chat app
  const searchRef = useRef(null);
  useEffect(() => {
    function onKey(e) {
      const t = e.target;
      const editable =
        t instanceof HTMLElement &&
        (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      if (e.key === "/" && !editable) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // re-render so relative times stay fresh
  const [, setNow] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setNow((x) => x + 1), 30000);
    return () => clearInterval(t);
  }, []);

  // archived conversations live in their own section — everything else
  // (counts, tabs, unread pill) is computed over the visible ones.
  // Pending MESSAGE REQUESTS get their own section above the list, so they're
  // split off here too (an archived request hides away in Archived instead).
  const activeChannels = useMemo(() => channels.filter((c) => !c.archived), [channels]);
  const requestChannels = useMemo(() => activeChannels.filter((c) => c.isRequest), [activeChannels]);
  const conversationChannels = useMemo(() => activeChannels.filter((c) => !c.isRequest), [activeChannels]);
  const archivedCount = channels.length - activeChannels.length;

  const sumUnread = (list) => list.reduce((n, c) => n + (c.unread ?? 0), 0);
  const counts = useMemo(
    () => ({
      // tab badges are unread-driven: a segment only shows a number when
      // it has unread messages. Requests live in their own section and
      // are excluded here on purpose.
      all: sumUnread(conversationChannels),
      dms: sumUnread(conversationChannels.filter((c) => !c.isGroup)),
      groups: sumUnread(conversationChannels.filter((c) => c.isGroup)),
      // the header's unread pill counts requests too — they're unread mail
      unread: sumUnread(activeChannels),
    }),
    [activeChannels, conversationChannels]
  );

  const filtered = useMemo(() => {
    let list = channels.filter((c) => (showArchived ? c.archived : !c.archived && !c.isRequest));
    if (tab === "dms") list = list.filter((c) => !c.isGroup);
    if (tab === "groups") list = list.filter((c) => c.isGroup);
    const q = query.trim().toLowerCase();
    if (q) {
      list = list.filter((c) => {
        const peerName = c.peer?.username ?? "";
        const previewText = c.lastMessage?.content ?? "";
        return (
          c.name?.toLowerCase().includes(q) ||
          peerName.toLowerCase().includes(q) ||
          previewText.toLowerCase().includes(q)
        );
      });
    }
    // newest first (defensive — App also sorts)
    list.sort(
      (a, b) =>
        new Date(b.lastMessage?.createdAt ?? 0) - new Date(a.lastMessage?.createdAt ?? 0)
    );
    return list;
  }, [channels, tab, query, showArchived]);

  // New-conversation people list: server-side handle search (debounced),
  // defaulting to "People you may know". Visibility, privacy and email
  // stripping are the server's call — private strangers never appear here.
  useEffect(() => {
    if (!showNew) return;
    let cancelled = false;
    const q = userQuery.trim();
    const t = setTimeout(async () => {
      setPeopleLoading(true);
      try {
        const r = q ? await api.searchUsers(q) : await api.suggestedUsers();
        if (!cancelled) setPeople(r.users ?? []);
      } catch {
        if (!cancelled) setPeople([]);
      } finally {
        if (!cancelled) setPeopleLoading(false);
      }
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [showNew, userQuery]);

  // incoming follow requests ride the same modal (their own section on top)
  useEffect(() => {
    if (!showNew) return;
    let cancelled = false;
    api
      .followRequests()
      .then((r) => {
        if (!cancelled) setFollowReqs(r.users ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showNew]);

  async function actFollowReq(id, accept) {
    try {
      if (accept) await api.acceptFollow(id);
      else await api.declineFollow(id);
      setFollowReqs((prev) => prev.filter((u) => u.id !== id));
      toast(accept ? "Follow request accepted" : "Follow request declined", "success");
    } catch (e) {
      toast(e.message, "error");
    }
  }

  // remember everyone we've shown, so picked-group chips survive a re-search
  const knownPeopleRef = useRef(new Map());
  for (const u of people) knownPeopleRef.current.set(u.id, u);

  // global message search: the sidebar box searches message bodies across
  // ALL conversations (debounced, server-side) — not just names/previews
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setMsgResults([]);
      setMsgSearching(false);
      return;
    }
    let cancelled = false;
    setMsgSearching(true);
    const t = setTimeout(async () => {
      try {
        const { results } = await api.searchMessages(q, { limit: 15 });
        if (!cancelled) setMsgResults(results);
      } catch {
        if (!cancelled) setMsgResults([]);
      } finally {
        if (!cancelled) setMsgSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query]);

  const channelById = useMemo(() => new Map(channels.map((c) => [c.id, c])), [channels]);

  // close the row context menu on Escape / scroll-away
  useEffect(() => {
    if (!ctxMenu) return;
    function onKey(e) {
      if (e.key === "Escape") setCtxMenu(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ctxMenu]);

  const isOnline = (c) => {
    if (c.isGroup) return false;
    const peer = c.peer;
    if (!peer) return false;
    return presence[peer.id]?.status === "ONLINE" || peer.status === "ONLINE";
  };

  const preview = (c) => {
    if (!c.lastMessage) return "No messages yet — say hello.";
    if (c.lastMessage.isDeleted) return "This message was deleted.";
    const lm = c.lastMessage;
    const body =
      (lm.poll ? `📊 ${lm.poll.question}` : "") ||
      lm.content ||
      (lm.attachment
        ? lm.attachment.mimeType?.startsWith("image/")
          ? "Photo"
          : lm.attachment.name
        : "");
    const who = lm.senderId === user.id ? "You: " : `${lm.sender?.username ?? ""}: `;
    return who + body;
  };

  async function createGroup() {
    const name = groupName.trim();
    if (!name || creating) return;
    setCreating(true);
    setCreateError("");
    try {
      await onNewGroup(name, picked);
      setGroupName("");
      setPicked([]);
      setShowNew(false);
    } catch (e) {
      setCreateError(e.message || "Couldn't create group.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-shell">
      {/* one top bar: brand + account + primary actions (was two stacked rows) */}
      <header className="gradient-header flex h-14 shrink-0 items-center gap-2.5 px-3.5">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-accent text-white shadow-sm shadow-accent/25 glow-accent">
          <MessageCircleHeart size={15} strokeWidth={1.9} />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="block truncate text-[15px] font-bold leading-none tracking-[-0.03em] text-ink">
            hearth<span className="text-accent-text">.</span>
          </h1>
          <p
            className={`mt-1 flex items-center gap-1.5 text-[10.5px] leading-none ${
              connected ? "text-muted" : "text-amber-600 dark:text-amber-400"
            }`}
          >
            <span
              aria-hidden
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                connected ? "presence-dot-live bg-ok" : "animate-pulse bg-amber-400"
              }`}
            />
            <span className="truncate">{connected ? `@${user?.username}` : "Reconnecting…"}</span>
          </p>
        </div>

        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setProfileMenu((o) => !o)}
            title="Account menu"
            aria-label="Open account menu"
            aria-expanded={profileMenu}
            className="rounded-full ring-offset-2 ring-offset-shell transition hover:ring-2 hover:ring-accent/30 active:scale-95"
          >
            <Avatar user={user} size={30} online={connected} />
          </button>
          {profileMenu && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setProfileMenu(false)} aria-hidden />
              <div className="menu absolute right-0 top-[calc(100%+9px)] z-50 w-60 animate-pop-in">
                <div className="flex items-center gap-2.5 rounded-xl px-2 py-2">
                  <Avatar user={user} size={34} online={connected} />
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-semibold text-ink">{user?.username}</p>
                    <p className="truncate text-[11px] text-muted">{connected ? "Online now" : "Reconnecting…"}</p>
                  </div>
                </div>
                <div className="my-1 h-px bg-line/80" />
                <button
                  type="button"
                  className="menu-item"
                  onClick={() => {
                    setProfileMenu(false);
                    onOpenSettings();
                  }}
                >
                  <Settings size={15} className="text-muted" />
                  Settings
                </button>
                <button
                  type="button"
                  className="menu-item text-red-400 hover:bg-red-500/10 hover:text-red-300"
                  onClick={logout}
                >
                  <LogOut size={15} />
                  Log out
                </button>
              </div>
            </>
          )}
        </div>

        {counts.unread > 0 && (
          <button
            type="button"
            onClick={onMarkAllRead}
            title="Mark all as read"
            aria-label="Mark all conversations as read"
            className="icon-btn h-8 w-8"
          >
            <CheckCheck size={15} />
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowNew(true)}
          title="New chat (start a DM or group)"
          aria-label="New chat"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-accent text-white shadow-sm shadow-accent/25 transition hover:bg-accent-hover hover:shadow-accent-glow active:scale-95"
        >
          <MessageSquarePlus size={16} />
        </button>
      </header>

      {/* search */}
      <div className="shrink-0 px-3.5 pb-1 pt-3">
        <div className="flex h-9 w-full items-center gap-2 rounded-[10px] border border-line/70 bg-raised/50 px-2.5 transition focus-within:border-accent/40 focus-within:bg-panel focus-within:ring-4 focus-within:ring-accent/10">
          <Search size={14} className="shrink-0 text-muted" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversations and messages"
            aria-label="Search conversations and messages"
            className="h-full w-full bg-transparent text-[12.5px] text-ink outline-none placeholder:text-muted/70"
          />
          {!query && (
            <kbd
              title="Press / to search"
              className="shrink-0 rounded-md border border-line/80 bg-panel/70 px-1.5 py-px text-[9px] font-semibold text-muted"
            >
              /
            </kbd>
          )}
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="grid h-5 w-5 shrink-0 place-items-center rounded-md text-muted transition hover:bg-hover hover:text-ink"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {/* IG-style notes row */}
      <NotesRail
        me={user}
        channels={channels}
        presence={presence}
        onSelect={onSelect}
        onNewDM={onNewDM}
        onOpenNote={onOpenNote}
      />

      {/* segmented conversation filters */}
      <div className="shrink-0 border-b border-line/60 px-3.5 pb-2.5 pt-1.5" role="tablist" aria-label="Filter conversations">
        <div className="grid grid-cols-3 gap-1 rounded-[12px] bg-raised/70 p-1">
          {TABS.map(([k, label]) => {
            const on = tab === k;
            const n = counts[k];
            return (
              <button
                key={k}
                role="tab"
                aria-selected={on}
                onClick={() => setTab(k)}
                className={`flex h-7 items-center justify-center gap-1.5 rounded-[9px] px-2 text-[11px] font-medium transition-all duration-150 ${
                  on
                    ? "bg-accent-surface text-ink shadow-[inset_0_0_0_1px_rgb(var(--accent)/0.22)] scale-[1.02]"
                    : "text-muted hover:bg-hover/60 hover:text-ink"
                }`}
              >
                {label}
                {n > 0 && (
                  <span
                    title={`${n} unread in ${label.toLowerCase()}`}
                    className="rounded-full bg-accent px-1.5 py-px text-[9.5px] font-bold tabular-nums text-white"
                  >
                    {n > 99 ? "99+" : n}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* global message search results — click jumps to the message */}
      {(msgResults.length > 0 || msgSearching) && (
        <div className="slim-scroll mt-2.5 max-h-[38%] shrink-0 overflow-y-auto px-2" role="list" aria-label="Message results">
          <p className="px-3 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
            Messages{msgSearching ? " · searching…" : ""}
          </p>
          {msgResults.map((m) => {
            const c = channelById.get(m.channelId);
            return (
              <button
                key={m.id}
                onClick={() => {
                  onJumpToMessage?.(m.channelId, m.id);
                  setQuery("");
                }}
                title={`Jump to message in ${c?.name ?? "conversation"}`}
                className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-hover/60 active:bg-hover"
              >
                {c?.isGroup ? (
                  <ChannelAvatar channel={c} size={32} />
                ) : (
                  <Avatar user={m.sender ?? { username: "?" }} size={32} />
                )}
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-[12.5px] font-semibold text-ink">
                      {c?.name ?? "Conversation"}
                    </span>
                    <span className="shrink-0 text-[10px] tabular-nums text-muted">{timeAgo(m.createdAt)}</span>
                  </span>
                  <span className="mt-0.5 block truncate text-[11.5px] text-muted">
                    <span className="font-medium text-ink/75">{m.sender?.username ?? ""}: </span>
                    <Snippet text={m.content} q={query.trim()} />
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* archived section toggle */}
      {(archivedCount > 0 || showArchived) && (
        <button
          type="button"
          onClick={() => setShowArchived((s) => !s)}
          className="mx-2 mt-2 flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-muted transition hover:bg-hover/60 hover:text-ink"
        >
          {showArchived ? (
            <>
              <ArrowLeft size={13} /> Back to chats
            </>
          ) : (
            <>
              <Archive size={13} /> Archived
              <span className="rounded-full bg-accent/10 px-1.5 text-[9.5px] font-bold tabular-nums text-accent-text">
                {archivedCount}
              </span>
            </>
          )}
        </button>
      )}

      {/* conversation list */}
      <div className="slim-scroll min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2.5 pb-3 pt-2" role="list" aria-label="Conversations">
        {!showArchived && tab !== "groups" && requestChannels.length > 0 && (
          <div className="mb-1.5 rounded-[12px] border border-line/80 bg-panel/50 p-1.5">
            <p className="flex items-center gap-1.5 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-md bg-amber-500/15">
                <Inbox size={11} className="text-amber-300" />
              </span>
              Message requests
              <span className="ml-auto rounded-full bg-amber-500/15 px-1.5 text-[9.5px] font-bold tabular-nums text-amber-300">
                {requestChannels.length}
              </span>
            </p>
            {requestChannels.map((c) => {
              const hasUnread = (c.unread ?? 0) > 0;
              return (
                <button
                  type="button"
                  key={c.id}
                  onClick={() => onSelect(c.id)}
                  className="mt-0.5 flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition hover:bg-hover/70"
                >
                  <Avatar user={c.peer} size={30} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] font-semibold text-ink">{c.name}</span>
                    <span className="block truncate text-[10.5px] text-muted">
                      {c.lastMessage?.content || "Sent you messages"}
                    </span>
                  </span>
                  {hasUnread && (
                    <span className="shrink-0 rounded-full bg-amber-500/20 px-1.5 text-[9.5px] font-bold tabular-nums text-amber-300">
                      {c.unread > 9 ? "9+" : c.unread}
                    </span>
                  )}
                </button>
              );
            })}
            <p className="px-2 pb-0.5 pt-1 text-[9.5px] leading-snug text-muted/80">
              Open one to accept, decline, or reply — senders see “seen” the moment you open it.
            </p>
          </div>
        )}
        {filtered.map((c, rowIdx) => {
          const active = c.id === activeId;
          const typers = typingByChannel[c.id] ?? [];
          const hasUnread = (c.unread ?? 0) > 0;
          const mine = c.lastMessage?.senderId === user.id;
          // unsent composer text stashed from a previous visit. Never shown
          // on the open chat — you can see (and are typing) that text already.
          const draft = active ? "" : getDraft(c.id);
          return (
            <button
              type="button"
              key={c.id}
              onClick={() => onSelect(c.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                setCtxMenu({ channelId: c.id, x: e.clientX, y: e.clientY });
              }}
              aria-current={active ? "true" : undefined}
              style={rowIdx < 12 ? { animationDelay: `${rowIdx * 25}ms` } : undefined}
              className={`group relative flex w-full items-center gap-2.5 overflow-hidden rounded-[10px] py-2 pl-2.5 pr-2.5 text-left transition-all duration-150 ${
                rowIdx < 12 ? "animate-fade-in" : ""
              } ${
                active ? "conv-active-gradient shadow-conv-active" : "hover:bg-hover/60 active:bg-hover"
              }`}
            >
              {active && (
                <span aria-hidden className="absolute inset-y-1 left-0 w-[3px] rounded-r-full bg-accent shadow-[0_0_8px_rgb(var(--accent)/0.5)]" />
              )}
              {!active && hasUnread && (
                <span
                  aria-hidden
                  className="absolute left-1 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-accent shadow-[0_0_0_3px_rgb(var(--accent)/0.14)]"
                />
              )}
              {c.isGroup ? (
                <ChannelAvatar channel={c} size={36} />
              ) : (
                <Avatar user={c.peer ?? { username: c.name }} online={isOnline(c)} size={38} />
              )}
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span
                    className={`truncate text-[12.5px] tracking-tight ${
                      active || hasUnread ? "font-semibold text-ink" : "font-medium text-ink/85"
                    }`}
                  >
                    {c.name}
                    {c.muted && <VolumeX size={11} className="ml-1 inline-block -mt-0.5 shrink-0 text-muted" aria-label="Muted" />}
                    {c.pins > 0 && (
                      <Pin size={11} className="ml-1 inline-block -mt-0.5 shrink-0 text-accent-text" aria-label="Has pinned messages" />
                    )}
                  </span>
                  {draft ? (
                    <span className="shrink-0 text-[9px] font-semibold uppercase tracking-wide text-amber-400">Draft</span>
                  ) : (
                    c.lastMessage && (
                      <span
                        title={new Date(c.lastMessage.createdAt).toLocaleString()}
                        className={`shrink-0 text-[10px] tabular-nums ${
                          hasUnread ? "font-semibold text-accent-text" : "text-muted"
                        }`}
                      >
                        {listStamp(c.lastMessage.createdAt)}
                      </span>
                    )
                  )}
                </span>
                <span className="mt-0.5 flex items-center justify-between gap-2">
                  <span className={`flex min-w-0 items-center gap-1 truncate text-[11.5px] ${active ? "text-ink/65" : "text-muted"}`}>
                    {draft ? (
                      <span className="flex min-w-0 items-center gap-1 text-amber-400">
                        <Pencil size={10} className="shrink-0" aria-hidden />
                        <span className="truncate">{draft.replace(/\s+/g, " ")}</span>
                      </span>
                    ) : typers.length > 0 ? (
                      <span className="truncate font-medium text-ok">typing…</span>
                    ) : mine && c.lastMessage ? (
                      <>
                        {c.lastMessage.isRead ? (
                          <CheckCheck size={12} className="shrink-0 text-accent-text/80" aria-label="Read" />
                        ) : (
                          <Check size={12} className="shrink-0 text-muted" aria-label="Delivered" />
                        )}
                        <span className="truncate">{preview(c).replace(/^You:\s*/, "") || "Sent"}</span>
                      </>
                    ) : (
                      <span className={`truncate ${hasUnread ? "font-medium text-ink/80" : ""}`}>{preview(c)}</span>
                    )}
                  </span>
                  {hasUnread && (
                    <span
                      title={(c.mentions ?? 0) > 0 ? `${c.mentions} unread message(s) mention you` : `${c.unread} unread`}
                      className={`grid min-w-[19px] shrink-0 place-items-center rounded-full px-1.5 py-0.5 text-[9.5px] font-bold tabular-nums ${
                        (c.mentions ?? 0) > 0 ? "bg-amber-500 text-white" : "bg-accent text-white shadow-[0_0_6px_rgb(var(--accent)/0.4)]"
                      }`}
                    >
                      {(c.mentions ?? 0) > 0 ? `@${c.mentions > 9 ? "9+" : c.mentions}` : c.unread > 99 ? "99+" : c.unread}
                    </span>
                  )}
                </span>
              </span>
            </button>
          );
        })}
        {filtered.length === 0 && (
          <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-[14px] bg-accent-surface text-accent-text ring-1 ring-accent/15 glow-accent">
              {query ? <Search size={18} /> : <MessageSquarePlus size={18} />}
            </span>
            <p className="mt-0.5 text-[13px] font-semibold text-ink">{query ? "No matches" : "No conversations yet"}</p>
            <p className="max-w-[220px] text-[11px] leading-relaxed text-muted">
              {query
                ? `Nothing matches “${query}”. Try a different name or message.`
                : "Start a direct message or create a group to get talking."}
            </p>
            {!query && (
              <button type="button" onClick={() => setShowNew(true)} className="btn-primary mt-1 px-3.5 py-2 text-[12px]">
                <Plus size={14} /> New conversation
              </button>
            )}
          </div>
        )}

        {/* discovery at the end of the list — not stealing space up top */}
        {!showArchived && tab === "all" && !query && (
          <PeopleRail
            meId={user?.id}
            onNewDM={(id) => {
              onNewDM(id);
              setShowNew(false);
            }}
            onOpenProfile={onOpenProfile}
            refreshKey={peopleRefreshKey}
          />
        )}
      </div>

      {/* new-chat modal */}
      {showNew && (
        <div
          className="fixed inset-0 z-40 grid animate-fade-in place-items-center bg-black/50 p-4 backdrop-blur-md"
          onClick={() => setShowNew(false)}
        role="dialog"
        aria-modal="true"
        aria-label="Start a conversation"
      >
        <div
            ref={newModalRef}
            className="frosted-card flex max-h-[86vh] w-full max-w-[420px] flex-col overflow-hidden rounded-[22px] shadow-float animate-pop-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-line/50 px-4 pb-3 pt-3.5">
              <div>
                <h3 className="text-[14px] font-semibold tracking-tight text-ink">New conversation</h3>
                <p className="mt-0.5 text-[11px] text-muted">Start a direct message or create a group room.</p>
              </div>
              <button type="button" onClick={() => setShowNew(false)} aria-label="Close" className="icon-btn -mr-2 -mt-1 h-8 w-8">
                <X size={17} />
              </button>
            </div>

            <div className="slim-scroll flex-1 overflow-y-auto px-5 py-4">
              {followReqs.length > 0 && (
                <div className="mb-4 rounded-[12px] border border-accent/20 bg-accent-surface/70 p-2">
                  <p className="flex items-center gap-1.5 px-1.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-accent-text">
                    <UserPlus size={12} /> Follow requests
                    <span className="ml-auto rounded-full bg-accent px-1.5 text-[9.5px] font-bold tabular-nums text-white">
                      {followReqs.length}
                    </span>
                  </p>
                  <div className="slim-scroll max-h-40 space-y-1 overflow-y-auto">
                    {followReqs.map((u) => (
                      <div key={u.id} className="flex items-center gap-2 rounded-lg bg-shell/50 px-2 py-1.5">
                        <Avatar user={u} size={27} />
                        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink">{u.username}</span>
                        <button
                          type="button"
                          onClick={() => actFollowReq(u.id, true)}
                          className="shrink-0 rounded-lg bg-accent px-2.5 py-1 text-[10.5px] font-semibold text-white transition hover:bg-accent-hover active:scale-95"
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          onClick={() => actFollowReq(u.id, false)}
                          className="shrink-0 rounded-lg border border-line px-2.5 py-1 text-[10.5px] font-semibold text-muted transition hover:bg-hover hover:text-ink active:scale-95"
                        >
                          Decline
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex h-9 items-center gap-2 rounded-[11px] border border-line/70 bg-panel px-2.5 transition focus-within:border-accent/40 focus-within:ring-2 focus-within:ring-accent/15">
                <Search size={14} className="text-muted" />
                <input
                  ref={newModalSearchRef}
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                  placeholder="Search people by @handle"
                  className="h-full w-full bg-transparent text-[12.5px] text-ink outline-none placeholder:text-muted/70"
                />
                {userQuery && (
                  <button type="button" onClick={() => setUserQuery("")} aria-label="Clear search" className="text-muted hover:text-ink">
                    <X size={13} />
                  </button>
                )}
              </div>

              <div className="pt-4">
                <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">
                  {userQuery.trim() ? `Results · ${people.length}` : `People you may know · ${people.length}`}
                </p>
                <div className="slim-scroll mt-2 max-h-48 space-y-0.5 overflow-y-auto rounded-xl border border-line/70 bg-raised/30 p-1">
                  {people.map((u) => {
                    const online = (presence[u.id]?.status ?? u.status) === "ONLINE";
                    const subline =
                      u.theyFollow === "accepted"
                        ? "Follows you"
                        : u.theyFollow === "pending"
                          ? "Sent you a follow request"
                          : (u.mutuals ?? 0) > 0
                            ? `${u.mutuals} mutual room${u.mutuals === 1 ? "" : "s"}`
                            : `@${u.username}`;
                    return (
                      <button
                        type="button"
                        key={u.id}
                        onClick={async () => {
                          await onNewDM(u.id);
                          setShowNew(false);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition hover:bg-hover"
                      >
                        <Avatar user={u} online={online} size={32} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1">
                            <span className="truncate text-[12px] font-medium text-ink">{u.username}</span>
                            {u.isPrivate && <Lock size={10} className="shrink-0 text-muted" />}
                          </span>
                          <span className="block truncate text-[10px] text-muted">{subline}</span>
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-medium ${
                            online ? "bg-ok/10 text-ok" : "bg-ink/[0.045] text-muted"
                          }`}
                        >
                          {online ? "Online" : timeAgo(presence[u.id]?.lastSeen ?? u.lastSeen) || "Offline"}
                        </span>
                      </button>
                    );
                  })}
                  {people.length === 0 && (
                    <p className="p-4 text-center text-[11px] text-muted">
                      {peopleLoading
                        ? "Searching…"
                        : userQuery.trim()
                          ? `No people match “${userQuery}”.`
                          : "No suggestions right now."}
                    </p>
                  )}
                </div>
              </div>

              <div className="mt-4 border-t border-line/60 pt-4">
                <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">
                  <Users size={12} /> Group room
                </p>
                <div className="mt-2 flex gap-2">
                  <input
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        createGroup();
                      }
                    }}
                    placeholder="Group name, e.g. design-crit"
                    maxLength={60}
                    className="field min-w-0 flex-1"
                  />
                  <button
                    type="button"
                    onClick={createGroup}
                    disabled={!groupName.trim() || creating}
                    className="btn-primary shrink-0 px-4"
                  >
                    {creating ? "Creating…" : "Create"}
                  </button>
                </div>
                {picked.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {picked.map((id) => {
                      const u = knownPeopleRef.current.get(id);
                      if (!u) return null;
                      return (
                        <span
                          key={id}
                          className="inline-flex items-center gap-1 rounded-full bg-accent/15 py-1 pl-2.5 pr-1.5 text-[10.5px] font-medium text-accent-text ring-1 ring-accent/20"
                        >
                          {u.username}
                          <button
                            type="button"
                            onClick={() => setPicked((p) => p.filter((x) => x !== id))}
                            aria-label={`Remove ${u.username}`}
                            className="rounded-full p-0.5 hover:bg-accent/15"
                          >
                            <X size={11} />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {people.map((u) => {
                    const on = picked.includes(u.id);
                    return (
                      <button
                        type="button"
                        key={u.id}
                        onClick={() => setPicked((p) => (on ? p.filter((x) => x !== u.id) : [...p, u.id]))}
                        aria-pressed={on}
                        className={`rounded-full border px-2.5 py-1 text-[10.5px] font-medium transition active:scale-95 ${
                          on
                            ? "border-accent/40 bg-accent/15 text-accent-text"
                            : "border-line bg-transparent text-muted hover:bg-hover hover:text-ink"
                        }`}
                      >
                        {u.username}
                      </button>
                    );
                  })}
                </div>
                {createError && <p className="mt-2 text-[11px] text-red-400">{createError}</p>}
                <p className="mt-2 text-[10px] leading-relaxed text-muted">
                  Pick members from the list — search to find more — then create. You can add people later too.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* conversation row context menu (right-click) */}
      {ctxMenu &&
        (() => {
          const c = channelById.get(ctxMenu.channelId);
          if (!c) return null;
          const item =
            "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[12px] text-ink/85 transition hover:bg-hover hover:text-ink";
          return (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setCtxMenu(null)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setCtxMenu(null);
                }}
              />
              <div
                role="menu"
                className="menu fixed z-50 w-56 animate-pop-in"
                style={{
                  left: Math.max(8, Math.min(ctxMenu.x, window.innerWidth - 240)),
                  top: Math.max(8, Math.min(ctxMenu.y, window.innerHeight - 140)),
                }}
              >
                {(c.unread ?? 0) > 0 && (
                  <button
                    role="menuitem"
                    onClick={() => {
                      onMarkRead?.(c.id);
                      setCtxMenu(null);
                    }}
                    className={item}
                  >
                    <CheckCheck size={16} /> Mark as read
                  </button>
                )}
                <button
                  role="menuitem"
                  onClick={() => {
                    onToggleMute?.(c.id, !c.muted);
                    setCtxMenu(null);
                  }}
                  className={item}
                >
                  {c.muted ? <Volume2 size={16} /> : <VolumeX size={16} />}
                  {c.muted ? "Unmute" : "Mute"} notifications
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    onToggleArchive?.(c.id, !c.archived);
                    setCtxMenu(null);
                  }}
                  className={item}
                >
                  {c.archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
                  {c.archived ? "Unarchive" : "Archive"}
                </button>
                {!c.isGroup && (
                  <>
                    <div className="my-1 h-px bg-line/80" />
                    <button
                      role="menuitem"
                      onClick={() => {
                        onDeleteChannel?.(c.id);
                        setCtxMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[12px] text-red-300 transition hover:bg-red-500/10"
                    >
                      <Trash2 size={16} /> Delete conversation
                    </button>
                  </>
                )}
              </div>
            </>
          );
        })()}
    </div>
  );
}
