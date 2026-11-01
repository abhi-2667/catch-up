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
  Images,
  FileText,
  Download,
  Inbox,
  ArrowUpRight,
  Sparkles,
} from "lucide-react";
import MessageList, { ReadFooter } from "./MessageList.jsx";
import ChannelAvatar from "./ChannelAvatar.jsx";
import MessageInput from "./MessageInput.jsx";
import { lastSeenText, timeAgo } from "./MessageBubble.jsx";
import Avatar from "./Avatar.jsx";
import { api } from "../api.js";
import { useFocusTrap } from "../lib/focusTrap.js";
import { confirmDialog } from "../lib/confirm.js";

export default function ChatView({
  channel,
  onOpenSearch,
  messages,
  pageInfo = {},
  loadingOlder,
  onLoadOlder,
  loadingNewer,
  onLoadNewer,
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
  onVotePoll,
  onClosePoll,
  onAcceptRequest,
  onDeclineRequest,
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
  const mediaModalRef = useRef(null); // shared-media dialog (focus trap)
  const infoPanelRef = useRef(null);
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
    setSearchMore(false);
    setMatchIdx(0);
    setReplyTo(null);
    setReports([]);
    setReportsError("");
    setPins([]);
    setPinsError("");
    setShowMedia(false);
    setMediaItems([]);
    setMediaError("");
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

  // ---- shared-media gallery (header button → grid of every attachment) ----
  const [showMedia, setShowMedia] = useState(false);
  const [mediaItems, setMediaItems] = useState([]);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaError, setMediaError] = useState("");
  // keyboard focus stays inside the shared-media dialog while it's open
  useFocusTrap(mediaModalRef, showMedia);
  useFocusTrap(infoPanelRef, showInfo);

  const loadMedia = useCallback(async () => {
    if (!channel?.id) return;
    setMediaLoading(true);
    try {
      const { items } = await api.channelMedia(channel.id);
      setMediaItems(Array.isArray(items) ? items : []);
      setMediaError("");
    } catch (e) {
      setMediaItems([]);
      setMediaError(e?.message || "Couldn't load media.");
    } finally {
      setMediaLoading(false);
    }
  }, [channel?.id]);

  useEffect(() => {
    if (showMedia && channel?.id) loadMedia();
  }, [showMedia, channel?.id, loadMedia]);

  // destructive group actions ask first — they're hard to walk back
  async function removeMember(userId, username) {
    const ok = await confirmDialog({
      title: `Remove ${username || "this member"}?`,
      message: "They lose access to this room now and can only rejoin if someone adds them back.",
      confirmLabel: "Remove member",
      cancelLabel: "Cancel",
      danger: true,
    });
    if (!ok) return;
    run(`rm:${userId}`, () => onRemoveMember?.(channel.id, userId));
  }

  async function leaveGroup() {
    const ok = await confirmDialog({
      title: "Leave this group?",
      message: "You'll need to be added back by a member to rejoin. Your messages stay behind.",
      confirmLabel: "Leave group",
      cancelLabel: "Stay",
      danger: true,
    });
    if (!ok) return;
    run("leave", () => onRemoveMember?.(channel.id, meId));
  }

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
  const [searchMore, setSearchMore] = useState(false); // server has more than `limit`
  useEffect(() => {
    const q = searchQuery.trim();
    if (!showSearch || !q || !channel?.id) {
      setSearchResults([]);
      setSearchMore(false);
      return;
    }
    // the server searches the WHOLE conversation — the loaded history is
    // only the most recent page, so a client-side filter alone misses older
    let cancelled = false;
    const t = setTimeout(() => {
      api
        .searchMessages(q, { channelId: channel.id, limit: 50 })
        .then(({ results, hasMore }) => {
          if (cancelled) return;
          setSearchResults([...results].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)));
          setSearchMore(!!hasMore);
        })
        .catch(() => {
          if (!cancelled) {
            setSearchResults([]);
            setSearchMore(false);
          }
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [showSearch, searchQuery, channel?.id]);

  if (!channel) {
    return (
      <div className="chat-bg relative hidden h-full flex-col items-center justify-center overflow-y-auto px-6 py-10 text-center md:flex">
        <div className="relative mb-4 grid h-16 w-16 shrink-0 place-items-center">
          <span aria-hidden className="absolute inset-2 rotate-12 rounded-[18px] bg-accent/10 ring-1 ring-accent/10" />
          <span className="relative grid h-[52px] w-[52px] place-items-center rounded-[16px] border border-line bg-panel text-accent-text shadow-card">
            <MessagesSquare size={22} strokeWidth={1.6} />
          </span>
          <span aria-hidden className="absolute -right-0.5 -top-1 grid h-5 w-5 place-items-center rounded-md bg-accent text-white shadow-md shadow-accent/25"><Sparkles size={11} /></span>
        </div>
        <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-accent-text">A little closer, every day</p>
        <h2 className="mt-2 max-w-sm text-[20px] font-semibold leading-tight tracking-[-0.03em] text-ink">Good conversations<br />start here.</h2>
        <p className="mt-2.5 max-w-[300px] text-[12px] leading-5 text-muted">
          Catch up with your people, share a little inspiration, or bring everyone together in a group.
        </p>
        <button type="button" onClick={onOpenSearch} className="btn-primary mt-4 gap-2 px-3.5 py-2 text-[12px]">
          Find a conversation <ArrowUpRight size={14} />
        </button>
        <p className="mt-2.5 text-[10px] text-muted">or choose a chat from the sidebar</p>
      </div>
    );
  }

  const peer = channel.peer;
  const peerPresence = peer ? presence[peer.id] : null;
  const peerLastSeen = lastSeenText(peerPresence?.lastSeen ?? peer?.lastSeen, peerPresence?.status ?? peer?.status);
  const subtitle = channel.isGroup
    ? `${channel.members?.length ?? 0} member${(channel.members?.length ?? 0) === 1 ? "" : "s"}`
    : peerLastSeen;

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
        <div className="pointer-events-none absolute inset-0 z-40 grid animate-fade-in place-items-center bg-accent/10 p-6 backdrop-blur-[1px]">
          <div className="rounded-2xl border-2 border-dashed border-accent/60 bg-shell/95 px-7 py-5 text-center shadow-float">
            <p className="text-sm font-semibold text-accent-text">Drop to attach</p>
            <p className="mt-0.5 text-[11px] text-muted">Images, PDF, txt, md or zip · up to 10 MB</p>
          </div>
        </div>
      )}
      <div className="flex h-full min-w-0 flex-1 flex-col">
        {/* header */}
        <header className="gradient-header flex min-h-[60px] shrink-0 items-center gap-2.5 border-b border-line bg-shell px-2.5 py-2 sm:px-4">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to conversations"
            className="icon-btn h-9 w-9 -ml-1 md:hidden"
          >
            <ArrowLeft size={18} />
          </button>
          {channel.isGroup ? (
            <ChannelAvatar channel={channel} size={36} />
          ) : (
            <Avatar user={peer ?? { username: channel.name }} online={online} size={36} />
          )}
          <button
            type="button"
            className="min-w-0 flex-1 rounded-lg py-0.5 text-left"
            onClick={() => setShowInfo(true)}
            title="View conversation info"
          >
            <h2 className="truncate text-[14px] font-semibold tracking-tight text-ink">{channel.name}</h2>
            <p className={`mt-0.5 flex items-center gap-1.5 text-[10.5px] ${online ? "text-ok" : "text-muted"}`}>
              {typingUsers.length > 0 ? (
                <span className="truncate font-medium text-accent-text">{typingUsers.join(", ")} typing…</span>
              ) : (
                <span className="truncate">{subtitle}</span>
              )}
            </p>
          </button>
          {!connected && (
            <span
              className="hidden items-center gap-1.5 rounded-full bg-amber-500/[0.12] px-2 py-0.5 text-[10px] font-medium text-amber-300 ring-1 ring-amber-500/20 sm:inline-flex"
              title="You're offline — messages will send when reconnected"
            >
              <WifiOff size={11} /> Offline
            </span>
          )}
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setShowMedia(true)}
              title="Shared media"
              aria-label="Shared media"
              className="icon-btn h-9 w-9"
            >
              <Images size={16} />
            </button>
            <button
              type="button"
              onClick={() => {
                setShowSearch((s) => !s);
                setSearchQuery("");
                setMatchIdx(0);
              }}
              title="Search in conversation"
              aria-label="Search in conversation"
              aria-expanded={showSearch}
              className={`icon-btn h-9 w-9 ${
                showSearch ? "bg-accent-surface text-accent-text ring-1 ring-accent/25" : ""
              }`}
            >
              <Search size={16} />
            </button>
            <button
              type="button"
              onClick={() => setShowInfo((s) => !s)}
              title="Toggle info panel"
              aria-label="Toggle conversation info"
              aria-expanded={showInfo}
              className={`icon-btn h-9 w-9 ${
                showInfo ? "bg-accent-surface text-accent-text ring-1 ring-accent/25" : ""
              }`}
            >
              <PanelRight size={16} />
            </button>
          </div>
        </header>

        {showSearch && (
          <div className="flex h-10 items-center gap-1.5 border-b border-line bg-shell/90 px-2.5 shadow-sm sm:px-4">
            <Search size={14} className="shrink-0 text-muted" />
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
              placeholder="Search in this conversation…"
              aria-label="Search messages"
              className="h-full min-w-0 flex-1 bg-transparent text-[12.5px] text-ink outline-none placeholder:text-muted/70"
            />
            {searchQuery.trim() && (
              <span className="shrink-0 text-[10px] tabular-nums text-muted">
                {searchResults.length
                  ? `${Math.min(matchIdx + 1, searchResults.length)}/${searchResults.length}${searchMore ? "+" : ""}`
                  : "0 found"}
              </span>
            )}
            <button type="button" onClick={() => stepMatch(-1)} disabled={!searchResults.length} aria-label="Previous match" className="icon-btn-sm disabled:opacity-30">
              <ChevronUp size={15} />
            </button>
            <button type="button" onClick={() => stepMatch(1)} disabled={!searchResults.length} aria-label="Next match" className="icon-btn-sm disabled:opacity-30">
              <ChevronDown size={15} />
            </button>
            <button
              type="button"
              onClick={() => {
                setShowSearch(false);
                setSearchQuery("");
              }}
              aria-label="Close search"
              className="icon-btn-sm"
            >
              <X size={15} />
            </button>
          </div>
        )}

        {!connected && (
          <div className="flex items-center justify-center gap-1.5 border-b border-amber-500/20 bg-amber-500/10 px-4 py-1.5 text-[10.5px] font-medium text-amber-300 sm:hidden">
            <WifiOff size={13} /> Reconnecting — messages send when you're back online.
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
            hasMoreAfter={!!pageInfo.hasMoreAfter}
            loadingNewer={!!loadingNewer}
            onLoadNewer={() =>
              onLoadNewer?.(channel.id, messages[messages.length - 1]?.createdAt, messages[messages.length - 1]?.id)
            }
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
            onVotePoll={onVotePoll}
            onClosePoll={onClosePoll}
          />
          <ReadFooter messages={messages} meId={meId} />
        </div>

        {channel.isRequest ? (
          // Instagram-style request bar — no composer until the request is
          // accepted; declining from here drops it out of the inbox
          <div className="border-t border-line bg-shell px-4 py-2.5">
            <div className="mx-auto flex w-full max-w-[920px] flex-wrap items-center gap-2.5">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-amber-500/[0.12] text-amber-300 ring-1 ring-amber-500/20">
                <Inbox size={15} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] font-semibold text-ink">Message request</span>
                <span className="block truncate text-[10.5px] text-muted">
                  {channel.peer?.username ?? "Someone"} sent you messages. Accept to reply — decline hides this thread.
                </span>
              </span>
              <button type="button" onClick={() => onAcceptRequest?.(channel.id)} className="btn-primary shrink-0 px-3.5 py-2 text-[12px]">
                Accept
              </button>
              <button type="button" onClick={() => onDeclineRequest?.(channel.id)} className="btn-ghost shrink-0 px-3 py-2 text-[12px]">
                Decline
              </button>
            </div>
          </div>
        ) : (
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
        )}
      </div>

      {/* info drawer — works on all screen sizes */}
      {showInfo && (
        <div className="absolute inset-0 z-30" role="dialog" aria-modal="true" aria-label="Conversation info">
          <div className="absolute inset-0 bg-black/40 animate-fade-in" onClick={() => setShowInfo(false)} />
          <aside ref={infoPanelRef} className="slim-scroll absolute bottom-0 right-0 top-0 flex w-full max-w-[340px] flex-col overflow-y-auto border-l border-line bg-shell p-4 shadow-float animate-slide-in-right">
            <div className="flex items-center justify-between">
              <h3 className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-muted">
                {channel.isGroup ? "Room info" : "About"}
              </h3>
              <button type="button" onClick={() => setShowInfo(false)} aria-label="Close info panel" className="icon-btn-sm -mr-1">
                <X size={17} />
              </button>
            </div>

            <div className="mt-3 flex items-center gap-3 rounded-[12px] border border-line/70 bg-raised/40 p-2.5">
              {channel.isGroup ? (
                <div className="relative shrink-0">
                  <ChannelAvatar channel={channel} size={40} />
                  {canModerateOthers && (
                    <>
                      <button
                        type="button"
                        title="Change room image"
                        aria-label="Change room image"
                        disabled={busy === "image"}
                        onClick={() => imgInputRef.current?.click()}
                        className="absolute -bottom-1 -right-1 grid h-[19px] w-[19px] place-items-center rounded-full bg-accent text-white shadow transition hover:bg-accent-hover disabled:opacity-60"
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
                <Avatar user={peer ?? { username: channel.name }} size={40} />
              )}
              <div className="min-w-0">
                <p className="truncate text-[12.5px] font-semibold text-ink">{channel.name}</p>
                <p className="flex items-center gap-1.5 truncate text-[10.5px] text-muted">
                  <span className="truncate">{subtitle}</span>
                </p>
                {channel.isGroup && canModerateOthers && channel.imageUrl && (
                  <button
                    type="button"
                    disabled={busy === "image"}
                    onClick={() => run("image", () => onSetImage(channel.id, null))}
                    className="mt-0.5 text-[10px] font-medium text-accent-text transition hover:underline disabled:opacity-60"
                  >
                    {busy === "image" ? "Removing…" : "Remove room image"}
                  </button>
                )}
              </div>
            </div>

            <button
              onClick={() => onToggleMute?.(channel.id, !channel.muted)}
              className={`mt-3 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[11.5px] font-medium transition ${
                channel.muted
                  ? "bg-amber-500/10 text-amber-300 hover:bg-amber-500/15"
                  : "text-ink/80 hover:bg-hover hover:text-ink"
              }`}
            >
              {channel.muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
              <span className="flex-1 text-left">
                {channel.muted ? "Notifications muted" : "Mute notifications"}
              </span>
              <span className="text-[9.5px] text-muted">{channel.muted ? "On" : "Off"}</span>
            </button>

            <button
              onClick={() => onToggleArchive?.(channel.id, !channel.archived)}
              className="mt-1 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[11.5px] font-medium text-ink/80 transition hover:bg-hover hover:text-ink"
            >
              {channel.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
              <span className="flex-1 text-left">
                {channel.archived ? "Unarchive conversation" : "Archive conversation"}
              </span>
              <span className="text-[9.5px] text-muted">{channel.archived ? "Shown" : "Hidden"}</span>
            </button>

            {pins.length > 0 && (
              <div className="mt-5">
                <h4 className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-muted">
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
                      className="flex w-full items-start gap-2.5 rounded-xl px-2 py-2 text-left transition hover:bg-hover"
                    >
                      <Avatar user={p.sender} size={26} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-[10.5px] font-semibold text-ink">
                            {p.sender?.username}
                          </span>
                          <span className="shrink-0 text-[9px] text-muted">{timeAgo(p.createdAt)}</span>
                        </span>
                        <span className="mt-0.5 block truncate text-[10px] text-muted">
                          {p.isDeleted ? "Message deleted" : p.content || p.attachment?.name || "Attachment"}
                        </span>
                      </span>
                      <Pin size={13} className="mt-1 shrink-0 text-accent-text" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {channel.isGroup && canModerateOthers && (
              <div className="mt-5">
                <h4 className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-muted">
                  Reports{reports.length > 0 ? ` · ${reports.length}` : ""}
                </h4>
                {reportsError && <p className="mt-2 text-xs text-red-600">{reportsError}</p>}
                {reports.length === 0 && !reportsError && (
                  <p className="mt-2 text-[13px] text-muted">Nothing reported. Nice.</p>
                )}
                <div className="mt-2 space-y-2">
                  {reports.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-lg border border-line/70 bg-raised/30 p-2.5"
                    >
                      <p className="truncate text-[11px] font-medium text-ink">
                        {r.message?.isDeleted ? "Message deleted" : r.message?.content || "Attachment"}
                      </p>
                      <p className="mt-0.5 text-[9.5px] text-muted">
                        by {r.message?.sender?.username ?? "unknown"} · reported by {r.reporter?.username ?? "unknown"}
                      </p>
                      <div className="mt-2 flex gap-2">
                        {!r.message?.isDeleted && (
                          <button
                            onClick={() => {
                              onDelete?.(r.message.id);
                              setReports((prev) => prev.filter((x) => x.id !== r.id));
                            }}
                            className="rounded-md bg-red-500/10 px-2.5 py-1.5 text-[10px] font-semibold text-red-300 transition hover:bg-red-500/15"
                          >
                            Delete message
                          </button>
                        )}
                        <button
                          onClick={() => dismissReport(r.id)}
                          className="rounded-md border border-line px-2.5 py-1.5 text-[10px] font-semibold text-muted transition hover:bg-hover hover:text-ink"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <h4 className="mt-5 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-muted">
              Members · {channel.members?.length ?? 0}
            </h4>

            {channel.isGroup && (
              <button
                onClick={() => {
                  setRenameValue(channel.name ?? "");
                  setRenaming((r) => !r);
                }}
                className="mt-2 inline-flex items-center gap-2 self-start rounded-lg border border-line bg-panel px-3 py-1.5 text-[10.5px] font-medium text-ink/80 transition hover:bg-hover hover:text-ink"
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
                  className="min-w-0 flex-1 rounded-xl border border-line bg-panel px-3 py-2 text-[13px] text-ink outline-none focus:border-accent/50 focus:ring-4 focus:ring-accent/10  dark:bg-raised dark:text-ink"
                />
                <button
                  type="submit"
                  disabled={!renameValue.trim() || busy === "rename"}
                  className="rounded-lg bg-accent px-3 py-2 text-[10.5px] font-semibold text-white transition hover:bg-accent-hover disabled:opacity-40"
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
                    className="group/member flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition hover:bg-hover"
                  >
                    <Avatar user={m} size={30} />
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${st === "ONLINE" ? "bg-ok" : "bg-muted/50"}`} />
                    <span className="truncate text-[11.5px] font-medium text-ink">{m.username}</span>
                    {isAdmin && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/[0.12] px-1.5 py-0.5 text-[9px] font-semibold text-amber-300">
                        <Crown size={10} /> Admin
                      </span>
                    )}
                    {m.id === meId && <span className="shrink-0 text-[9.5px] text-muted">you</span>}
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
                          className="grid h-7 w-7 place-items-center rounded-md text-muted transition hover:bg-amber-500/10 hover:text-amber-300 disabled:opacity-40"
                        >
                          <ShieldCheck size={14} />
                        </button>
                        <button
                          title={`Remove ${m.username}`}
                          aria-label={`Remove ${m.username}`}
                          onClick={() => removeMember(m.id, m.username)}
                          disabled={busy === `rm:${m.id}`}
                          className="grid h-7 w-7 place-items-center rounded-md text-muted transition hover:bg-red-500/10 hover:text-red-400 disabled:opacity-40"
                        >
                          <X size={14} />
                        </button>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>

            {channel.isGroup && (
              <div className="mt-3 rounded-xl border border-line/70 bg-raised/30 p-2.5">
                <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-muted">
                  Who can add members
                </p>
                <div className="mt-2 grid grid-cols-2 gap-0.5 rounded-lg bg-ink/[0.05] p-0.5 text-[10.5px] font-medium">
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
                          ? "bg-accent/15 text-accent-text shadow-[inset_0_0_0_1px_rgb(var(--accent)/0.18)]"
                          : "text-muted hover:bg-hover hover:text-ink"
                      } disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {!iAmAdmin && (
                  <p className="mt-1.5 text-[11px] text-muted">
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
                    className="mt-2 inline-flex items-center gap-2 self-start rounded-lg border border-line bg-panel px-3 py-1.5 text-[10.5px] font-medium text-ink/80 transition hover:bg-hover hover:text-ink"
                  >
                    <UserPlus size={16} /> Add members
                  </button>
                ) : (
                  <div className="mt-2 rounded-xl border border-line/70 bg-panel p-2">
                    <input
                      value={memberQuery}
                      onChange={(e) => setMemberQuery(e.target.value)}
                      placeholder="Search to add…"
                      aria-label="Search users to add"
                      className="mb-1 w-full rounded-lg bg-raised/50 px-2.5 py-1.5 text-[11px] text-ink outline-none placeholder:text-muted/70 focus:bg-raised focus:ring-2 focus:ring-accent/10"
                    />
                    <div className="slim-scroll max-h-36 space-y-0.5 overflow-y-auto">
                      {filteredCandidates.map((u) => (
                        <div key={u.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[11px] hover:bg-hover">
                          <Avatar user={u} size={28} />
                          <span className="truncate font-medium text-ink">{u.username}</span>
                          <button
                            onClick={() => run(`add:${u.id}`, () => onAddMembers?.(channel.id, [u.id]))}
                            disabled={busy === `add:${u.id}`}
                            className="ml-auto rounded-md bg-accent px-2.5 py-1 text-[10px] font-semibold text-white transition hover:bg-accent-hover disabled:opacity-40"
                          >
                            {busy === `add:${u.id}` ? "…" : "Add"}
                          </button>
                        </div>
                      ))}
                      {filteredCandidates.length === 0 && (
                        <p className="p-2 text-xs text-muted">Everyone's already here.</p>
                      )}
                    </div>
                    <button
                      onClick={() => {
                        setAdding(false);
                        setMemberQuery("");
                      }}
                      className="mt-1 w-full rounded-lg py-1.5 text-[10px] font-medium text-muted transition hover:bg-hover hover:text-ink"
                    >
                      Done
                    </button>
                  </div>
                )}
              </>
            )}

            {channel.isGroup && (
              <button
                onClick={() => leaveGroup()}
                disabled={busy === "leave"}
                className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-red-500/25 bg-red-500/10 py-2 text-[11px] font-semibold text-red-300 transition hover:bg-red-500/15 disabled:opacity-40"
              >
                <LogOut size={14} /> {busy === "leave" ? "Leaving…" : "Leave group"}
              </button>
            )}
            {panelError && (
              <p className="mt-2 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-[10px] text-red-300">{panelError}</p>
            )}
            <div className="mt-auto pt-4">
              <div className="rounded-xl border border-line/70 bg-raised/30 p-3 text-[10px] leading-relaxed text-muted">
                Messages render <span className="font-semibold text-ink/85">markdown</span> — try{" "}
                <code className="rounded bg-panel px-1 ring-1 ring-line/60">**bold**</code>,{" "}
                <code className="rounded bg-panel px-1 ring-1 ring-line/60">*italic*</code> and{" "}
                <code className="rounded bg-panel px-1 ring-1 ring-line/60">`code`</code>.
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* shared-media gallery */}
      {showMedia && (
        <div className="fixed inset-0 z-[95] grid animate-fade-in place-items-center p-4" role="dialog" aria-modal="true" aria-label="Shared media">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setShowMedia(false)} />
          <div
            ref={mediaModalRef}
            className="relative flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-shell shadow-float"
          >
            <div className="flex items-center justify-between border-b border-line/70 px-5 py-3.5">
              <div>
                <h2 className="text-[13.5px] font-semibold text-ink">Shared media</h2>
                <p className="mt-0.5 text-[10px] text-muted">
                  {mediaItems.length} file{mediaItems.length === 1 ? "" : "s"} in this conversation
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMedia(false)}
                aria-label="Close shared media"
                className="icon-btn-sm"
              >
                <X size={16} />
              </button>
            </div>

            <div className="slim-scroll overflow-y-auto px-5 py-4">
              {mediaLoading ? (
                <div className="grid place-items-center py-10">
                  <span className="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-accent" />
                </div>
              ) : mediaError ? (
                <p className="py-6 text-center text-[11px] text-red-300">{mediaError}</p>
              ) : mediaItems.length === 0 ? (
                <div className="grid place-items-center gap-2 py-10 text-center">
                  <Images size={30} className="text-muted dark:text-muted" />
                  <p className="text-[12px] font-medium text-ink">No media shared yet</p>
                  <p className="max-w-xs text-[10.5px] text-muted">
                    Photos and files sent in this conversation collect here.
                  </p>
                </div>
              ) : (
                <div className="space-y-5">
                  {mediaItems.filter((i) => i.mimeType?.startsWith("image/")).length > 0 && (
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                      {mediaItems
                        .filter((i) => i.mimeType?.startsWith("image/"))
                        .map((i) => (
                          <button
                            key={i.messageId}
                            onClick={() => onOpenImage({ url: i.url, name: i.name, size: i.size })}
                            title={i.name}
                            className="group aspect-square overflow-hidden rounded-lg bg-raised/60 ring-1 ring-line/70 transition hover:ring-accent/50"
                          >
                            <img
                              src={api.assetUrl(i.url)}
                              alt={i.name}
                              loading="lazy"
                              className="h-full w-full object-cover transition group-hover:scale-105"
                            />
                          </button>
                        ))}
                    </div>
                  )}
                  {mediaItems.filter((i) => !i.mimeType?.startsWith("image/")).length > 0 && (
                    <div>
                      <h4 className="mb-2 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-muted">Files</h4>
                      <div className="space-y-1">
                        {mediaItems
                          .filter((i) => !i.mimeType?.startsWith("image/"))
                          .map((i) => (
                            <div
                              key={i.messageId}
                              className="flex items-center gap-3 rounded-xl px-2 py-2 transition hover:bg-hover"
                            >
                              <FileText size={17} className="shrink-0 text-accent-text" />
                              <button
                                onClick={() => {
                                  onJumpToMessage?.(channel.id, i.messageId);
                                  setShowMedia(false);
                                }}
                                className="min-w-0 flex-1 text-left"
                                title="Jump to message"
                              >
                                <span className="block truncate text-[11px] font-medium text-ink">{i.name}</span>
                                <span className="block text-[9.5px] text-muted">
                                  {i.message?.sender?.username} · {timeAgo(i.createdAt)}
                                </span>
                              </button>
                              <a
                                href={api.assetUrl(i.url)}
                                download={i.name}
                                aria-label={`Download ${i.name}`}
                                className="rounded-lg p-2 text-muted transition hover:bg-hover hover:text-ink/80 dark:hover:bg-raised dark:hover:text-ink"
                              >
                                <Download size={16} />
                              </a>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
