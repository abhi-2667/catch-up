import { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Hash,
  Plus,
  MessageSquarePlus,
  LogOut,
  X,
  Users,
  Check,
  CheckCheck,
  Camera,
  Trash2,
  Volume2,
  VolumeX,
  Bell,
  BellOff,
  Moon,
  Sun,
  Ban,
  Archive,
  ArchiveRestore,
  ArrowLeft,
} from "lucide-react";
import { useAuth } from "../context/AuthContext.jsx";
import { listStamp, timeAgo } from "./MessageBubble.jsx";
import Avatar from "./Avatar.jsx";
import { api } from "../api.js";
import { isMuted, setMuted } from "../lib/sound.js";
import { isDark, setTheme } from "../lib/theme.js";
import { toast } from "../lib/toast.js";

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
      <mark className="rounded bg-amber-100 px-0.5 text-inherit dark:bg-amber-500/30">{text.slice(i, i + q.length)}</mark>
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
  blockedUsers = [],
  onUnblock,
  onToggleArchive,
  onDeleteChannel,
  onOpenPalette,
  users,
  presence,
  connected,
  typingByChannel = {},
}) {
  const { user, logout, refreshUser } = useAuth();
  const [tab, setTab] = useState("all");
  const [query, setQuery] = useState("");
  const [msgResults, setMsgResults] = useState([]); // global message search
  const [msgSearching, setMsgSearching] = useState(false);
  const [ctxMenu, setCtxMenu] = useState(null); // right-click menu { channelId, x, y }
  const [showBlocked, setShowBlocked] = useState(false);
  const [showArchived, setShowArchived] = useState(false); // archived sidebar section
  const [showNew, setShowNew] = useState(false);
  const [userQuery, setUserQuery] = useState("");
  const [groupName, setGroupName] = useState("");
  const [picked, setPicked] = useState([]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [showProfile, setShowProfile] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState("");
  const [muted, setM] = useState(() => isMuted());
  const [dark, setDarkUI] = useState(() => isDark());
  function flipTheme() {
    const next = !dark;
    setDarkUI(next);
    setTheme(next);
  }
  // the command palette can flip the theme too — stay in sync
  useEffect(() => {
    function onTheme() {
      setDarkUI(isDark());
    }
    window.addEventListener("hearth:theme", onTheme);
    return () => window.removeEventListener("hearth:theme", onTheme);
  }, []);
  const [notify, setNotify] = useState(() => {
    try {
      return localStorage.getItem("hearth.notify") === "1";
    } catch {
      return false;
    }
  });
  const avatarFileRef = useRef(null);
  const newModalSearchRef = useRef(null);

  function flipMute() {
    const next = !muted;
    setMuted(next);
    setM(next);
    toast(next ? "Sounds off" : "Sounds on", "success");
  }

  async function flipNotify() {
    if (!notify) {
      try {
        if ("Notification" in window && Notification.permission === "default") {
          await Notification.requestPermission();
        }
      } catch {}
      try {
        localStorage.setItem("hearth.notify", "1");
      } catch {}
      setNotify(true);
      toast("Background notifications on", "success");
    } else {
      try {
        localStorage.setItem("hearth.notify", "0");
      } catch {}
      setNotify(false);
      toast("Background notifications off");
    }
  }

  async function onPickAvatar(e) {
    const f = e.target.files?.[0];
    if (avatarFileRef.current) avatarFileRef.current.value = "";
    if (!f) return;
    if (!["image/jpeg", "image/png", "image/gif", "image/webp"].includes(f.type)) {
      setAvatarError("Please choose a JPG, PNG, GIF or WebP image.");
      return;
    }
    if (f.size > 10 * 1024 * 1024) {
      setAvatarError("Image is too big (max 10 MB).");
      return;
    }
    setAvatarBusy(true);
    setAvatarError("");
    try {
      const { attachment } = await api.upload(f);
      await api.updateMe({ avatarUrl: attachment.url });
      await refreshUser();
    } catch (err) {
      setAvatarError(err.message || "Upload failed.");
    } finally {
      setAvatarBusy(false);
    }
  }

  async function onRemoveAvatar() {
    setAvatarBusy(true);
    setAvatarError("");
    try {
      await api.updateMe({ avatarUrl: null });
      await refreshUser();
    } catch (err) {
      setAvatarError(err.message || "Couldn't remove photo.");
    } finally {
      setAvatarBusy(false);
    }
  }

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
        setShowProfile(false);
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
  // (counts, tabs, unread pill) is computed over the visible ones
  const activeChannels = useMemo(() => channels.filter((c) => !c.archived), [channels]);
  const archivedCount = channels.length - activeChannels.length;

  const counts = useMemo(
    () => ({
      all: activeChannels.length,
      dms: activeChannels.filter((c) => !c.isGroup).length,
      groups: activeChannels.filter((c) => c.isGroup).length,
      unread: activeChannels.reduce((n, c) => n + (c.unread ?? 0), 0),
    }),
    [activeChannels]
  );

  const filtered = useMemo(() => {
    let list = channels.filter((c) => (showArchived ? c.archived : !c.archived));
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

  const matchingUsers = useMemo(() => {
    const q = userQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) => u.username?.toLowerCase().includes(q) || u.email?.toLowerCase().includes(q)
    );
  }, [users, userQuery]);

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
    <div className="flex h-full flex-col bg-white dark:bg-zinc-900">
      {/* me bar */}
      <div className="flex items-center gap-2 px-4 pb-3 pt-4">
        <button
          onClick={() => setShowProfile(true)}
          title="My profile"
          className="rounded-2xl transition hover:opacity-90 active:scale-95"
        >
          <Avatar user={user} size={40} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
              Messages
            </h1>
            {counts.unread > 0 && (
              <span className="rounded-full bg-indigo-600 px-1.5 py-px text-[11px] font-semibold text-white">
                {counts.unread > 99 ? "99+" : counts.unread}
              </span>
            )}
          </div>
          <p className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
            <span
              className={`h-1.5 w-1.5 rounded-full ${connected ? "bg-emerald-500" : "bg-amber-400 animate-pulse"}`}
            />
            <span className="truncate">
              {connected ? user?.username : "Reconnecting…"}
            </span>
          </p>
        </div>
        {counts.unread > 0 && (
          <button
            onClick={onMarkAllRead}
            title="Mark all as read"
            aria-label="Mark all conversations as read"
            className="rounded-xl p-2.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            <CheckCheck size={19} />
          </button>
        )}
        <button
          onClick={() => setShowNew(true)}
          title="New chat (start a DM or group)"
          aria-label="New chat"
          className="rounded-xl bg-zinc-900 p-3 text-white shadow-sm transition hover:bg-zinc-700 active:scale-95 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
        >
          <MessageSquarePlus size={20} />
        </button>
        <button
          onClick={logout}
          title="Log out"
          aria-label="Log out"
          className="rounded-xl p-2.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          <LogOut size={19} />
        </button>
      </div>

      {/* search */}
      <div className="px-4">
        <div className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 transition focus-within:border-indigo-300 focus-within:bg-white focus-within:ring-4 focus-within:ring-indigo-100 dark:border-zinc-700 dark:bg-zinc-800/60 dark:focus-within:border-indigo-500 dark:focus-within:bg-zinc-800">
          <Search size={17} className="shrink-0 text-zinc-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats, people, messages"
            aria-label="Search conversations"
            className="w-full bg-transparent text-[13px] text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
          {query && (
            <button
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="rounded-md p-1 text-zinc-400 hover:bg-zinc-200/60 hover:text-zinc-700 dark:hover:bg-zinc-700 dark:hover:text-zinc-200"
            >
              <X size={16} />
            </button>
          )}
          {!query && onOpenPalette && (
            <button
              onClick={onOpenPalette}
              title="Command palette (Ctrl/⌘ + K)"
              aria-label="Open command palette"
              className="shrink-0 rounded-md bg-zinc-100 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-400 transition hover:text-zinc-600 dark:bg-zinc-800 dark:hover:text-zinc-300"
            >
              ⌘K
            </button>
          )}
        </div>
      </div>

      {/* tabs */}
      <div className="px-4 pt-3" role="tablist" aria-label="Filter conversations">
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-zinc-100 p-1 text-[13px] font-medium dark:bg-zinc-800">
          {TABS.map(([k, label]) => {
            const on = tab === k;
            const n = counts[k];
            return (
              <button
                key={k}
                role="tab"
                aria-selected={on}
                onClick={() => setTab(k)}
                className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 transition ${
                  on
                    ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-zinc-50"
                    : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                }`}
              >
                {label}
                <span
                  className={`rounded-full px-1.5 text-[11px] font-semibold tabular-nums ${
                    on ? "bg-zinc-100 text-zinc-600 dark:bg-zinc-600 dark:text-zinc-200" : "text-zinc-400"
                  }`}
                >
                  {n}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* global message search results — click jumps to the message */}
      {(msgResults.length > 0 || msgSearching) && (
        <div className="slim-scroll mt-3 max-h-[38%] shrink-0 overflow-y-auto px-2" role="list" aria-label="Message results">
          <p className="px-3 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Messages{msgSearching ? " · searching…" : ""}
          </p>
          {msgResults.map((m) => {
            const c = channelById.get(m.channelId);
            return (
              <button
                key={m.id}
                role="listitem"
                onClick={() => {
                  onJumpToMessage?.(m.channelId, m.id);
                  setQuery("");
                }}
                title={`Jump to message in ${c?.name ?? "conversation"}`}
                className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2 text-left transition hover:bg-zinc-100/80 active:bg-zinc-100 dark:hover:bg-zinc-800 dark:active:bg-zinc-800"
              >
                {c?.isGroup ? (
                  <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                    <Hash size={15} />
                  </span>
                ) : (
                  <Avatar user={m.sender ?? { username: "?" }} size={32} />
                )}
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">
                      {c?.name ?? "Conversation"}
                    </span>
                    <span className="shrink-0 text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">{timeAgo(m.createdAt)}</span>
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-zinc-500 dark:text-zinc-400">
                    <span className="font-medium text-zinc-600 dark:text-zinc-300">{m.sender?.username ?? ""}: </span>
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
          onClick={() => setShowArchived((s) => !s)}
          className="mx-2 mt-2 flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800"
        >
          {showArchived ? (
            <>
              <ArrowLeft size={14} /> Back to chats
            </>
          ) : (
            <>
              <Archive size={14} /> Archived
              <span className="rounded-full bg-zinc-100 px-1.5 text-[10px] tabular-nums dark:bg-zinc-800">
                {archivedCount}
              </span>
            </>
          )}
        </button>
      )}

      {/* list */}
      <div className="slim-scroll mt-2 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3" role="list">
        {filtered.map((c) => {
          const active = c.id === activeId;
          const typers = typingByChannel[c.id] ?? [];
          const hasUnread = (c.unread ?? 0) > 0;
          const mine = c.lastMessage?.senderId === user.id;
          return (
            <button
              key={c.id}
              role="listitem"
              onClick={() => onSelect(c.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                setCtxMenu({ channelId: c.id, x: e.clientX, y: e.clientY });
              }}
              aria-current={active ? "true" : undefined}
              className={`group flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition ${
                active
                  ? "bg-zinc-900 text-white shadow-sm dark:bg-white dark:text-zinc-900"
                  : "hover:bg-zinc-100/80 active:bg-zinc-100 dark:hover:bg-zinc-800 dark:active:bg-zinc-800"
              }`}
            >
              {c.isGroup ? (
                <span
                  className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${
                    active
                      ? "bg-white/15 text-white dark:bg-zinc-900/10 dark:text-zinc-900"
                      : "bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300"
                  }`}
                >
                  <Hash size={20} />
                </span>
              ) : (
                <Avatar user={c.peer ?? { username: c.name }} online={isOnline(c)} size={44} />
              )}
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span
                    className={`truncate text-sm tracking-tight ${
                      active
                        ? "font-semibold text-white dark:text-zinc-900"
                        : hasUnread
                          ? "font-semibold text-zinc-900 dark:text-zinc-50"
                          : "font-medium text-zinc-900 dark:text-zinc-100"
                    }`}
                  >
                    {c.isGroup ? c.name : c.name}
                    {c.muted && <VolumeX size={13} className="ml-1 inline-block -mt-0.5 shrink-0 text-zinc-400" aria-label="Muted" />}
                  </span>
                  {c.lastMessage && (
                    <span
                      title={new Date(c.lastMessage.createdAt).toLocaleString()}
                      className={`shrink-0 text-[11px] tabular-nums ${
                        active
                          ? "text-white/60 dark:text-zinc-600"
                          : hasUnread
                            ? "font-semibold text-indigo-600 dark:text-indigo-400"
                            : "text-zinc-500 dark:text-zinc-400"
                      }`}
                    >
                      {listStamp(c.lastMessage.createdAt)}
                    </span>
                  )}
                </span>
                <span className="mt-0.5 flex items-center justify-between gap-2">
                  <span
                    className={`flex min-w-0 items-center gap-1 truncate text-[13px] ${
                      active ? "text-white/70 dark:text-zinc-600" : "text-zinc-500 dark:text-zinc-400"
                    }`}
                  >
                    {typers.length > 0 ? (
                      <span className={`truncate font-medium ${active ? "text-emerald-300" : "text-emerald-600 dark:text-emerald-400"}`}>
                        typing…
                      </span>
                    ) : mine && c.lastMessage ? (
                      <>
                        {c.lastMessage.isRead ? (
                          <CheckCheck size={16} className={`shrink-0 ${active ? "text-sky-300 dark:text-sky-600" : "text-sky-500"}`} />
                        ) : (
                          <Check size={16} className="shrink-0 text-zinc-400" />
                        )}
                        <span className="truncate">{preview(c).replace(/^You:\s*/, "") || "Sent"}</span>
                      </>
                    ) : (
                      <span className={`truncate ${hasUnread && !active ? "font-medium text-zinc-800 dark:text-zinc-100" : ""}`}>
                        {preview(c)}
                      </span>
                    )}
                  </span>
                  {hasUnread && (
                    <span
                      title={(c.mentions ?? 0) > 0 ? `${c.mentions} unread message(s) mention you` : `${c.unread} unread`}
                      className={`grid min-w-[22px] shrink-0 place-items-center rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                        (c.mentions ?? 0) > 0
                          ? active
                            ? "bg-white text-amber-700 dark:bg-zinc-900 dark:text-amber-300"
                            : "bg-amber-500 text-white"
                          : active
                            ? "bg-white text-zinc-900 dark:bg-zinc-900 dark:text-white"
                            : "bg-indigo-600 text-white"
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
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-zinc-100 text-zinc-400 dark:bg-zinc-800 dark:text-zinc-500">
              {query ? <Search size={24} /> : <MessageSquarePlus size={24} />}
            </span>
            <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">
              {query ? "No matches" : "No conversations yet"}
            </p>
            <p className="max-w-[240px] text-[13px] leading-relaxed text-zinc-500 dark:text-zinc-400">
              {query
                ? `Nothing matches “${query}”. Try a different name or message.`
                : "Start a direct message or create a group to get talking."}
            </p>
            {!query && (
              <button
                onClick={() => setShowNew(true)}
                className="mt-1 inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 px-3.5 py-2 text-[13px] font-medium text-white transition hover:bg-zinc-700 active:scale-95 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
              >
                <Plus size={17} /> New conversation
              </button>
            )}
          </div>
        )}
      </div>

      {/* new-chat modal */}
      {showNew && (
        <div
          className="fixed inset-0 z-40 grid place-items-center bg-zinc-950/45 p-4 backdrop-blur-[2px] animate-fade-in"
          onClick={() => setShowNew(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Start a conversation"
        >
          <div
            className="max-h-[86vh] w-full max-w-md overflow-hidden rounded-3xl border border-zinc-200 bg-white shadow-pop animate-pop-in dark:border-zinc-700 dark:bg-zinc-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 pb-1 pt-4">
              <div>
                <h3 className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">New conversation</h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">Message anyone, or spin up a group room.</p>
              </div>
              <button
                onClick={() => setShowNew(false)}
                aria-label="Close"
                className="rounded-xl p-2.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                <X size={19} />
              </button>
            </div>

            <div className="px-5 pt-3">
              <div className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 focus-within:border-indigo-300 focus-within:bg-white focus-within:ring-4 focus-within:ring-indigo-100 dark:border-zinc-700 dark:bg-zinc-800/60 dark:focus-within:border-indigo-500 dark:focus-within:bg-zinc-800">
                <Search size={17} className="text-zinc-400" />
                <input
                  ref={newModalSearchRef}
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                  placeholder="Search people by name or email"
                  className="w-full bg-transparent text-[13px] text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
              </div>
            </div>

            <div className="px-5 pt-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                Direct message · {matchingUsers.length}
              </p>
              <div className="slim-scroll mt-2 max-h-48 space-y-0.5 overflow-y-auto rounded-2xl border border-zinc-100 bg-zinc-50/60 p-1.5 dark:border-zinc-700 dark:bg-zinc-800/40">
                {matchingUsers.map((u) => {
                  const online = (presence[u.id]?.status ?? u.status) === "ONLINE";
                  return (
                    <button
                      key={u.id}
                      onClick={async () => {
                        await onNewDM(u.id);
                        setShowNew(false);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-white hover:shadow-bubble dark:hover:bg-zinc-800"
                    >
                      <Avatar user={u} online={online} size={34} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-zinc-900 dark:text-zinc-100">{u.username}</span>
                        <span className="block truncate text-[11px] text-zinc-400 dark:text-zinc-500">{u.email}</span>
                      </span>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          online
                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                            : "bg-zinc-100 text-zinc-500 dark:bg-zinc-700 dark:text-zinc-300"
                        }`}
                      >
                        {online ? "Online" : timeAgo(presence[u.id]?.lastSeen ?? u.lastSeen) || "Offline"}
                      </span>
                    </button>
                  );
                })}
                {matchingUsers.length === 0 && (
                  <p className="p-4 text-center text-xs text-zinc-500">
                    No people match “{userQuery}”.
                  </p>
                )}
              </div>
            </div>

            <div className="px-5 pb-5 pt-4">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                <Users size={15} /> Group room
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
                  className="min-w-0 flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-indigo-300 focus:bg-white focus:ring-4 focus:ring-indigo-100 dark:border-zinc-700 dark:bg-zinc-800/60 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-indigo-500 dark:focus:bg-zinc-800"
                />
                <button
                  onClick={createGroup}
                  disabled={!groupName.trim() || creating}
                  className="shrink-0 rounded-xl bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-zinc-700 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
                >
                  {creating ? "Creating…" : "Create"}
                </button>
              </div>
              {picked.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {picked.map((id) => {
                    const u = users.find((x) => x.id === id);
                    if (!u) return null;
                    return (
                      <span
                        key={id}
                        className="inline-flex items-center gap-1 rounded-full bg-zinc-900 py-1 pl-2.5 pr-1.5 text-xs font-medium text-white dark:bg-white dark:text-zinc-900"
                      >
                        {u.username}
                        <button
                          onClick={() => setPicked((p) => p.filter((x) => x !== id))}
                          aria-label={`Remove ${u.username}`}
                          className="rounded-full p-1 hover:bg-white/20 dark:hover:bg-zinc-900/10"
                        >
                          <X size={14} />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
              <div className="mt-2 flex flex-wrap gap-1.5">
                {users.map((u) => {
                  const on = picked.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      onClick={() => setPicked((p) => (on ? p.filter((x) => x !== u.id) : [...p, u.id]))}
                      aria-pressed={on}
                      className={`rounded-full border px-2.5 py-1 text-xs font-medium transition active:scale-95 ${
                        on
                          ? "border-zinc-900 bg-zinc-900 text-white dark:border-white dark:bg-white dark:text-zinc-900"
                          : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:bg-zinc-50 dark:border-zinc-600 dark:bg-transparent dark:text-zinc-300 dark:hover:bg-zinc-800"
                      }`}
                    >
                      {u.username}
                    </button>
                  );
                })}
              </div>
              {createError && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{createError}</p>}
              <p className="mt-2 text-[11px] text-zinc-400 dark:text-zinc-500">
                Pick members first, then hit Create — you can add more later.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* profile modal */}
      {showProfile && (
        <div
          className="fixed inset-0 z-40 grid place-items-center bg-zinc-950/45 p-4 backdrop-blur-[2px] animate-fade-in"
          onClick={() => setShowProfile(false)}
          role="dialog"
          aria-modal="true"
          aria-label="My profile"
        >
          <div
            className="max-h-[88vh] w-full max-w-xs overflow-y-auto rounded-3xl border border-zinc-200 bg-white p-6 text-center shadow-pop animate-pop-in dark:border-zinc-700 dark:bg-zinc-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">Profile</h3>
              <button
                onClick={() => setShowProfile(false)}
                aria-label="Close profile"
                className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
              >
                <X size={19} />
              </button>
            </div>
            <div className="mt-3 flex flex-col items-center gap-1.5">
              <Avatar user={user} size={76} />
              <p className="mt-1 text-[15px] font-semibold text-zinc-900 dark:text-zinc-50">{user?.username}</p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">{user?.email}</p>
              <span
                className={`mt-1 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                  connected
                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                    : "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${connected ? "bg-emerald-500" : "bg-amber-400"}`} />
                {connected ? "Connected" : "Reconnecting…"}
              </span>
            </div>
            {/* preferences */}
            <div className="mt-4 space-y-1 rounded-2xl border border-zinc-200 p-1.5 text-left dark:border-zinc-700">
              <button
                onClick={flipMute}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                {muted ? <VolumeX size={17} /> : <Volume2 size={17} />}
                <span className="flex-1">Message sounds</span>
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400">{muted ? "Off" : "On"}</span>
              </button>
              <button
                onClick={flipNotify}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                {notify ? <Bell size={17} /> : <BellOff size={17} />}
                <span className="flex-1">Background alerts</span>
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400">{notify ? "On" : "Off"}</span>
              </button>
              <button
                onClick={flipTheme}
                title="Switch between dark and light"
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                {dark ? <Moon size={17} /> : <Sun size={17} />}
                <span className="flex-1">Appearance</span>
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400">{dark ? "Dark" : "Light"}</span>
              </button>
            </div>

            {/* blocked users */}
            {blockedUsers.length > 0 && (
              <div className="mt-4 rounded-2xl border border-zinc-200 p-3 text-left dark:border-zinc-700">
                <button
                  onClick={() => setShowBlocked((s) => !s)}
                  className="flex w-full items-center gap-2 text-[13px] font-medium text-zinc-700 dark:text-zinc-200"
                >
                  <Ban size={16} />
                  <span className="flex-1">Blocked users</span>
                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400">{blockedUsers.length}</span>
                </button>
                {showBlocked && (
                  <ul className="mt-2 space-y-1.5">
                    {blockedUsers.map((u) => (
                      <li
                        key={u.id}
                        className="flex items-center gap-2 rounded-xl bg-zinc-50 px-2.5 py-1.5 dark:bg-zinc-800/60"
                      >
                        <Avatar user={u} size={26} online={u.status === "ONLINE" ? true : u.status === "OFFLINE" ? false : undefined} />
                        <span className="min-w-0 flex-1 truncate text-[13px] text-zinc-700 dark:text-zinc-200">
                          {u.username ?? "Unknown"}
                        </span>
                        <button
                          onClick={() => onUnblock?.(u.id)}
                          className="shrink-0 rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-indigo-600 ring-1 ring-zinc-200 transition hover:bg-indigo-50 dark:bg-zinc-700 dark:text-indigo-300 dark:ring-zinc-600"
                        >
                          Unblock
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <input
              ref={avatarFileRef}
              type="file"
              accept="image/jpeg,image/png,image/gif,image/webp"
              className="hidden"
              onChange={onPickAvatar}
            />
            <button
              onClick={() => avatarFileRef.current?.click()}
              disabled={avatarBusy}
              className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-zinc-900 py-2.5 text-sm font-medium text-white transition hover:bg-zinc-700 active:scale-[0.98] disabled:opacity-50 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
            >
              <Camera size={17} /> {avatarBusy ? "Uploading…" : user?.avatarUrl ? "Change photo" : "Add photo"}
            </button>
            {user?.avatarUrl && (
              <button
                onClick={onRemoveAvatar}
                disabled={avatarBusy}
                className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 py-2.5 text-sm font-medium text-red-700 transition hover:bg-red-100 disabled:opacity-50 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300 dark:hover:bg-red-500/20"
              >
                <Trash2 size={17} /> Remove photo
              </button>
            )}
            {avatarError && <p className="mt-2 text-xs text-red-600">{avatarError}</p>}
          </div>
        </div>
      )}

      {/* conversation row context menu (right-click) */}
      {ctxMenu &&
        (() => {
          const c = channelById.get(ctxMenu.channelId);
          if (!c) return null;
          const item = "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800";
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
                className="fixed z-50 w-56 rounded-2xl border border-zinc-200 bg-white p-1.5 shadow-pop animate-pop-in dark:border-zinc-700 dark:bg-zinc-900"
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
                    <div className="my-1 h-px bg-zinc-100 dark:bg-zinc-800" />
                    <button
                      role="menuitem"
                      onClick={() => {
                        onDeleteChannel?.(c.id);
                        setCtxMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm text-red-600 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-500/10"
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
