import { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  NotebookPen,
  CalendarDays,
  BookOpenCheck,
  MoreHorizontal,
  ChevronsUpDown,
  Inbox,
  Plus,
  Link2,
  UserRound,
  LogOut,
  X,
  Check,
  CheckCheck,
  Volume2,
  VolumeX,
  Pin,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ChevronDown,
  Pencil,
  Settings,
  Sun,
  Moon,
  Command,
  ShieldCheck,
} from "lucide-react";
import Brand from "./Brand.jsx";
import { isDark, setTheme } from "../lib/theme.js";
import { useAuth } from "../context/AuthContext.jsx";
import { listStamp, timeAgo } from "./MessageBubble.jsx";
import Avatar from "./Avatar.jsx";
import ChannelAvatar, { groupHue } from "./ChannelAvatar.jsx";
import { getDraft } from "./MessageInput.jsx";
import { api } from "../api.js";
import { toast } from "../lib/toast.js";
import { profileLink } from "../lib/profileLink.js";
import { afterReadingPoint } from "../lib/readingPoint.js";
import { InboxRowsLoading } from "./InboxHome.jsx";
import { useScopedInbox } from "../lib/useScopedInbox.js";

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
      <mark className="rounded-[3px] bg-accent/20 px-0.5 text-accent-text">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length, end)}
      {end < text.length ? "…" : ""}
    </>
  );
}

export default function Sidebar({
  channels,
  channelsLoaded,
  channelsError,
  onRetryChannels,
  hasMoreChannels,
  channelsPageLoading,
  channelsPageError,
  onLoadOlder,
  onLoadScopedChannels,
  activeId,
  onSelect,
  onJumpToMessage,
  onMarkRead,
  onMarkAllRead,
  onToggleMute,
  onToggleArchive,
  presence,
  connected,
  typingByChannel = {},
  onOpenSettings,
  onOpenFollowUps,
  onOpenDigest,
  overview,
  onOpenModeration,
  reminderButton,
  onOpenWorkspaceSearch,
  onOpenPeople,
  onOpenShortcuts,
}) {
  const { user, logout } = useAuth();
  const [dark, setDark] = useState(() => isDark());
  const [tab, setTab] = useState("all");
  const [profileMenu, setProfileMenu] = useState(false);
  const [query, setQuery] = useState("");
  const [msgResults, setMsgResults] = useState([]);
  const [msgSearching, setMsgSearching] = useState(false);
  const [msgSearchError, setMsgSearchError] = useState(false);
  const [msgSearchAttempt, setMsgSearchAttempt] = useState(0);
  const [ctxMenu, setCtxMenu] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const queryText = query.trim().slice(0, 120);
  const scoped = showArchived || tab !== "all" || !!queryText;
  const scopedInbox = useScopedInbox({
    enabled: scoped && channelsLoaded, view: showArchived ? "archived" : tab, q: queryText,
    onChannels: onLoadScopedChannels,
  });
  const loadingMore = scoped ? scopedInbox.pending : channelsPageLoading;
  const moreError = scoped ? scopedInbox.error : channelsPageError;
  const hasMore = scoped ? !!scopedInbox.cursor : hasMoreChannels;
  const loadMore = scoped ? scopedInbox.loadMore : onLoadOlder;
  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") {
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
  const readingQueue = conversationChannels.filter((channel) => channel.readingPoint);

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

  const channelById = useMemo(() => new Map(channels.map((c) => [c.id, c])), [channels]);
  const filtered = useMemo(() => {
    const source = scoped ? scopedInbox.channels.map((channel) => channelById.get(channel.id) ?? channel) : channels;
    let list = source.filter((c) => (showArchived ? c.archived : !c.archived && !c.isRequest));
    if (tab === "dms") list = list.filter((c) => !c.isGroup);
    if (tab === "groups") list = list.filter((c) => c.isGroup);
    list.sort(
      (a, b) =>
        new Date(b.lastMessage?.createdAt ?? b.createdAt) - new Date(a.lastMessage?.createdAt ?? a.createdAt)
        || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
    );
    return list;
  }, [channels, scoped, scopedInbox.channels, channelById, tab, showArchived]);

  useEffect(() => {
    const q = query.trim();
    setMsgSearchError(false);
    setMsgResults([]);
    if (q.length < 2) {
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
        if (!cancelled) setMsgSearchError(true);
      } finally {
        if (!cancelled) setMsgSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query, msgSearchAttempt]);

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
    return (presence[peer.id] ? presence[peer.id].status : peer.status) === "ONLINE";
  };

  const preview = (c) => {
    if (!c.lastMessage) return "No messages yet";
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
    const who = lm.senderId === user.id ? "You: " : c.isGroup && lm.sender?.username ? lm.sender.username + ": " : "";
    return who + body;
  };

  async function copyMyLink() {
    const url = profileLink(user.username);
    try {
      await navigator.clipboard.writeText(url);
      toast("Profile link copied", "success");
      setProfileMenu(false);
    } catch {
      toast(url);
    }
  }

  return (
    <aside className="flex h-full min-h-0 flex-col bg-shell" aria-label="Inbox">
      <header className="inbox-brand-bar flex h-[60px] shrink-0 items-center justify-between border-b border-line px-4 sm:px-5">
        <button type="button" onClick={() => onSelect(null)} aria-label="Show inbox" className="rounded-md">
          <Brand />
        </button>
        <button type="button" onClick={onOpenWorkspaceSearch} className="icon-btn" aria-label="Search workspace" title="Search workspace (Ctrl+K / Cmd+K)">
          <Search size={18} aria-hidden="true" />
        </button>
      </header>

      <nav className="mx-3 mt-3 grid shrink-0 grid-cols-3 gap-1 rounded-lg border border-line bg-app p-1 sm:mx-4" aria-label="Inbox tools">
        <button type="button" onClick={() => { setShowArchived(false); setTab("all"); setQuery(""); onSelect(null); }}
          aria-current={!activeId && !showArchived ? "page" : undefined} className="inbox-tool">
          <Inbox size={16} aria-hidden="true" /> Inbox
        </button>
        <button type="button" onClick={onOpenDigest} className="inbox-tool">
          <BookOpenCheck size={15} aria-hidden="true" /> Catch up
        </button>
        <button type="button" onClick={onOpenFollowUps} className="inbox-tool">
          <NotebookPen size={16} aria-hidden="true" /> Follow-ups
        </button>
      </nav>

      {!activeId && !showArchived && overview?.data && (
        <div className="mx-3 mt-3 grid shrink-0 grid-cols-3 divide-x divide-line overflow-hidden rounded-lg border border-line bg-app md:hidden" aria-label="Inbox attention overview">
          {[
            { label: "Unread chats", icon: Inbox, count: overview.data.unread.count, open: onOpenDigest },
            { label: "Follow-ups", icon: NotebookPen, count: overview.data.pending.count, open: onOpenFollowUps },
            { label: "Deadlines", icon: CalendarDays, count: overview.data.deadlines.count, open: onOpenDigest },
          ].map(({ label, icon: Icon, count, open }) => (
            <button key={label} type="button" onClick={open} className="flex min-w-0 flex-col items-start gap-1 px-3 py-3 text-left hover:bg-hover">
              <span className="flex items-center gap-2 text-accent-text"><Icon size={15} aria-hidden="true" /><span className="font-display text-lg font-semibold tabular-nums text-ink">{count}</span></span>
              <span className="text-[11px] text-muted">{label}</span>
            </button>
          ))}
        </div>
      )}

      <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-4 sm:px-5">
        <h1 className="min-w-0 truncate font-display text-[18px] font-semibold tracking-tight text-ink">
          {showArchived ? "Archived" : <><span className="md:hidden">Inbox</span><span className="hidden md:inline">Conversations</span></>}
        </h1>
        <button type="button" onClick={onOpenPeople} aria-label="New chat" title="New chat" className="btn-primary min-h-8 shrink-0 gap-1 rounded-md px-2.5 py-1 text-xs">
          <Plus size={15} aria-hidden="true" /> New chat
        </button>
      </div>

      {/* Search */}
      <div className="shrink-0 px-4 pt-3 sm:px-5">
        <div className="flex h-10 w-full items-center gap-2 rounded-lg border border-line bg-app px-2.5 transition focus-within:border-accent/70 focus-within:ring-[3px] focus-within:ring-accent/10">
          <Search size={15} className="shrink-0 text-muted" />
          <input
            ref={searchRef}
            value={query}
            maxLength={120}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
            }}
            placeholder="Search your inbox"
            aria-label="Search conversations and messages"
            className="h-full w-full min-w-0 bg-transparent text-[13px] text-ink outline-none placeholder:text-muted/60"
          />
          {!query && <kbd className="kbd shrink-0" title="Press / to search">/</kbd>}
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="grid h-5 w-5 shrink-0 place-items-center rounded text-muted transition hover:bg-hover hover:text-ink"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Conversation filters */}
      <div className="mx-4 mt-2.5 shrink-0 border-b border-line sm:mx-5" role="group" aria-label="Filter conversations">
        <div className="flex gap-1 pb-1.5">
          {TABS.map(([k, label]) => {
            const on = tab === k;
            const n = counts[k];
            return (
              <button
                key={k}
                type="button"
                aria-pressed={on}
                onClick={() => setTab(k)}
                className={`relative flex h-8 items-center justify-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors ${
                  on ? "bg-accent-surface text-accent-text" : "text-muted hover:bg-hover hover:text-ink"
                }`}
              >
                {label}
                {n > 0 && (
                  <span
                    title={`${n} unread in ${hasMoreChannels ? "loaded " : ""}${label.toLowerCase()} chats`}
                    className={`rounded-full px-1.5 py-px font-mono text-[9px] font-medium tabular-nums ${
                      on ? "bg-accent text-on-accent" : "bg-raised text-muted"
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
      {msgSearchError && (
        <p className="px-4 py-2 text-xs text-muted" role="status">
          Couldn’t search messages. <button type="button" className="text-accent-text" onClick={() => setMsgSearchAttempt((attempt) => attempt + 1)}>Retry</button>
        </p>
      )}
      {(msgResults.length > 0 || msgSearching) && (
        <div className="slim-scroll mt-1 max-h-[40%] shrink-0 overflow-y-auto px-2" role="list" aria-label="Message results">
          <p className="px-2.5 pb-1 pt-2 text-xs font-semibold text-muted">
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
                className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-hover/70 active:bg-hover"
              >
                {c?.isGroup ? (
                  <ChannelAvatar channel={c} size={28} />
                ) : (
                  <Avatar user={m.sender ?? { username: "?" }} size={28} />
                )}
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-[12px] font-semibold text-ink">
                      {c?.name ?? "Conversation"}
                    </span>
                    <span className="shrink-0 font-mono text-[9px] tabular-nums text-muted">{timeAgo(m.createdAt)}</span>
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-muted">
                    <span className="text-ink/70">{m.sender?.username ?? ""}: </span>
                    <Snippet text={m.content} q={query.trim()} />
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Main Conversation List */}
      {reminderButton}
      <div className="slim-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-3 pt-2 sm:px-4" role="list" aria-label="Conversations" aria-busy={(!channelsLoaded && !channelsError) || loadingMore}>
        {(!channelsLoaded && !channelsError || scoped && loadingMore && !filtered.length) && <InboxRowsLoading sidebar />}
        {channelsError && (
          <div className="mx-2 my-2 rounded-md border border-line bg-panel p-3 text-xs text-muted" role="status">
            Couldn’t refresh chats.{" "}
            <button type="button" className="font-semibold text-accent-text" onClick={onRetryChannels}>Retry</button>
          </div>
        )}
        {!showArchived && !queryText && tab !== "groups" && requestChannels.length > 0 && (
          <div className="mb-2 rounded-lg border border-line bg-panel p-1.5">
            <p className="flex items-center gap-2 px-2 py-1 text-xs font-semibold text-accent-text">
              Message requests
              <span className="ml-auto rounded-full bg-accent px-1.5 py-px text-[9px] text-on-accent">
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
                  className="mt-0.5 flex w-full items-center gap-2.5 rounded-md p-1.5 text-left transition hover:bg-hover"
                >
                  <Avatar user={c.peer} size={30} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] font-semibold text-ink">{c.name}</span>
                    <span className="block truncate text-[11px] text-muted">
                      {c.lastMessage?.content || "Sent you messages"}
                    </span>
                  </span>
                  {hasUnread && (
                    <span className="shrink-0 rounded-full bg-accent px-1.5 py-px font-mono text-[9px] text-on-accent">
                      {c.unread > 9 ? "9+" : c.unread}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {!showArchived && !query && tab === "all" && readingQueue.length > 0 && (
          <section className="reading-queue mb-3 rounded-lg border p-1.5" aria-label="Resume reading">
            <h2 className="px-2 py-1 text-xs font-semibold">Resume reading</h2>
            {readingQueue.map((channel) => (
              <button key={channel.id} type="button" className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-hover"
                onClick={() => onJumpToMessage(channel.id, channel.readingPoint.messageId)}>
                <BookOpenCheck size={15} className="shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">{channel.name}</span>
                  <span className="block text-xs text-muted">{afterReadingPoint(channel)}</span>
                </span>
              </button>
            ))}
          </section>
        )}

        {(tab === "all" && !showArchived && !query
          ? [
              { label: "Direct messages", rows: filtered.filter((channel) => !channel.isGroup) },
              { label: "Groups", rows: filtered.filter((channel) => channel.isGroup) },
            ]
          : [{ label: "", rows: filtered }]
        ).map(({ label, rows }) => rows.length > 0 && (
          <section key={label} aria-label={label || undefined} className="mb-3">
            {label && <h2 className="mb-1 px-2 pt-1.5 text-xs font-semibold text-muted">{label}</h2>}
            {rows.map((c) => {
              const active = c.id === activeId;
              const typers = typingByChannel[c.id] ?? [];
              const hasUnread = (c.unread ?? 0) > 0;
              const mine = c.lastMessage?.senderId === user.id;
              const draft = active ? "" : getDraft(c.id, user.id);
              const mentions = c.mentions ?? 0;

              return (
                <div key={c.id} className="group relative">
                <button
                  type="button"
                  onClick={() => onSelect(c.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setCtxMenu({ channelId: c.id, x: e.clientX, y: e.clientY });
                  }}
                  aria-current={active ? "true" : undefined}
                  data-group-hue={c.isGroup ? groupHue(c) : undefined}
                  className={`relative flex min-h-[59px] w-full items-center gap-2.5 rounded-lg py-2 pl-2 pr-10 text-left transition-colors ${
                    active ? "inbox-row-active" : "hover:bg-hover"
                  }`}
                >
                  {active && (
                    <span aria-hidden className="absolute inset-y-3 left-0 w-[2px] rounded-full sidebar-selection-marker" />
                  )}

                  {c.isGroup ? (
                    <ChannelAvatar channel={c} size={38} />
                  ) : (
                    <Avatar
                      user={c.peer ?? { username: c.name }}
                      online={isOnline(c)}
                      size={38}
                      ringClass={active ? "ring-1 ring-accent/30" : "ring-1 ring-line"}
                    />
                  )}

                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span
                        className={`flex min-w-0 items-center gap-1.5 truncate text-sm ${
                          active || hasUnread ? "font-semibold text-ink" : "font-medium text-ink/85"
                        }`}
                      >
                        <span className="truncate">{c.name}</span>
                        {c.muted && <VolumeX size={11} className="shrink-0 text-muted" aria-label="Muted" />}
                        {c.pins > 0 && <Pin size={10} className="shrink-0 text-muted" aria-label="Has pinned messages" />}
                      </span>
                      {draft ? (
                        <span className="shrink-0 text-[11px] font-medium text-warn">Draft</span>
                      ) : (
                        c.lastMessage && (
                          <span
                            title={new Date(c.lastMessage.createdAt).toLocaleString()}
                            className={`shrink-0 text-[11px] tabular-nums ${hasUnread ? "text-accent-text" : "text-muted/80"}`}
                          >
                            {listStamp(c.lastMessage.createdAt)}
                          </span>
                        )
                      )}
                    </span>

                    <span className="mt-0.5 flex items-center justify-between gap-2">
                      <span className={`flex min-w-0 items-center gap-1.5 truncate text-xs ${active ? "text-ink/75" : "text-muted"}`}>
                        {draft ? (
                          <span className="flex min-w-0 items-center gap-1 font-medium text-warn">
                            <Pencil size={10} className="shrink-0" aria-hidden />
                            <span className="truncate">{draft.replace(/\s+/g, " ")}</span>
                          </span>
                        ) : typers.length > 0 ? (
                          <span className="flex items-center gap-1.5 truncate font-medium text-accent-text">
                            <span className="h-1 w-1 rounded-full bg-accent" />
                            typing…
                          </span>
                        ) : mine && c.lastMessage ? (
                          <>
                            {c.lastMessage.isRead ? (
                              <CheckCheck size={13} className="shrink-0 text-accent-text" aria-label="Read" />
                            ) : (
                              <Check size={13} className="shrink-0 text-muted" aria-label="Delivered" />
                            )}
                            <span className="truncate">{preview(c).replace(/^You:\s*/, "") || "Sent"}</span>
                          </>
                        ) : (
                          <span className={`truncate ${hasUnread ? "text-ink/80" : ""}`}>{preview(c)}</span>
                        )}
                      </span>

                      {hasUnread && (
                        <span
                          title={mentions > 0 ? `${mentions} unread mentions` : `${c.unread} unread`}
                          className={`grid min-w-[18px] shrink-0 place-items-center rounded-full px-1 py-px font-mono text-[9.5px] font-medium tabular-nums ${
                            mentions > 0 ? "bg-warn text-app" : "bg-accent text-on-accent"
                          }`}
                        >
                          {mentions > 0 ? `@${mentions > 9 ? "9+" : mentions}` : c.unread > 99 ? "99+" : c.unread}
                        </span>
                      )}
                    </span>
                  </span>
                </button>
                <button type="button" aria-label={"Options for " + c.name} aria-haspopup="menu"
                  aria-expanded={ctxMenu?.channelId === c.id}
                  className="icon-btn-sm absolute right-1.5 top-1/2 -translate-y-1/2 text-muted md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                  onClick={(event) => {
                    const { right, bottom } = event.currentTarget.getBoundingClientRect();
                    setCtxMenu({ channelId: c.id, x: right - 224, y: bottom + 4 });
                  }}>
                  <MoreHorizontal size={16} aria-hidden="true" />
                </button>
                </div>
              );
            })}
          </section>
        ))}

        {channelsLoaded && !channelsError && !loadingMore && !moreError && !hasMore && filtered.length === 0 && (showArchived || tab === "groups" || requestChannels.length === 0 || queryText) && (
          <div className="mx-1 mt-2 rounded-lg border border-dashed border-line px-3.5 py-4">
            <p className="text-sm font-semibold text-ink">{query ? "No matches" : showArchived ? "Nothing archived" : "No conversations here"}</p>
            {!query && !showArchived && tab === "all" && (
              <>
                <p className="mt-1 text-sm text-muted">Start with someone’s full @username.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" onClick={onOpenPeople} className="btn-ghost gap-2">
                    <UserRound size={15} aria-hidden="true" /> Find people
                  </button>
                  <button type="button" onClick={copyMyLink} className="btn-quiet md:hidden">
                    <Link2 size={15} aria-hidden="true" /> Copy my profile link
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        {moreError && (
          <p role="status" className="mt-2 px-2 text-xs text-muted">
            Couldn’t load {queryText ? "matching chats" : "more chats"}.
            <button type="button" className="ml-2 font-semibold text-accent-text" onClick={scoped ? scopedInbox.retry : onLoadOlder}>Retry</button>
          </p>
        )}
        {hasMore && !moreError && (
          <button type="button" className="btn-ghost my-2 w-full" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? "Loading chats…" : queryText ? "Load more matches" : "Load older chats"}
          </button>
        )}
      </div>

      <footer className="shrink-0 border-t border-line px-3 pb-[max(.5rem,env(safe-area-inset-bottom))] pt-2 sm:px-4">
        <div className="flex items-center gap-1">
          <div className="relative min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setProfileMenu((o) => !o)}
              title="Account"
              aria-label="Open account menu"
              aria-expanded={profileMenu}
              className="flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-lg px-2 text-left hover:bg-hover"
            >
              <Avatar user={user} size={32} />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">@{user?.username}</span>
              <ChevronsUpDown size={15} className="shrink-0 text-muted" aria-hidden="true" />
            </button>
            {profileMenu && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setProfileMenu(false)} aria-hidden />
                <div className="menu absolute bottom-[calc(100%+6px)] left-0 z-50 w-[15.5rem] animate-pop-in">
                  <div className="flex items-center gap-3 px-2 py-2">
                    <Avatar user={user} size={34} online={connected} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] font-semibold text-ink">{user?.username}</p>
                      <p className="truncate text-xs text-muted">
                        {connected ? "Online" : "Reconnecting…"}
                      </p>
                    </div>
                  </div>
                  <div className="my-1 h-px bg-line" />
                  <button
                    type="button"
                    className="menu-item"
                    onClick={() => {
                      setTheme(dark ? "light" : "dark");
                    }}
                  >
                    {dark ? <Moon size={15} /> : <Sun size={15} />}
                    <span className="flex-1">Dark theme</span>
                    <span className="text-xs text-muted">{dark ? "on" : "off"}</span>
                  </button>
                  {user?.isAdmin && <button type="button" className="menu-item" onClick={() => {
                    setProfileMenu(false);
                    onOpenModeration();
                  }}><ShieldCheck size={15} /> Moderation</button>}
                  <button
                    type="button"
                    className="menu-item"
                    onClick={() => {
                      setProfileMenu(false);
                      onOpenSettings();
                    }}
                  >
                    <Settings size={15} />
                    <span className="flex-1">Settings</span>
                  </button>
                  <button
                    type="button"
                    className="menu-item"
                    onClick={() => {
                      setProfileMenu(false);
                      onOpenShortcuts?.();
                    }}
                  >
                    <Command size={15} />
                    <span className="flex-1">Keyboard shortcuts</span>
                    <span className="kbd">?</span>
                  </button>
                  <div className="my-1 h-px bg-line" />
                  <button type="button" className="menu-item" onClick={copyMyLink}>
                    <Link2 size={15} aria-hidden="true" /> Copy profile link
                  </button>
                  <button
                    type="button"
                    className="menu-item text-danger hover:bg-danger/10"
                    onClick={logout}
                  >
                    <LogOut size={15} />
                    Sign out
                  </button>
                </div>
              </>
            )}
          </div>
          <button type="button" onClick={() => { setShowArchived((value) => !value); setTab("all"); setQuery(""); }}
              className="icon-btn" title={showArchived ? "Back to inbox" : "Archived conversations"}
              aria-label={showArchived ? "Back to inbox" : "Archived conversations"} aria-pressed={showArchived}>
              {showArchived ? <ArrowLeft size={16} /> : <Archive size={17} />}
          </button>
          {counts.unread > 0 && <button type="button" className="icon-btn" onClick={onMarkAllRead} aria-label="Mark all conversations as read" title="Mark all as read">
            <CheckCheck size={17} />
          </button>}
        </div>
      </footer>

      {/* Context Menu (Right Click on channel row) */}
      {ctxMenu &&
        (() => {
          const c = channelById.get(ctxMenu.channelId);
          if (!c) return null;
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
                  top: Math.max(8, Math.min(ctxMenu.y, window.innerHeight - 170)),
                }}
              >
                {(c.unread ?? 0) > 0 && (
                  <button
                    role="menuitem"
                    onClick={() => {
                      onMarkRead?.(c.id);
                      setCtxMenu(null);
                    }}
                    className="menu-item"
                  >
                    <CheckCheck size={15} /> Mark as read
                  </button>
                )}
                <button
                  role="menuitem"
                  onClick={() => {
                    onToggleMute?.(c.id, !c.muted);
                    setCtxMenu(null);
                  }}
                  className="menu-item"
                >
                  {c.muted ? <Volume2 size={15} /> : <VolumeX size={15} />}
                  {c.muted ? "Unmute" : "Mute notifications"}
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    onToggleArchive?.(c.id, !c.archived);
                    setCtxMenu(null);
                  }}
                  className="menu-item"
                >
                  {c.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
                  {c.archived ? "Unarchive" : "Archive"}
                </button>
              </div>
            </>
          );
        })()}
    </aside>
  );
}
