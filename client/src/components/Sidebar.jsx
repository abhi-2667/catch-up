import { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  NotebookPen,
  CalendarDays,
  BookOpenCheck,
  MoreHorizontal,
  MessageCircle,
  ChevronsUpDown,
  Inbox,
  Link2,
  UserRound,
  Users,
  LogOut,
  X,
  Check,
  CheckCheck,
  Volume2,
  VolumeX,
  Pin,
  Archive,
  ArchiveRestore,
  Pencil,
  Settings,
  ArrowLeft,
  ChevronRight,
  LayoutGrid,
  Command,
  ShieldCheck,
} from "lucide-react";
import Brand from "./Brand.jsx";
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
  const [tab, setTab] = useState("all");
  const [profileMenu, setProfileMenu] = useState(false);
  const [profileTools, setProfileTools] = useState(false);
  const profileMenuRef = useRef(null);
  const [newChatMenu, setNewChatMenu] = useState(false);
  const newChatMenuRef = useRef(null);
  const newChatButtonRef = useRef(null);
  const [query, setQuery] = useState("");
  const [msgResults, setMsgResults] = useState([]);
  const [msgSearching, setMsgSearching] = useState(false);
  const [msgSearchError, setMsgSearchError] = useState(false);
  const [msgSearchAttempt, setMsgSearchAttempt] = useState(0);
  const [msgHasMore, setMsgHasMore] = useState(false);
  const [msgNextCursor, setMsgNextCursor] = useState(null);
  const [msgLoadingMore, setMsgLoadingMore] = useState(false);
  const msgQueryRef = useRef("");
  const [ctxMenu, setCtxMenu] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const queryText = query.trim().slice(0, 120);
  msgQueryRef.current = queryText;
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
    if (newChatMenu) newChatMenuRef.current?.querySelector('[role="menuitem"]')?.focus();
  }, [newChatMenu]);

  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") {
        setProfileMenu(false);
        setNewChatMenu(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (profileMenu) profileMenuRef.current?.querySelector("button")?.focus();
  }, [profileMenu, profileTools]);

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
    const t = setInterval(() => { if (!document.hidden) setNow((x) => x + 1); }, 30000);
    return () => clearInterval(t);
  }, []);

  const activeChannels = useMemo(() => channels.filter((c) => !c.archived), [channels]);
  const noChats = channelsLoaded && !channelsError && !hasMoreChannels && activeChannels.length === 0 && !scoped;
  const requestChannels = useMemo(() => activeChannels.filter((c) => c.isRequest), [activeChannels]);
  const conversationChannels = useMemo(() => activeChannels.filter((c) => !c.isRequest), [activeChannels]);
  const readingQueue = conversationChannels.filter((channel) => channel.readingPoint);

  const totalUnread = activeChannels.reduce((sum, channel) => sum + (channel.unread ?? 0), 0);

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
    setMsgHasMore(false);
    setMsgNextCursor(null);
    setMsgLoadingMore(false);
    if (q.length < 2) {
      setMsgSearching(false);
      return;
    }
    let cancelled = false;
    setMsgSearching(true);
    const t = setTimeout(async () => {
      try {
        const { results, hasMore, nextCursor } = await api.searchMessages(q, { limit: 15 });
        if (!cancelled) {
          setMsgResults(results);
          setMsgHasMore(!!hasMore);
          setMsgNextCursor(nextCursor ?? null);
        }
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

  async function loadMoreMessages() {
    const q = queryText;
    if (q.length < 2 || !msgNextCursor || msgLoadingMore) return;
    setMsgLoadingMore(true);
    try {
      const { results, hasMore, nextCursor } = await api.searchMessages(q, {
        limit: 15,
        before: msgNextCursor.before,
        beforeId: msgNextCursor.beforeId,
      });
      if (msgQueryRef.current !== q) return;
      setMsgResults((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...prev, ...results.filter((m) => !seen.has(m.id))];
      });
      setMsgHasMore(!!hasMore);
      setMsgNextCursor(nextCursor ?? null);
    } catch {
      if (msgQueryRef.current === q) setMsgSearchError(true);
    } finally {
      if (msgQueryRef.current === q) setMsgLoadingMore(false);
    }
  }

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
      <header className="inbox-brand-bar relative z-20 flex h-[76px] shrink-0 items-center justify-between gap-2 px-5 lg:pl-[26px] lg:pr-[21px]">
        <button type="button" onClick={() => { setShowArchived(false); setTab("all"); setQuery(""); onSelect(null); }} aria-label="Show inbox" className="rounded-md">
          <Brand />
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <button ref={newChatButtonRef} type="button" onClick={() => setNewChatMenu((open) => !open)} aria-label="New chat" title="New chat" aria-haspopup="menu" aria-expanded={newChatMenu} className="sidebar-new-chat inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-[13px] font-semibold hover:bg-hover"><Pencil size={14} aria-hidden="true" /> New chat</button>
        </div>
        {newChatMenu && <>
          <div className="fixed inset-0 z-30" onClick={() => setNewChatMenu(false)} aria-hidden="true" />
          <div ref={newChatMenuRef} role="menu" aria-label="Start a conversation" className="menu absolute inset-x-3 top-[66px] z-40 p-1.5 shadow-xl"
            onKeyDown={(event) => {
              if (event.key === "Escape") { event.preventDefault(); setNewChatMenu(false); newChatButtonRef.current?.focus(); }
              if (["ArrowDown", "ArrowUp"].includes(event.key)) {
                event.preventDefault();
                const items = [...event.currentTarget.querySelectorAll('[role="menuitem"]')];
                const index = items.indexOf(document.activeElement);
                items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
              }
            }}>
            <button role="menuitem" type="button" onClick={() => { setNewChatMenu(false); onOpenPeople("direct"); }} className="menu-item w-full gap-3 p-2.5">
              <span className="overview-metric-icon overview-tone-blue"><UserRound size={17} aria-hidden="true" /></span>
              <span><span className="block text-sm font-medium text-ink">Message someone</span><span className="block text-xs text-muted">Find them by exact @username</span></span>
            </button>
            <button role="menuitem" type="button" onClick={() => { setNewChatMenu(false); onOpenPeople("group"); }} className="menu-item w-full gap-3 p-2.5">
              <span className="overview-metric-icon overview-tone-teal"><Users size={17} aria-hidden="true" /></span>
              <span><span className="block text-sm font-medium text-ink">New group</span><span className="block text-xs text-muted">Chat with several people</span></span>
            </button>
          </div>
        </>}
      </header>

      {/* Search */}
      {!noChats && <div className="shrink-0 px-[19px] pt-[3px]">
        <div className="sidebar-search flex h-[42px] w-full items-center gap-2 rounded-xl border border-transparent px-3 transition focus-within:border-accent/70 focus-within:ring-[3px] focus-within:ring-accent/10">
          <Search size={16} className="shrink-0 text-muted" />
          <input
            ref={searchRef}
            value={query}
            maxLength={120}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
            }}
            placeholder="Search chats"
            aria-label="Search conversations and messages"
            className="h-full w-full min-w-0 bg-transparent text-sm text-ink outline-none placeholder:text-muted"
          />
          <select aria-label="Filter conversations" value={showArchived ? "archived" : tab}
            onChange={(event) => {
              const value = event.target.value;
              setShowArchived(value === "archived");
              setTab(value === "archived" ? "all" : value);
            }} className={`sidebar-filter shrink-0 rounded-lg px-1.5 py-1 text-xs font-medium ${showArchived ? "w-[85px]" : tab === "all" ? "w-12" : "w-[72px]"}`}>
            {TABS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            <option value="archived">Archived</option>
          </select>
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
      </div>}

      {!noChats && !activeId && !showArchived && overview?.data && (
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

      {!noChats && <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-3 sm:px-5 md:hidden">
        <h1 className="min-w-0 truncate font-display text-[18px] font-semibold tracking-tight text-ink">
          {showArchived ? "Archived" : "Inbox"}
        </h1>
      </div>}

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
          {msgHasMore && (
            <button
              type="button"
              onClick={loadMoreMessages}
              disabled={msgLoadingMore}
              className="mb-2 mt-1 w-full rounded-lg px-2 py-2 text-center text-xs font-medium text-accent-text transition-colors hover:bg-hover disabled:opacity-60"
            >
              {msgLoadingMore ? "Loading more…" : "Load more messages"}
            </button>
          )}
        </div>
      )}

      {/* Main Conversation List */}
      {reminderButton}
      <div className={`slim-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-3 pt-3 ${noChats ? "flex flex-col justify-center" : ""}`} role="list" aria-label="Conversations" aria-busy={(!channelsLoaded && !channelsError) || loadingMore}>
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
                    <span className="block truncate text-[12px] font-semibold text-ink">{c.isGroup ? c.name : `@${c.peer?.username ?? c.name}`}</span>
                    <span className="block truncate text-[11px] text-muted">
                      {c.lastMessage?.content
                        || (c.lastMessage?.poll ? "📊 " + c.lastMessage.poll.question
                          : c.lastMessage?.attachment ? "Attachment" : "Sent you messages")}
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
          <section className="reading-queue mb-3 rounded-lg border p-1.5 md:hidden" aria-label="Resume reading">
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

        {filtered.length > 0 && (
          <section className="mb-3" aria-label="Chat list">
            {filtered.map((c) => {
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
                  onClick={() => hasUnread && c.firstUnreadId ? onJumpToMessage(c.id, c.firstUnreadId) : onSelect(c.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setCtxMenu({ channelId: c.id, x: e.clientX, y: e.clientY });
                  }}
                  aria-current={active ? "true" : undefined}
                  data-group-hue={c.isGroup ? groupHue(c) : undefined}
                  className={`relative flex min-h-[68px] w-full items-center gap-3 rounded-xl py-2 pl-[7px] pr-10 text-left transition-colors md:pr-[7px] ${
                    active ? "inbox-row-active" : "hover:bg-hover"
                  }`}
                >
                  {active && (
                    <span aria-hidden className="absolute inset-y-3 left-0 w-[2px] rounded-full sidebar-selection-marker" />
                  )}

                  {c.isGroup ? (
                    <ChannelAvatar channel={c} size={44} singleInitial />
                  ) : (
                    <Avatar
                      user={c.peer ?? { username: c.name }}
                      online={isOnline(c) || undefined}
                      size={44}
                      singleInitial
                      ringClass={active ? "ring-1 ring-accent/30" : ""}
                    />
                  )}

                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span
                        className={`flex min-w-0 items-center gap-1.5 truncate text-sm ${
                          active || hasUnread ? "font-semibold text-ink" : "font-medium text-ink"
                        }`}
                      >
                        <span className="truncate">{c.isGroup ? c.name : `@${c.peer?.username ?? c.name}`}</span>
                        {c.muted && <VolumeX size={11} className="shrink-0 text-muted" aria-label="Muted" />}
                        {c.pins > 0 && <Pin size={10} className="shrink-0 text-muted" aria-label="Has pinned messages" />}
                      </span>
                      {draft ? (
                        <span className="shrink-0 text-[11px] font-medium text-warn">Draft</span>
                      ) : (
                        c.lastMessage && (
                          <span
                            title={new Date(c.lastMessage.createdAt).toLocaleString()}
                            className="shrink-0 text-[11px] tabular-nums text-muted/80 md:group-hover:invisible md:group-focus-within:invisible"
                          >
                            {Date.now() - new Date(c.lastMessage.createdAt).getTime() < 86400000 ? timeAgo(c.lastMessage.createdAt).replace(/ ago$/, "") : listStamp(c.lastMessage.createdAt)}
                          </span>
                        )
                      )}
                    </span>

                    <span className="mt-0.5 flex items-center justify-between gap-2">
                      <span className={`flex min-w-0 items-center gap-1.5 truncate text-[12.5px] ${active ? "text-ink/75" : "text-muted"}`}>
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
                          className={`grid min-h-5 min-w-5 shrink-0 place-items-center rounded-full px-1 text-[11px] font-semibold tabular-nums ${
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
                  className="icon-btn-sm absolute right-1.5 top-1/2 -translate-y-1/2 text-muted md:right-[7px] md:top-1.5 md:translate-y-0 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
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
        )}

        {channelsLoaded && !channelsError && !loadingMore && !moreError && !hasMore && filtered.length === 0 && (showArchived || tab === "groups" || requestChannels.length === 0 || queryText) && (
          noChats ? (
            <div className="flex -translate-y-1.5 flex-col items-center px-2 py-3 text-center">
              <span className="mb-2 grid size-11 place-items-center rounded-[14px] bg-panel text-accent"><MessageCircle size={18} strokeWidth={1.8} aria-hidden="true" /></span>
              <p className="text-sm font-semibold text-ink">No chats yet</p>
              <p className="mt-2 text-[13px] text-muted">Chats you start will be listed here.</p>
            </div>
          ) : (
            <div className="mx-1 flex min-h-[180px] flex-col items-center justify-center px-3.5 py-5 text-center">
              <span className="mb-3 grid size-10 place-items-center rounded-xl bg-panel text-accent-text"><Inbox size={20} strokeWidth={1.7} aria-hidden="true" /></span>
              <p className="text-sm font-semibold text-ink">{query ? "No matches" : showArchived ? "Nothing archived" : "No conversations here"}</p>
            </div>
          )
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

      <nav className="mx-[19px] mb-2 grid shrink-0 grid-cols-3 gap-1 md:hidden" aria-label="Inbox tools">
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

      <footer className="mx-[19px] shrink-0 border-t border-line pb-[max(.375rem,env(safe-area-inset-bottom))] pt-2">
        <div className="flex items-center gap-1">
          <div className="relative min-w-0 flex-1">
            <button
              type="button"
              onClick={() => { setProfileTools(false); setProfileMenu((open) => !open); }}
              title="Account"
              aria-label="Open account menu"
              aria-expanded={profileMenu}
              className="flex min-h-[49px] w-full min-w-0 items-center gap-3 rounded-lg px-[7px] text-left hover:bg-hover"
            >
              <Avatar user={user} size={34} singleInitial />
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">@{user?.username}</span>
              <ChevronsUpDown size={15} className="shrink-0 text-muted" aria-hidden="true" />
            </button>
            {profileMenu && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setProfileMenu(false)} aria-hidden />
                <div ref={profileMenuRef} role="group" aria-label={profileTools ? "Workspace tools" : "Account actions"}
                  className="menu account-popover absolute bottom-[calc(100%+6px)] left-0 z-50 w-full max-w-[16rem] max-h-[min(70vh,25rem)] overflow-y-auto animate-pop-in">
                  {profileTools ? <>
                    <button type="button" className="account-menu-item text-muted" onClick={() => setProfileTools(false)} aria-label="Back to account menu">
                      <ArrowLeft size={16} /> Workspace tools
                    </button>
                    <div className="my-1 h-px bg-line" />
                    <button type="button" className="account-menu-item" onClick={() => { setProfileMenu(false); onOpenDigest(); }}><BookOpenCheck size={16} /> Catch up</button>
                    <button type="button" className="account-menu-item" onClick={() => { setProfileMenu(false); onOpenFollowUps(); }}><NotebookPen size={16} /> Follow-ups</button>
                    <button type="button" className="account-menu-item" onClick={() => { setProfileMenu(false); onOpenWorkspaceSearch(); }}><Search size={16} /> Search workspace</button>
                    {noChats && <button type="button" className="account-menu-item" onClick={() => { setProfileMenu(false); setShowArchived(true); setTab("all"); }}><Archive size={16} /> Archived conversations</button>}
                    {totalUnread > 0 && <button type="button" className="account-menu-item" onClick={() => { setProfileMenu(false); onMarkAllRead(); }}><CheckCheck size={16} /> Mark all as read</button>}
                    <button type="button" className="account-menu-item" onClick={() => { setProfileMenu(false); onOpenShortcuts?.(); }}><Command size={16} /> Keyboard shortcuts</button>
                  </> : <>
                    <button type="button" className="account-menu-item" onClick={() => setProfileTools(true)}><LayoutGrid size={16} /><span className="flex-1">Workspace tools</span><ChevronRight size={14} className="text-muted" /></button>
                    <button type="button" className="account-menu-item" onClick={() => { setProfileMenu(false); onOpenSettings(); }}><Settings size={16} /> Settings</button>
                    {user?.isAdmin && <button type="button" className="account-menu-item" onClick={() => { setProfileMenu(false); onOpenModeration(); }}><ShieldCheck size={16} /> Moderation</button>}
                    <button type="button" className="account-menu-item" onClick={copyMyLink}><Link2 size={16} aria-hidden="true" /> Copy profile link</button>
                    <div className="my-1 h-px bg-line" />
                    <button type="button" className="account-menu-item text-danger hover:bg-danger/10" onClick={logout}><LogOut size={16} /> Sign out</button>
                  </>}
                </div>
              </>
            )}
          </div>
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
