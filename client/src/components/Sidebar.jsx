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
  Sparkles,
  Command,
  Sun,
  Moon,
} from "lucide-react";
import { isDark, setTheme } from "../lib/theme.js";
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
      <mark className="rounded bg-blue-500/30 px-1 text-blue-200">{text.slice(i, i + q.length)}</mark>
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
  const [dark, setDark] = useState(() => isDark());
  const [tab, setTab] = useState("all");
  const [profileMenu, setProfileMenu] = useState(false);
  const [query, setQuery] = useState("");
  const [msgResults, setMsgResults] = useState([]);
  const [msgSearching, setMsgSearching] = useState(false);
  const [ctxMenu, setCtxMenu] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [userQuery, setUserQuery] = useState("");
  const [people, setPeople] = useState([]);
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [followReqs, setFollowReqs] = useState([]);
  const [groupName, setGroupName] = useState("");
  const [picked, setPicked] = useState([]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const newModalSearchRef = useRef(null);
  const newModalRef = useRef(null);
  useFocusTrap(newModalRef, showNew);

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
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    function onTheme() {
      setDark(isDark());
    }
    window.addEventListener("hearth:theme", onTheme);
    return () => window.removeEventListener("hearth:theme", onTheme);
  }, []);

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
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const [, setNow] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setNow((x) => x + 1), 30000);
    return () => clearInterval(t);
  }, []);

  const activeChannels = useMemo(() => channels.filter((c) => !c.archived), [channels]);
  const requestChannels = useMemo(() => activeChannels.filter((c) => c.isRequest), [activeChannels]);
  const conversationChannels = useMemo(() => activeChannels.filter((c) => !c.isRequest), [activeChannels]);
  const archivedCount = channels.length - activeChannels.length;

  const sumUnread = (list) => list.reduce((n, c) => n + (c.unread ?? 0), 0);
  const counts = useMemo(
    () => ({
      all: sumUnread(conversationChannels),
      dms: sumUnread(conversationChannels.filter((c) => !c.isGroup)),
      groups: sumUnread(conversationChannels.filter((c) => c.isGroup)),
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
    list.sort(
      (a, b) =>
        new Date(b.lastMessage?.createdAt ?? 0) - new Date(a.lastMessage?.createdAt ?? 0)
    );
    return list;
  }, [channels, tab, query, showArchived]);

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

  const knownPeopleRef = useRef(new Map());
  for (const u of people) knownPeopleRef.current.set(u.id, u);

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
    <div className="flex h-full min-h-0 flex-col border-r border-line/70 bg-shell">
      {/* Top bar: Brand + Profile + Action buttons */}
      <header className="gradient-header flex h-14 shrink-0 items-center justify-between gap-3 px-4">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-blue-500 to-blue-700 text-white shadow-md shadow-blue-500/25 glow-accent">
            <MessageCircleHeart size={18} strokeWidth={2.2} />
          </span>
          <div className="min-w-0">
            <h1 className="flex items-center gap-1 text-[16px] font-extrabold tracking-tight text-ink">
              hearth<span className="text-blue-500">.</span>
            </h1>
            <p
              className={`flex items-center gap-1.5 text-[10.5px] font-medium leading-none ${
                connected ? "text-muted" : "text-amber-400"
              }`}
            >
              <span
                aria-hidden
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  connected ? "presence-dot-live bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.7)]" : "animate-pulse bg-amber-400"
                }`}
              />
              <span className="truncate">{connected ? `@${user?.username}` : "Reconnecting…"}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {counts.unread > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              title="Mark all as read"
              aria-label="Mark all conversations as read"
              className="icon-btn h-8 w-8 text-muted hover:text-blue-400"
            >
              <CheckCheck size={16} />
            </button>
          )}

          <button
            type="button"
            onClick={() => setTheme(!isDark())}
            title={dark ? "Switch to light mode" : "Switch to dark mode"}
            aria-label="Toggle theme"
            className="icon-btn h-8 w-8 text-muted hover:text-blue-400 hover:bg-hover"
          >
            {dark ? <Sun size={16} className="text-amber-400" /> : <Moon size={16} className="text-blue-400" />}
          </button>

          <button
            type="button"
            onClick={() => setShowNew(true)}
            title="Start new conversation"
            aria-label="Start new conversation"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-gradient-to-r from-blue-600 to-blue-700 text-white shadow-md shadow-blue-600/30 transition hover:from-blue-500 hover:to-blue-600 hover:shadow-blue-500/40 hover:scale-105 active:scale-95"
          >
            <MessageSquarePlus size={16} strokeWidth={2.2} />
          </button>

          {/* User Profile avatar toggle */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setProfileMenu((o) => !o)}
              title="Account settings & profile"
              aria-label="Open account menu"
              aria-expanded={profileMenu}
              className="rounded-full ring-offset-2 ring-offset-shell transition hover:ring-2 hover:ring-blue-500 active:scale-95"
            >
              <Avatar user={user} size={32} online={connected} ringClass="ring-1 ring-blue-500/30" />
            </button>
            {profileMenu && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setProfileMenu(false)} aria-hidden />
                <div className="menu absolute right-0 top-[calc(100%+10px)] z-50 w-64 animate-pop-in border border-blue-500/20 bg-panel/95 p-1.5 shadow-2xl backdrop-blur-xl">
                  <div className="flex items-center gap-3 rounded-xl bg-raised/50 p-2.5">
                    <Avatar user={user} size={36} online={connected} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-bold text-ink">{user?.username}</p>
                      <p className="truncate text-[11px] text-muted">{connected ? "Connected" : "Reconnecting…"}</p>
                    </div>
                  </div>
                  <div className="my-1.5 h-px bg-line/80" />
                  <button
                    type="button"
                    className="menu-item hover:bg-blue-600/10 hover:text-blue-400"
                    onClick={() => {
                      setTheme(!isDark());
                    }}
                  >
                    {dark ? <Sun size={15} className="text-amber-400" /> : <Moon size={15} className="text-blue-400" />}
                    <span>{dark ? "Switch to Light Mode" : "Switch to Dark Mode"}</span>
                  </button>
                  <button
                    type="button"
                    className="menu-item hover:bg-blue-600/10 hover:text-blue-300"
                    onClick={() => {
                      setProfileMenu(false);
                      onOpenSettings();
                    }}
                  >
                    <Settings size={15} className="text-blue-400" />
                    Preferences & Settings
                  </button>
                  <button
                    type="button"
                    className="menu-item text-red-400 hover:bg-red-500/10 hover:text-red-300"
                    onClick={logout}
                  >
                    <LogOut size={15} />
                    Sign out
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Search Input Bar */}
      <div className="shrink-0 px-3.5 pt-3 pb-1">
        <div className="flex h-10 w-full items-center gap-2.5 rounded-xl border border-line/80 bg-raised/60 px-3 transition-all duration-200 focus-within:border-blue-500/60 focus-within:bg-panel focus-within:ring-4 focus-within:ring-blue-500/15 focus-within:shadow-[0_0_20px_-3px_rgba(59,130,246,0.25)]">
          <Search size={15} className="shrink-0 text-muted" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats or messages..."
            aria-label="Search conversations and messages"
            className="h-full w-full bg-transparent text-[13px] text-ink outline-none placeholder:text-muted/60"
          />
          {!query && (
            <kbd
              title="Press / or Ctrl+K to search"
              className="shrink-0 rounded-md border border-line bg-panel/80 px-1.5 py-0.5 text-[9.5px] font-bold text-muted/80 shadow-xs"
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

      {/* Stories / Notes Rail */}
      <NotesRail
        me={user}
        channels={channels}
        presence={presence}
        onSelect={onSelect}
        onNewDM={onNewDM}
        onOpenNote={onOpenNote}
      />

      {/* Segmented Filter Tabs */}
      <div className="shrink-0 border-b border-line/70 px-3.5 pb-2.5 pt-1.5" role="tablist" aria-label="Filter conversations">
        <div className="grid grid-cols-3 gap-1 rounded-xl border border-line/80 bg-raised/70 p-1">
          {TABS.map(([k, label]) => {
            const on = tab === k;
            const n = counts[k];
            return (
              <button
                key={k}
                role="tab"
                aria-selected={on}
                onClick={() => setTab(k)}
                className={`flex h-7 items-center justify-center gap-1.5 rounded-lg px-2 text-[11.5px] font-semibold transition-all duration-150 ${
                  on
                    ? "bg-gradient-to-r from-blue-600 to-blue-700 text-white shadow-sm shadow-blue-600/30 scale-[1.02]"
                    : "text-muted hover:bg-hover hover:text-ink"
                }`}
              >
                {label}
                {n > 0 && (
                  <span
                    title={`${n} unread in ${label.toLowerCase()}`}
                    className={`rounded-full px-1.5 py-0.2 text-[9px] font-extrabold tabular-nums ${
                      on ? "bg-white text-blue-700" : "bg-blue-600 text-white"
                    }`}
                  >
                    {n > 99 ? "99+" : n}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Global message search results */}
      {(msgResults.length > 0 || msgSearching) && (
        <div className="slim-scroll mt-2 max-h-[38%] shrink-0 overflow-y-auto px-2" role="list" aria-label="Message results">
          <p className="px-3 pb-1.5 pt-1 text-[10px] font-bold uppercase tracking-[0.14em] text-blue-400">
            Messages{msgSearching ? " · searching…" : ` · ${msgResults.length} found`}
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
                className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-hover/70 active:bg-hover"
              >
                {c?.isGroup ? (
                  <ChannelAvatar channel={c} size={32} />
                ) : (
                  <Avatar user={m.sender ?? { username: "?" }} size={32} />
                )}
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-[12.5px] font-bold text-white">
                      {c?.name ?? "Conversation"}
                    </span>
                    <span className="shrink-0 text-[10px] tabular-nums text-muted">{timeAgo(m.createdAt)}</span>
                  </span>
                  <span className="mt-0.5 block truncate text-[11.5px] text-muted">
                    <span className="font-semibold text-ink/80">{m.sender?.username ?? ""}: </span>
                    <Snippet text={m.content} q={query.trim()} />
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Archived section button */}
      {(archivedCount > 0 || showArchived) && (
        <button
          type="button"
          onClick={() => setShowArchived((s) => !s)}
          className="mx-2.5 mt-2 flex items-center gap-2 rounded-xl border border-line/70 bg-panel/60 px-3 py-1.5 text-[11px] font-semibold text-muted transition hover:border-blue-500/30 hover:bg-hover hover:text-ink"
        >
          {showArchived ? (
            <>
              <ArrowLeft size={13} className="text-blue-400" /> Back to active chats
            </>
          ) : (
            <>
              <Archive size={13} className="text-blue-400" /> Archived Conversations
              <span className="ml-auto rounded-full bg-blue-600/20 px-2 py-0.5 text-[9.5px] font-bold text-blue-300">
                {archivedCount}
              </span>
            </>
          )}
        </button>
      )}

      {/* Main Conversation List */}
      <div className="slim-scroll min-h-0 flex-1 space-y-1 overflow-y-auto px-2.5 pb-4 pt-2" role="list" aria-label="Conversations">
        {!showArchived && tab !== "groups" && requestChannels.length > 0 && (
          <div className="mb-2 rounded-2xl border border-blue-500/25 bg-blue-950/20 p-2 shadow-sm">
            <p className="flex items-center gap-2 px-2 py-1 text-[10.5px] font-bold uppercase tracking-[0.12em] text-blue-300">
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-lg bg-blue-600/30 text-blue-300">
                <Inbox size={12} />
              </span>
              Message Requests
              <span className="ml-auto rounded-full bg-blue-600 px-2 py-0.5 text-[9.5px] font-extrabold text-white">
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
                  className="mt-1 flex w-full items-center gap-2.5 rounded-xl p-2 text-left transition hover:bg-blue-900/30"
                >
                  <Avatar user={c.peer} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] font-bold text-white">{c.name}</span>
                    <span className="block truncate text-[11px] text-muted">
                      {c.lastMessage?.content || "Sent you messages"}
                    </span>
                  </span>
                  {hasUnread && (
                    <span className="shrink-0 rounded-full bg-blue-600 px-2 py-0.5 text-[9.5px] font-bold text-white">
                      {c.unread > 9 ? "9+" : c.unread}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {filtered.map((c, rowIdx) => {
          const active = c.id === activeId;
          const typers = typingByChannel[c.id] ?? [];
          const hasUnread = (c.unread ?? 0) > 0;
          const mine = c.lastMessage?.senderId === user.id;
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
              style={rowIdx < 12 ? { animationDelay: `${rowIdx * 20}ms` } : undefined}
              className={`group relative flex w-full items-center gap-3 overflow-hidden rounded-2xl py-2.5 pl-3 pr-3 text-left transition-all duration-150 ${
                rowIdx < 12 ? "animate-fade-in" : ""
              } ${
                active
                  ? "bg-gradient-to-r from-blue-600/20 via-blue-900/10 to-transparent border border-blue-500/30 shadow-md shadow-blue-950/40"
                  : "hover:bg-hover/70 hover:border-line active:bg-hover border border-transparent"
              }`}
            >
              {/* Active neon indicator strip */}
              {active && (
                <span
                  aria-hidden
                  className="absolute inset-y-1.5 left-0 w-1 rounded-r-full bg-blue-500 shadow-[0_0_10px_rgba(59,130,246,0.8)]"
                />
              )}

              {/* Unread dot */}
              {!active && hasUnread && (
                <span
                  aria-hidden
                  className="absolute left-1 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.8)]"
                />
              )}

              {c.isGroup ? (
                <ChannelAvatar channel={c} size={40} />
              ) : (
                <Avatar user={c.peer ?? { username: c.name }} online={isOnline(c)} size={40} ringClass={active ? "ring-2 ring-blue-500" : ""} />
              )}

              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span
                    className={`truncate text-[13px] tracking-tight ${
                      active || hasUnread ? "font-bold text-white" : "font-medium text-ink/90"
                    }`}
                  >
                    {c.name}
                    {c.muted && <VolumeX size={12} className="ml-1.5 inline-block -mt-0.5 shrink-0 text-muted" aria-label="Muted" />}
                    {c.pins > 0 && (
                      <Pin size={11} className="ml-1.5 inline-block -mt-0.5 shrink-0 text-blue-400" aria-label="Has pinned messages" />
                    )}
                  </span>
                  {draft ? (
                    <span className="shrink-0 text-[9.5px] font-bold uppercase tracking-wider text-amber-400">Draft</span>
                  ) : (
                    c.lastMessage && (
                      <span
                        title={new Date(c.lastMessage.createdAt).toLocaleString()}
                        className={`shrink-0 text-[10px] font-medium tabular-nums ${
                          hasUnread ? "font-bold text-blue-400" : "text-muted"
                        }`}
                      >
                        {listStamp(c.lastMessage.createdAt)}
                      </span>
                    )
                  )}
                </span>

                <span className="mt-0.5 flex items-center justify-between gap-2">
                  <span className={`flex min-w-0 items-center gap-1.5 truncate text-[11.5px] ${active ? "text-blue-100/90" : "text-muted"}`}>
                    {draft ? (
                      <span className="flex min-w-0 items-center gap-1 text-amber-400 font-medium">
                        <Pencil size={11} className="shrink-0" aria-hidden />
                        <span className="truncate">{draft.replace(/\s+/g, " ")}</span>
                      </span>
                    ) : typers.length > 0 ? (
                      <span className="truncate font-semibold text-emerald-400 flex items-center gap-1">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-ping" />
                        typing…
                      </span>
                    ) : mine && c.lastMessage ? (
                      <>
                        {c.lastMessage.isRead ? (
                          <CheckCheck size={14} className="shrink-0 text-sky-400" aria-label="Read" />
                        ) : (
                          <Check size={14} className="shrink-0 text-muted" aria-label="Delivered" />
                        )}
                        <span className="truncate">{preview(c).replace(/^You:\s*/, "") || "Sent"}</span>
                      </>
                    ) : (
                      <span className={`truncate ${hasUnread ? "font-semibold text-ink" : ""}`}>{preview(c)}</span>
                    )}
                  </span>

                  {hasUnread && (
                    <span
                      title={(c.mentions ?? 0) > 0 ? `${c.mentions} unread mentions` : `${c.unread} unread`}
                      className={`grid min-w-[20px] shrink-0 place-items-center rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums text-white ${
                        (c.mentions ?? 0) > 0
                          ? "bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.5)]"
                          : "bg-blue-600 shadow-[0_0_10px_rgba(37,99,235,0.6)]"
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
          <div className="flex flex-col items-center gap-2.5 px-6 py-12 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl border border-blue-500/25 bg-blue-600/10 text-blue-400 shadow-lg glow-accent">
              {query ? <Search size={20} /> : <MessageSquarePlus size={20} />}
            </span>
            <p className="text-[14px] font-bold text-white">{query ? "No results found" : "No active chats yet"}</p>
            <p className="max-w-[220px] text-[11.5px] leading-relaxed text-muted">
              {query
                ? `Nothing matches “${query}”. Try another keyword.`
                : "Start a direct message or create a group room to begin."}
            </p>
            {!query && (
              <button
                type="button"
                onClick={() => setShowNew(true)}
                className="btn-primary mt-2 gap-2 px-4 py-2 text-[12px]"
              >
                <Plus size={15} /> New conversation
              </button>
            )}
          </div>
        )}

        {/* Discovery at the bottom */}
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

      {/* New Chat Modal */}
      {showNew && (
        <div
          className="fixed inset-0 z-50 grid animate-fade-in place-items-center bg-black/70 p-4 backdrop-blur-md"
          onClick={() => setShowNew(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Start a conversation"
        >
          <div
            ref={newModalRef}
            className="frosted-card flex max-h-[86vh] w-full max-w-[440px] flex-col overflow-hidden rounded-[26px] border border-blue-500/25 shadow-2xl animate-pop-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-line/70 px-5 py-4">
              <div>
                <h3 className="text-[15px] font-bold tracking-tight text-white">New Conversation</h3>
                <p className="mt-0.5 text-[11px] text-muted">Start a 1-on-1 direct message or create a group room.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowNew(false)}
                aria-label="Close"
                className="icon-btn-sm"
              >
                <X size={18} />
              </button>
            </div>

            <div className="slim-scroll flex-1 overflow-y-auto px-5 py-4">
              {followReqs.length > 0 && (
                <div className="mb-4 rounded-2xl border border-blue-500/25 bg-blue-950/30 p-3">
                  <p className="flex items-center gap-1.5 pb-2 text-[10.5px] font-bold uppercase tracking-[0.12em] text-blue-300">
                    <UserPlus size={13} /> Follow Requests
                    <span className="ml-auto rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-extrabold text-white">
                      {followReqs.length}
                    </span>
                  </p>
                  <div className="slim-scroll max-h-40 space-y-1.5 overflow-y-auto">
                    {followReqs.map((u) => (
                      <div key={u.id} className="flex items-center gap-2.5 rounded-xl bg-shell/80 p-2">
                        <Avatar user={u} size={30} />
                        <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-white">{u.username}</span>
                        <button
                          type="button"
                          onClick={() => actFollowReq(u.id, true)}
                          className="shrink-0 rounded-lg bg-blue-600 px-3 py-1 text-[11px] font-bold text-white transition hover:bg-blue-500 active:scale-95"
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          onClick={() => actFollowReq(u.id, false)}
                          className="shrink-0 rounded-lg border border-line px-2.5 py-1 text-[11px] font-semibold text-muted transition hover:bg-hover hover:text-ink active:scale-95"
                        >
                          Decline
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* People Search input */}
              <div className="flex h-10 items-center gap-2.5 rounded-xl border border-line/80 bg-shell px-3 transition focus-within:border-blue-500 focus-within:ring-4 focus-within:ring-blue-500/15">
                <Search size={15} className="text-muted" />
                <input
                  ref={newModalSearchRef}
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                  placeholder="Search users by @handle..."
                  className="h-full w-full bg-transparent text-[13px] text-ink outline-none placeholder:text-muted/60"
                />
                {userQuery && (
                  <button type="button" onClick={() => setUserQuery("")} aria-label="Clear search" className="text-muted hover:text-ink">
                    <X size={14} />
                  </button>
                )}
              </div>

              {/* People Suggestions */}
              <div className="pt-4">
                <p className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-blue-400">
                  {userQuery.trim() ? `Search Results (${people.length})` : `People You May Know (${people.length})`}
                </p>
                <div className="slim-scroll mt-2 max-h-48 space-y-1 overflow-y-auto rounded-2xl border border-line/70 bg-raised/30 p-1.5">
                  {people.map((u) => {
                    const online = (presence[u.id]?.status ?? u.status) === "ONLINE";
                    return (
                      <button
                        type="button"
                        key={u.id}
                        onClick={async () => {
                          await onNewDM(u.id);
                          setShowNew(false);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl p-2 text-left transition hover:bg-hover"
                      >
                        <Avatar user={u} online={online} size={34} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1">
                            <span className="truncate text-[12.5px] font-bold text-white">{u.username}</span>
                            {u.isPrivate && <Lock size={10} className="shrink-0 text-muted" />}
                          </span>
                          <span className="block truncate text-[10.5px] text-muted">@{u.username}</span>
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            online ? "bg-emerald-500/15 text-emerald-400" : "bg-white/5 text-muted"
                          }`}
                        >
                          {online ? "Online" : "Offline"}
                        </span>
                      </button>
                    );
                  })}
                  {people.length === 0 && (
                    <p className="p-4 text-center text-[12px] text-muted">
                      {peopleLoading
                        ? "Searching network…"
                        : userQuery.trim()
                          ? `No users match “${userQuery}”.`
                          : "No suggestions right now."}
                    </p>
                  )}
                </div>
              </div>

              {/* Group Room Creator */}
              <div className="mt-5 border-t border-line/70 pt-4">
                <p className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-blue-400">
                  <Users size={13} /> Create Group Room
                </p>
                <div className="mt-2.5 flex gap-2">
                  <input
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        createGroup();
                      }
                    }}
                    placeholder="Group name (e.g. project-core)"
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
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {picked.map((id) => {
                      const u = knownPeopleRef.current.get(id);
                      if (!u) return null;
                      return (
                        <span
                          key={id}
                          className="inline-flex items-center gap-1 rounded-full border border-blue-500/30 bg-blue-600/20 py-1 pl-3 pr-1.5 text-[11px] font-semibold text-blue-300"
                        >
                          {u.username}
                          <button
                            type="button"
                            onClick={() => setPicked((p) => p.filter((x) => x !== id))}
                            aria-label={`Remove ${u.username}`}
                            className="rounded-full p-0.5 hover:bg-blue-600/30"
                          >
                            <X size={12} />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}

                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {people.map((u) => {
                    const on = picked.includes(u.id);
                    return (
                      <button
                        type="button"
                        key={u.id}
                        onClick={() => setPicked((p) => (on ? p.filter((x) => x !== u.id) : [...p, u.id]))}
                        aria-pressed={on}
                        className={`rounded-full border px-3 py-1 text-[11px] font-medium transition active:scale-95 ${
                          on
                            ? "border-blue-500 bg-blue-600/25 text-blue-300 font-semibold"
                            : "border-line bg-shell/70 text-muted hover:border-blue-500/30 hover:bg-hover hover:text-white"
                        }`}
                      >
                        +{u.username}
                      </button>
                    );
                  })}
                </div>
                {createError && <p className="mt-2 text-[11.5px] text-red-400 font-medium">{createError}</p>}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Context Menu (Right Click on channel row) */}
      {ctxMenu &&
        (() => {
          const c = channelById.get(ctxMenu.channelId);
          if (!c) return null;
          const item =
            "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[12.5px] font-medium text-ink transition hover:bg-hover hover:text-white";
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
                className="menu fixed z-50 w-60 animate-pop-in border border-blue-500/20 shadow-2xl"
                style={{
                  left: Math.max(8, Math.min(ctxMenu.x, window.innerWidth - 250)),
                  top: Math.max(8, Math.min(ctxMenu.y, window.innerHeight - 150)),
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
                    <CheckCheck size={16} className="text-blue-400" /> Mark as read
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
                    <div className="my-1.5 h-px bg-line/80" />
                    <button
                      role="menuitem"
                      onClick={() => {
                        onDeleteChannel?.(c.id);
                        setCtxMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[12.5px] font-medium text-red-400 transition hover:bg-red-500/15"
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
