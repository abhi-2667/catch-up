import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  Pin,
  PanelRight,
  ArrowLeft,
  Pencil,
  X,
  UserPlus,
  LogOut,
  ShieldCheck,
  Crown,
  MessagesSquare,
  WifiOff,
  Search,
  ChevronUp,
  ChevronDown,
  Volume2,
  VolumeX,
  Archive,
  ArchiveRestore,
} from "lucide-react";
import MessageList, { ReadFooter } from "./MessageList.jsx";
import ChannelAvatar from "./ChannelAvatar.jsx";
import MessageInput from "./MessageInput.jsx";
import { lastSeenText, timeAgo } from "./MessageBubble.jsx";
import Avatar from "./Avatar.jsx";
import { api } from "../api.js";

export default function ChatView({
  channel,
  messages,
  pageInfo = {},
  loadingOlder,
  onLoadOlder,
  jumpId,
  onJumpToMessage,
  unreadAnchor,
  meId,
  meUsername,
  socket,
  typingUsers,
  presence,
  connected,
  onBack,
  onEdit,
  onDelete,
  onToggleReaction,
  onPending,
  onAcked,
  onFailed,
  onRetry,
  onDiscard,
  onOpenImage,
  onOpenProfile,
  onToggleMute,
  onToggleArchive,
  meIsAdmin = false,
  onReport,
  users = [],
  onRename,
  onAddMembers,
  onRemoveMember,
  onToggleInvitePolicy,
  onMakeAdmin,
  onDismissAdmin,
  onSetImage,
  onTogglePin,
}) {
  const [showInfo, setShowInfo] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [adding, setAdding] = useState(false);
  const [memberQuery, setMemberQuery] = useState("");
  const [busy, setBusy] = useState("");
  const [panelError, setPanelError] = useState("");
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [matchIdx, setMatchIdx] = useState(0);
  const [replyTo, setReplyTo] = useState(null); // quote-reply target
  // moderation: server admins anywhere, group admins inside their groups
  const canModerateOthers =
    meIsAdmin || (channel?.isGroup && channel.members?.some((m) => m.id === meId && m.role === "ADMIN"));
  // pinning mirrors the server rule: either side of a DM, admins in groups
  const canPin = !channel?.isGroup || !!canModerateOthers;
  const [reports, setReports] = useState([]); // open reports on this group
  const [reportsError, setReportsError] = useState("");
  const [pins, setPins] = useState([]); // pinned messages in this room
  const [pinsError, setPinsError] = useState("");
  const inputApiRef = useRef(null); // staged-file target for the drop zone
  const imgInputRef = useRef(null); // group-avatar file picker
  const [dragging, setDragging] = useState(false);

  function onDrop(e) {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer?.files?.[0];
    if (f) inputApiRef.current?.stageFile(f);
  }

  async function run(label, fn) {
    setBusy(label);
    setPanelError("");
    try {
      await fn();
    } catch (e) {
      setPanelError(e.message || "Something went wrong.");
    } finally {
      setBusy("");
    }
  }

  // close drawer on channel switch / Esc
  useEffect(() => {
    setShowInfo(false);
    setRenaming(false);
    setAdding(false);
    setPanelError("");
    setShowSearch(false);
    setSearchQuery("");
    setSearchResults([]);
    setMatchIdx(0);
    setReplyTo(null);
    setReports([]);
    setReportsError("");
    setPins([]);
    setPinsError("");
  }, [channel?.id]);

  const loadReports = useCallback(async () => {
    if (!channel?.id || !canModerateOthers) return;
    setReportsError("");
    try {
      const { reports } = await api.channelReports(channel.id);
      setReports(reports ?? []);
    } catch (e) {
      setReports([]);
      setReportsError(e?.message || "Couldn't load reports");
    }
  }, [channel?.id, canModerateOthers]);

  // pull reports when the info panel opens for a moderated group
  useEffect(() => {
    if (showInfo && channel?.isGroup && canModerateOthers) loadReports();
  }, [showInfo, channel?.id, canModerateOthers, loadReports]);

  const loadPins = useCallback(async () => {
    try {
      const { pins: list } = await api.channelPins(channel?.id);
      setPins(Array.isArray(list) ? list : []);
      setPinsError("");
    } catch (e) {
      setPinsError(e?.message || "Couldn't load pins.");
    }
  }, [channel?.id]);

  // pins panel: fetch on open (mirrors reports) and live-refresh whenever a
  // pin event lands for THIS room (App separately patches chips + glyph)
  useEffect(() => {
    if (showInfo && channel?.id) loadPins();
  }, [showInfo, channel?.id, loadPins]);

  useEffect(() => {
    if (!showInfo || !socket || !channel?.id) return;
    const onPin = (e) => {
      if (e?.channelId === channel.id) loadPins();
    };
    socket.on("message:pin", onPin);
    return () => socket.off("message:pin", onPin);
  }, [showInfo, socket, channel?.id, loadPins]);

  async function dismissReport(reportId) {
    try {
      await api.dismissReport(channel.id, reportId);
      setReports((prev) => prev.filter((r) => r.id !== reportId));
    } catch (e) {
      setReportsError(e?.message || "Couldn't dismiss the report");
    }
  }

  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") {
        setShowInfo(false);
        setShowSearch(false);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // in-chat search matches — NOTE: before any early return (Rules of Hooks).
  const [searchResults, setSearchResults] = useState([]); // server hits, oldest-first
  useEffect(() => {
    const q = searchQuery.trim();
    if (!showSearch || !q || !channel?.id) {
      setSearchResults([]);
      return;
    }
    // the server searches the WHOLE conversation — the loaded history is
    // only the most recent page, so a client-side filter alone misses older
    let cancelled = false;
    const t = setTimeout(() => {
      api
        .searchMessages(q, { channelId: channel.id, limit: 50 })
        .then(({ results }) => {
          if (cancelled) return;
          setSearchResults([...results].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)));
        })
        .catch(() => {
          if (!cancelled) setSearchResults([]);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [showSearch, searchQuery, channel?.id]);

  if (!channel) {
    return (
      <div className="hidden h-full flex-col items-center justify-center gap-3 bg-zinc-50 px-8 text-center dark:bg-zinc-950 md:flex">
        <span className="grid h-16 w-16 place-items-center rounded-3xl bg-white text-zinc-300 shadow-bubble ring-1 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-600 dark:ring-zinc-800">
          <MessagesSquare size={32} />
        </span>
        <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">Pick a conversation</h2>
        <p className="max-w-sm text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
          Choose a direct message or group room from the list — or start a new one with the compose button.
        </p>
        <div className="mt-1 flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <span className="rounded-full border border-zinc-200 bg-white px-2.5 py-1 dark:border-zinc-700 dark:bg-zinc-900">**bold**</span>
          <span className="rounded-full border border-zinc-200 bg-white px-2.5 py-1 dark:border-zinc-700 dark:bg-zinc-900">*italic*</span>
          <span className="rounded-full border border-zinc-200 bg-white px-2.5 py-1 dark:border-zinc-700 dark:bg-zinc-900">`code`</span>
          <span>render live</span>
        </div>
      </div>
    );
  }

  const peer = channel.peer;
  const peerPresence = peer ? presence[peer.id] : null;
  const subtitle = channel.isGroup
    ? `${channel.members?.length ?? 0} member${(channel.members?.length ?? 0) === 1 ? "" : "s"}`
    : lastSeenText(peerPresence?.lastSeen ?? peer?.lastSeen, peerPresence?.status ?? peer?.status);

  const online = channel.isGroup ? false : (peerPresence?.status ?? peer?.status) === "ONLINE";

  const myRole = channel.isGroup ? channel.members?.find((m) => m.id === meId)?.role : null;
  const iAmAdmin = myRole === "ADMIN";
  const inviteLocked = channel.onlyAdminsCanAdd ?? false;

  const addCandidates = users.filter((u) => !(channel.members ?? []).some((m) => m.id === u.id));
  const filteredCandidates = memberQuery.trim()
    ? addCandidates.filter(
        (u) =>
          u.username?.toLowerCase().includes(memberQuery.toLowerCase()) ||
          u.email?.toLowerCase().includes(memberQuery.toLowerCase())
      )
    : addCandidates;

  // in-chat search: only hits inside the loaded window get the ring; stepping
  // onto a hit that isn't loaded pulls a window around it (onJumpToMessage)
  const loadedIds = new Set((messages ?? []).map((m) => m.id));
  const matchIds = searchResults.filter((m) => loadedIds.has(m.id)).map((m) => m.id);
  // the unread anchor only matters once its message is actually loaded
  const anchorVisible = unreadAnchor && loadedIds.has(unreadAnchor.messageId) ? unreadAnchor : null;
  const activeMatchId = searchResults.length
    ? searchResults[Math.min(matchIdx, searchResults.length - 1)]?.id
    : null;

  function stepMatch(dir) {
    if (!searchResults.length) return;
    const next = (matchIdx + dir + searchResults.length) % searchResults.length;
    setMatchIdx(next);
    const target = searchResults[next];
    if (target && !loadedIds.has(target.id)) onJumpToMessage?.(channel.id, target.id);
  }

  return (
    <div
      className="relative flex h-full min-w-0 flex-1"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false);
      }}
      onDrop={onDrop}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-40 grid animate-fade-in place-items-center bg-indigo-500/10 p-6 backdrop-blur-[1px]">
          <div className="rounded-2xl border-2 border-dashed border-indigo-400 bg-white/95 px-7 py-5 text-center shadow-pop dark:bg-zinc-900/95">
            <p className="text-sm font-semibold text-indigo-600 dark:text-indigo-300">Drop to attach</p>
            <p className="mt-0.5 text-xs text-indigo-500/80 dark:text-indigo-400/80">Images, PDF, txt, md or zip · up to 10 MB</p>
          </div>
        </div>
      )}
      <div className="flex h-full min-w-0 flex-1 flex-col">
        {/* header */}
        <div className="flex items-center gap-2 border-b border-zinc-200 bg-white/90 px-3 py-2.5 backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/90 sm:px-4">
          <button
            onClick={onBack}
            aria-label="Back to conversations"
            className="rounded-xl p-2.5 text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800 md:hidden"
          >
            <ArrowLeft size={21} />
          </button>
          {channel.isGroup ? (
            <ChannelAvatar channel={channel} size={40} />
          ) : (
            <Avatar user={peer ?? { username: channel.name }} online={online} size={40} />
          )}
          <button
            className="min-w-0 flex-1 text-left"
            onClick={() => setShowInfo(true)}
            title="View conversation info"
          >
            <h2 className="truncate text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
              {channel.isGroup ? channel.name : channel.name}
            </h2>
            <p className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
              {typingUsers.length > 0 ? (
                <span className="truncate font-medium text-indigo-600 dark:text-indigo-400">
                  {typingUsers.join(", ")} typing…
                </span>
              ) : (
                <span className="truncate">{subtitle}</span>
              )}
            </p>
          </button>
          {!connected && (
            <span
              className="hidden items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-700 dark:bg-amber-500/15 dark:text-amber-300 sm:inline-flex"
              title="You're offline — messages will send when reconnected"
            >
              <WifiOff size={14} /> Offline
            </span>
          )}
          <button
            onClick={() => {
              setShowSearch((s) => !s);
              setSearchQuery("");
              setMatchIdx(0);
            }}
            title="Search in conversation"
            aria-label="Search in conversation"
            aria-expanded={showSearch}
            className={`rounded-xl p-3 transition ${
              showSearch
                ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
                : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            }`}
          >
            <Search size={20} />
          </button>
          <button
            onClick={() => setShowInfo((s) => !s)}
            title="Toggle info panel"
            aria-label="Toggle conversation info"
            aria-expanded={showInfo}
            className={`rounded-xl p-3 transition ${
              showInfo
                ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
                : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            }`}
          >
            <PanelRight size={20} />
          </button>
        </div>

        {showSearch && (
          <div className="flex items-center gap-1.5 border-b border-zinc-200 bg-white px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900">
            <Search size={17} className="shrink-0 text-zinc-400" />
            <input
              autoFocus
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setMatchIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") stepMatch(e.shiftKey ? -1 : 1);
              }}
              placeholder="Search in this conversation…  (Enter ↵)"
              aria-label="Search messages"
              className="min-w-0 flex-1 bg-transparent text-sm text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100"
            />
            {searchQuery.trim() && (
              <span className="shrink-0 text-xs tabular-nums text-zinc-400">
                {searchResults.length ? `${Math.min(matchIdx + 1, searchResults.length)}/${searchResults.length}` : "0 found"}
              </span>
            )}
            <button
              onClick={() => stepMatch(-1)}
              disabled={!searchResults.length}
              aria-label="Previous match"
              className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 disabled:opacity-30 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <ChevronUp size={17} />
            </button>
            <button
              onClick={() => stepMatch(1)}
              disabled={!searchResults.length}
              aria-label="Next match"
              className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 disabled:opacity-30 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <ChevronDown size={17} />
            </button>
            <button
              onClick={() => {
                setShowSearch(false);
                setSearchQuery("");
              }}
              aria-label="Close search"
              className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <X size={17} />
            </button>
          </div>
        )}

        {!connected && (
          <div className="flex items-center justify-center gap-1.5 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs font-medium text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-300 sm:hidden">
            <WifiOff size={15} /> Reconnecting — messages send when you're back online.
          </div>
        )}

        {/* messages */}
        <div className="chat-bg flex min-h-0 flex-1 flex-col">
          <MessageList
            messages={messages}
            channelId={channel.id}
            meId={meId}
            meUsername={meUsername}
            typingUsers={typingUsers}
            isGroup={channel.isGroup}
            matchIds={matchIds}
            activeMatchId={activeMatchId}
            highlightId={jumpId}
            unreadAnchor={anchorVisible}
            hasMoreBefore={!!pageInfo.hasMore}
            loadingOlder={!!loadingOlder}
            onLoadOlder={() => onLoadOlder?.(channel.id, messages[0]?.createdAt, messages[0]?.id)}
            onEdit={onEdit}
            onDelete={onDelete}
            onToggleReaction={onToggleReaction}
            onRetry={onRetry}
            onDiscard={onDiscard}
            onOpenImage={onOpenImage}
            onOpenProfile={onOpenProfile}
            onQuote={setReplyTo}
            onJumpToMessage={onJumpToMessage}
            canModerate={!!canModerateOthers}
            canPin={canPin}
            onTogglePin={onTogglePin}
            onReport={onReport}
          />
          <ReadFooter messages={messages} meId={meId} />
        </div>

        <MessageInput
          ref={inputApiRef}
          socket={socket}
          channelId={channel.id}
          meId={meId}
          members={channel.members ?? []}
          onPending={onPending}
          onAcked={onAcked}
          onFailed={onFailed}
          disabled={!connected}
          replyTo={replyTo}
          onClearReply={() => setReplyTo(null)}
        />
      </div>

      {/* info drawer — works on all screen sizes */}
      {showInfo && (
        <div className="absolute inset-0 z-30" role="dialog" aria-label="Conversation info">
          <div className="absolute inset-0 bg-zinc-950/30 animate-fade-in" onClick={() => setShowInfo(false)} />
          <aside className="slim-scroll absolute bottom-0 right-0 top-0 flex w-full max-w-[320px] flex-col overflow-y-auto border-l border-zinc-200 bg-white p-5 shadow-pop animate-slide-in-right dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                {channel.isGroup ? "Room info" : "About"}
              </h3>
              <button
                onClick={() => setShowInfo(false)}
                aria-label="Close info panel"
                className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800"
              >
                <X size={19} />
              </button>
            </div>

            <div className="mt-3 flex items-center gap-3 rounded-2xl border border-zinc-100 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-800/50">
              {channel.isGroup ? (
                <div className="relative shrink-0">
                  <ChannelAvatar channel={channel} size={44} />
                  {canModerateOthers && (
                    <>
                      <button
                        type="button"
                        title="Change room image"
                        aria-label="Change room image"
                        disabled={busy === "image"}
                        onClick={() => imgInputRef.current?.click()}
                        className="absolute -bottom-1 -right-1 grid h-[19px] w-[19px] place-items-center rounded-full bg-indigo-600 text-white shadow transition hover:bg-indigo-500 disabled:opacity-60"
                      >
                        <Camera size={11} />
                      </button>
                      <input
                        ref={imgInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/gif,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = ""; // allow re-picking the same file
                          if (file) run("image", () => onSetImage(channel.id, file));
                        }}
                      />
                    </>
                  )}
                </div>
              ) : (
                <Avatar user={peer ?? { username: channel.name }} size={44} />
              )}
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-50">{channel.name}</p>
                <p className="truncate text-xs text-zinc-500 dark:text-zinc-400">{subtitle}</p>
                {channel.isGroup && canModerateOthers && channel.imageUrl && (
                  <button
                    type="button"
                    disabled={busy === "image"}
                    onClick={() => run("image", () => onSetImage(channel.id, null))}
                    className="mt-0.5 text-[11px] font-medium text-indigo-600 transition hover:underline disabled:opacity-60 dark:text-indigo-300"
                  >
                    {busy === "image" ? "Removing…" : "Remove room image"}
                  </button>
                )}
              </div>
            </div>

            <button
              onClick={() => onToggleMute?.(channel.id, !channel.muted)}
              className={`mt-3 flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] font-medium transition ${
                channel.muted
                  ? "bg-amber-50 text-amber-700 hover:bg-amber-100 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/20"
                  : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
              }`}
            >
              {channel.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
              <span className="flex-1 text-left">
                {channel.muted ? "Notifications muted" : "Mute notifications"}
              </span>
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">{channel.muted ? "On" : "Off"}</span>
            </button>

            <button
              onClick={() => onToggleArchive?.(channel.id, !channel.archived)}
              className="mt-1.5 flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              {channel.archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
              <span className="flex-1 text-left">
                {channel.archived ? "Unarchive conversation" : "Archive conversation"}
              </span>
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">{channel.archived ? "Shown" : "Hidden"}</span>
            </button>

            {pins.length > 0 && (
              <div className="mt-5">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Pinned · {pins.length}
                </h4>
                {pinsError && <p className="mt-2 text-xs text-red-600">{pinsError}</p>}
                <div className="mt-2 space-y-1">
                  {pins.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      title="Jump to message"
                      onClick={() => {
                        onJumpToMessage?.(p.channelId, p.id);
                        setShowInfo(false);
                      }}
                      className="flex w-full items-start gap-2.5 rounded-xl px-2 py-2 text-left transition hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Avatar user={p.sender} size={26} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-zinc-800 dark:text-zinc-100">
                            {p.sender?.username}
                          </span>
                          <span className="shrink-0 text-[10px] text-zinc-400">{timeAgo(p.createdAt)}</span>
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-zinc-500 dark:text-zinc-400">
                          {p.isDeleted
                            ? "Message deleted"
                            : p.content || (p.attachment ? `📎 ${p.attachment.name}` : "Attachment")}
                        </span>
                      </span>
                      <Pin size={13} className="mt-1 shrink-0 text-indigo-400" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {channel.isGroup && canModerateOthers && (
              <div className="mt-5">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Reports{reports.length > 0 ? ` · ${reports.length}` : ""}
                </h4>
                {reportsError && <p className="mt-2 text-xs text-red-600">{reportsError}</p>}
                {reports.length === 0 && !reportsError && (
                  <p className="mt-2 text-[13px] text-zinc-500 dark:text-zinc-400">Nothing reported. Nice.</p>
                )}
                <div className="mt-2 space-y-2">
                  {reports.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-3 dark:border-zinc-700 dark:bg-zinc-800/60"
                    >
                      <p className="truncate text-[13px] font-medium text-zinc-800 dark:text-zinc-100">
                        {r.message?.isDeleted ? "Message deleted" : r.message?.content || "📎 Attachment"}
                      </p>
                      <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                        by {r.message?.sender?.username ?? "unknown"} · reported by {r.reporter?.username ?? "unknown"}
                      </p>
                      <div className="mt-2 flex gap-2">
                        {!r.message?.isDeleted && (
                          <button
                            onClick={() => {
                              onDelete?.(r.message.id);
                              setReports((prev) => prev.filter((x) => x.id !== r.id));
                            }}
                            className="rounded-xl bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-100 dark:bg-red-500/10 dark:text-red-300 dark:hover:bg-red-500/20"
                          >
                            Delete message
                          </button>
                        )}
                        <button
                          onClick={() => dismissReport(r.id)}
                          className="rounded-xl border border-zinc-200 px-2.5 py-1.5 text-xs font-semibold text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <h4 className="mt-5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Members · {channel.members?.length ?? 0}
            </h4>

            {channel.isGroup && (
              <button
                onClick={() => {
                  setRenameValue(channel.name ?? "");
                  setRenaming((r) => !r);
                }}
                className="mt-2 inline-flex items-center gap-2 self-start rounded-lg border border-zinc-200 bg-white px-3 py-2 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                <Pencil size={15} /> Rename group
              </button>
            )}
            {renaming && channel.isGroup && (
              <form
                className="mt-2 flex gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!renameValue.trim()) return;
                  run("rename", async () => {
                    await onRename?.(channel.id, renameValue.trim());
                    setRenaming(false);
                  });
                }}
              >
                <input
                  autoFocus
                  value={renameValue}
                  maxLength={60}
                  onChange={(e) => setRenameValue(e.target.value)}
                  placeholder="Group name"
                  aria-label="Group name"
                  className="min-w-0 flex-1 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-[13px] text-zinc-900 outline-none focus:border-indigo-300 focus:ring-4 focus:ring-indigo-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                />
                <button
                  type="submit"
                  disabled={!renameValue.trim() || busy === "rename"}
                  className="rounded-xl bg-zinc-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-40 dark:bg-white dark:text-zinc-900"
                >
                  {busy === "rename" ? "…" : "Save"}
                </button>
              </form>
            )}

            <ul className="mt-2 space-y-0.5">
              {(channel.members ?? []).map((m) => {
                const st = presence[m.id]?.status ?? m.status;
                const isAdmin = m.role === "ADMIN";
                return (
                  <li
                    key={m.id}
                    className="group/member flex items-center gap-2.5 rounded-xl px-2 py-1.5 transition hover:bg-zinc-50 dark:hover:bg-zinc-800"
                  >
                    <Avatar user={m} size={32} />
                    <span className={`h-2 w-2 shrink-0 rounded-full ${st === "ONLINE" ? "bg-emerald-500" : "bg-zinc-300 dark:bg-zinc-600"}`} />
                    <span className="truncate text-sm font-medium text-zinc-800 dark:text-zinc-100">{m.username}</span>
                    {isAdmin && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                        <Crown size={12} /> Admin
                      </span>
                    )}
                    {m.id === meId && <span className="shrink-0 text-[11px] text-zinc-500 dark:text-zinc-400">you</span>}
                    {channel.isGroup && iAmAdmin && m.id !== meId && (
                      <span className="ml-auto hidden shrink-0 items-center gap-1 group-hover/member:flex">
                        <button
                          title={isAdmin ? `Dismiss ${m.username} as admin` : `Make ${m.username} admin`}
                          aria-label={isAdmin ? `Dismiss ${m.username} as admin` : `Make ${m.username} admin`}
                          onClick={() =>
                            run(`role:${m.id}`, () =>
                              isAdmin ? onDismissAdmin?.(channel.id, m.id) : onMakeAdmin?.(channel.id, m.id)
                            )
                          }
                          disabled={busy === `role:${m.id}`}
                          className="rounded-lg p-2 text-zinc-500 hover:bg-amber-50 hover:text-amber-700 disabled:opacity-40 dark:text-zinc-400 dark:hover:bg-amber-500/10"
                        >
                          <ShieldCheck size={17} />
                        </button>
                        <button
                          title={`Remove ${m.username}`}
                          aria-label={`Remove ${m.username}`}
                          onClick={() => run(`rm:${m.id}`, () => onRemoveMember?.(channel.id, m.id))}
                          disabled={busy === `rm:${m.id}`}
                          className="rounded-lg p-2 text-zinc-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:text-zinc-400 dark:hover:bg-red-500/10"
                        >
                          <X size={17} />
                        </button>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>

            {channel.isGroup && (
              <div className="mt-3 rounded-2xl border border-zinc-200 bg-zinc-50/60 p-3 dark:border-zinc-700 dark:bg-zinc-800/40">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Who can add members
                </p>
                <div className="mt-2 grid grid-cols-2 gap-1 rounded-xl bg-zinc-200/60 p-1 text-xs font-medium dark:bg-zinc-700/60">
                  {[
                    [false, "Everyone"],
                    [true, "Admins only"],
                  ].map(([val, label]) => (
                    <button
                      key={label}
                      disabled={!iAmAdmin || busy === "invite"}
                      onClick={() => run("invite", () => onToggleInvitePolicy?.(channel.id, val))}
                      title={iAmAdmin ? `Allow ${label.toLowerCase()} to add` : "Only admins can change this"}
                      className={`rounded-lg py-1.5 transition ${
                        inviteLocked === val
                          ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-600 dark:text-zinc-50"
                          : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                      } disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {!iAmAdmin && (
                  <p className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                    {inviteLocked ? "Only admins can add members." : "Anyone in this group can add members."}
                  </p>
                )}
              </div>
            )}

            {channel.isGroup && (!inviteLocked || iAmAdmin) && (
              <>
                {!adding ? (
                  <button
                    onClick={() => setAdding(true)}
                    className="mt-2 inline-flex items-center gap-2 self-start rounded-xl border border-zinc-200 bg-white px-3 py-2 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                  >
                    <UserPlus size={16} /> Add members
                  </button>
                ) : (
                  <div className="mt-2 rounded-2xl border border-zinc-200 bg-white p-2 dark:border-zinc-700 dark:bg-zinc-800">
                    <input
                      value={memberQuery}
                      onChange={(e) => setMemberQuery(e.target.value)}
                      placeholder="Search to add…"
                      aria-label="Search users to add"
                      className="mb-1 w-full rounded-lg bg-zinc-50 px-2.5 py-1.5 text-[13px] text-zinc-900 outline-none placeholder:text-zinc-400 focus:bg-white focus:ring-2 focus:ring-indigo-100 dark:bg-zinc-700 dark:text-zinc-100 dark:focus:bg-zinc-700"
                    />
                    <div className="slim-scroll max-h-36 space-y-0.5 overflow-y-auto">
                      {filteredCandidates.map((u) => (
                        <div key={u.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] hover:bg-zinc-50 dark:hover:bg-zinc-700/50">
                          <Avatar user={u} size={30} />
                          <span className="truncate font-medium text-zinc-800 dark:text-zinc-100">{u.username}</span>
                          <button
                            onClick={() => run(`add:${u.id}`, () => onAddMembers?.(channel.id, [u.id]))}
                            disabled={busy === `add:${u.id}`}
                            className="ml-auto rounded-lg bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-zinc-700 disabled:opacity-40 dark:bg-white dark:text-zinc-900"
                          >
                            {busy === `add:${u.id}` ? "…" : "Add"}
                          </button>
                        </div>
                      ))}
                      {filteredCandidates.length === 0 && (
                        <p className="p-2 text-xs text-zinc-500">Everyone's already here.</p>
                      )}
                    </div>
                    <button
                      onClick={() => {
                        setAdding(false);
                        setMemberQuery("");
                      }}
                      className="mt-1 w-full rounded-lg py-1.5 text-[11px] font-medium text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-700"
                    >
                      Done
                    </button>
                  </div>
                )}
              </>
            )}

            {channel.isGroup && (
              <button
                onClick={() => run("leave", () => onRemoveMember?.(channel.id, meId))}
                disabled={busy === "leave"}
                className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 py-2.5 text-sm font-medium text-red-700 transition hover:bg-red-100 disabled:opacity-40 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300 dark:hover:bg-red-500/20"
              >
                <LogOut size={16} /> {busy === "leave" ? "Leaving…" : "Leave group"}
              </button>
            )}
            {panelError && (
              <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-600 dark:bg-red-500/10 dark:text-red-300">{panelError}</p>
            )}
            <div className="mt-auto pt-4">
              <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-3 text-xs leading-relaxed text-zinc-500 dark:border-zinc-700 dark:bg-zinc-800/50 dark:text-zinc-400">
                Messages render <span className="font-semibold text-zinc-700 dark:text-zinc-200">markdown</span> — try{" "}
                <code className="rounded bg-zinc-200/70 px-1 dark:bg-zinc-700">**bold**</code>,{" "}
                <code className="rounded bg-zinc-200/70 px-1 dark:bg-zinc-700">*italic*</code> and{" "}
                <code className="rounded bg-zinc-200/70 px-1 dark:bg-zinc-700">`code`</code>.
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
