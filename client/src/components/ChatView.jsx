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
  Zap,
  Check,
  MoreVertical,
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
  const [replyTo, setReplyTo] = useState(null);

  const canModerateOthers =
    meIsAdmin || (channel?.isGroup && channel.members?.some((m) => m.id === meId && m.role === "ADMIN"));
  const canPin = !channel?.isGroup || !!canModerateOthers;
  const [reports, setReports] = useState([]);
  const [reportsError, setReportsError] = useState("");
  const [pins, setPins] = useState([]);
  const [pinsError, setPinsError] = useState("");
  const inputApiRef = useRef(null);
  const imgInputRef = useRef(null);
  const mediaModalRef = useRef(null);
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

  const [showMedia, setShowMedia] = useState(false);
  const [mediaItems, setMediaItems] = useState([]);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaError, setMediaError] = useState("");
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

  const [searchResults, setSearchResults] = useState([]);
  const [searchMore, setSearchMore] = useState(false);
  useEffect(() => {
    const q = searchQuery.trim();
    if (!showSearch || !q || !channel?.id) {
      setSearchResults([]);
      setSearchMore(false);
      return;
    }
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

  // ---- Empty State: When no chat is selected ----
  if (!channel) {
    return (
      <div className="chat-bg relative hidden h-full flex-col items-center justify-center overflow-y-auto px-6 py-12 text-center md:flex">
        {/* Glowing backdrop elements */}
        <div className="pointer-events-none absolute h-96 w-96 rounded-full bg-blue-600/10 blur-3xl" />

        <div className="relative mb-6 grid h-20 w-20 place-items-center">
          <span
            aria-hidden
            className="absolute inset-0 rotate-12 rounded-3xl border border-blue-500/20 bg-blue-600/10 shadow-lg glow-accent"
          />
          <span className="relative grid h-16 w-16 place-items-center rounded-2xl border border-blue-500/30 bg-panel text-blue-400 shadow-2xl">
            <MessagesSquare size={28} strokeWidth={2} />
          </span>
          <span
            aria-hidden
            className="absolute -right-1 -top-1 grid h-6 w-6 place-items-center rounded-lg bg-blue-600 text-white shadow-md shadow-blue-500/40"
          >
            <Sparkles size={13} />
          </span>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-500/25 bg-blue-600/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-blue-400">
          <Zap size={12} className="text-blue-400" /> Real-time messaging
        </span>

        <h2 className="mt-4 text-[26px] font-extrabold tracking-tight text-white">
          Select a chat to begin talking.
        </h2>

        <p className="mt-2.5 max-w-md text-[13.5px] leading-relaxed text-muted">
          Connect with your peers in real-time. Share code, polls, media, and quick daily notes in a high-speed workspace.
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onOpenSearch}
            className="btn-primary gap-2 px-5 py-2.5 text-[13px] font-bold shadow-lg shadow-blue-600/30"
          >
            <Search size={15} /> Find conversation <ArrowUpRight size={15} />
          </button>
        </div>

        <div className="mt-8 flex items-center gap-2 rounded-xl border border-line/60 bg-shell/70 px-3.5 py-1.5 text-[11.5px] text-muted">
          <span className="font-semibold text-white">Pro-tip:</span> Press
          <kbd className="rounded border border-line bg-panel px-1.5 py-0.5 font-mono text-[10px] text-blue-300">
            Ctrl + K
          </kbd>
          anywhere to trigger Command Palette
        </div>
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

  const loadedIds = new Set((messages ?? []).map((m) => m.id));
  const matchIds = searchResults.filter((m) => loadedIds.has(m.id)).map((m) => m.id);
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
      {/* File drop overlay */}
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-50 grid animate-fade-in place-items-center bg-blue-950/40 p-6 backdrop-blur-sm">
          <div className="rounded-3xl border-2 border-dashed border-blue-500 bg-shell/95 px-8 py-6 text-center shadow-2xl">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-blue-600/20 text-blue-400">
              <Sparkles size={24} />
            </span>
            <p className="mt-3 text-base font-bold text-white">Drop file to attach</p>
            <p className="mt-1 text-[12px] text-muted">Supports images, PDF, text, md, zip up to 10 MB</p>
          </div>
        </div>
      )}

      <div className="flex h-full min-w-0 flex-1 flex-col">
        {/* Chat Header */}
        <header className="gradient-header flex min-h-[62px] shrink-0 items-center justify-between gap-3 border-b border-line/80 px-3.5 py-2 sm:px-5">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to conversations"
              className="icon-btn h-9 w-9 -ml-1 md:hidden"
            >
              <ArrowLeft size={18} />
            </button>

            {channel.isGroup ? (
              <ChannelAvatar channel={channel} size={42} />
            ) : (
              <Avatar user={peer ?? { username: channel.name }} online={online} size={42} ringClass="ring-1 ring-blue-500/25" />
            )}

            <button
              type="button"
              className="min-w-0 flex-1 rounded-xl py-0.5 text-left transition hover:opacity-90"
              onClick={() => setShowInfo(true)}
              title="View room details & settings"
            >
              <div className="flex items-center gap-2">
                <h2 className="truncate text-[15px] font-bold tracking-tight text-ink">
                  {channel.name}
                </h2>
                {channel.isGroup && (
                  <span className="rounded-full bg-blue-600/20 px-2 py-0.5 text-[9.5px] font-bold text-blue-300">
                    Group
                  </span>
                )}
                {channel.muted && (
                  <VolumeX size={13} className="text-muted" title="Notifications muted" />
                )}
              </div>
              <p className={`mt-0.5 flex items-center gap-1.5 text-[11px] ${online ? "text-emerald-400 font-semibold" : "text-muted"}`}>
                {typingUsers.length > 0 ? (
                  <span className="flex items-center gap-1 truncate font-semibold text-blue-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-blue-400 animate-ping" />
                    {typingUsers.join(", ")} typing…
                  </span>
                ) : (
                  <span className="truncate">{subtitle}</span>
                )}
              </p>
            </button>
          </div>

          <div className="flex items-center gap-1">
            {!connected && (
              <span
                className="hidden items-center gap-1.5 rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-1 text-[10.5px] font-semibold text-amber-300 sm:inline-flex"
                title="Offline mode — messages will send when connected"
              >
                <WifiOff size={12} /> Offline
              </span>
            )}

            <button
              type="button"
              onClick={() => setShowMedia(true)}
              title="Shared media & attachments"
              aria-label="Shared media"
              className="icon-btn h-9 w-9 text-muted hover:text-blue-400"
            >
              <Images size={17} />
            </button>

            <button
              type="button"
              onClick={() => {
                setShowSearch((s) => !s);
                setSearchQuery("");
                setMatchIdx(0);
              }}
              title="Search messages in chat"
              aria-label="Search in conversation"
              aria-expanded={showSearch}
              className={`icon-btn h-9 w-9 ${
                showSearch ? "bg-blue-600/20 text-blue-300 ring-1 ring-blue-500/30" : "text-muted hover:text-blue-400"
              }`}
            >
              <Search size={17} />
            </button>

            <button
              type="button"
              onClick={() => setShowInfo((s) => !s)}
              title="Conversation details"
              aria-label="Toggle conversation info"
              aria-expanded={showInfo}
              className={`icon-btn h-9 w-9 ${
                showInfo ? "bg-blue-600/20 text-blue-300 ring-1 ring-blue-500/30" : "text-muted hover:text-blue-400"
              }`}
            >
              <PanelRight size={17} />
            </button>
          </div>
        </header>

        {/* In-chat search banner */}
        {showSearch && (
          <div className="flex h-11 items-center gap-2 border-b border-line bg-shell/95 px-4 shadow-sm">
            <Search size={15} className="shrink-0 text-blue-400" />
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
              className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-muted/60"
            />
            {searchQuery.trim() && (
              <span className="shrink-0 rounded-md bg-blue-600/20 px-2 py-0.5 text-[10px] font-bold tabular-nums text-blue-300">
                {searchResults.length
                  ? `${Math.min(matchIdx + 1, searchResults.length)} of ${searchResults.length}${searchMore ? "+" : ""}`
                  : "No matches"}
              </span>
            )}
            <button
              type="button"
              onClick={() => stepMatch(-1)}
              disabled={!searchResults.length}
              aria-label="Previous match"
              className="icon-btn-sm disabled:opacity-30"
            >
              <ChevronUp size={16} />
            </button>
            <button
              type="button"
              onClick={() => stepMatch(1)}
              disabled={!searchResults.length}
              aria-label="Next match"
              className="icon-btn-sm disabled:opacity-30"
            >
              <ChevronDown size={16} />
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
              <X size={16} />
            </button>
          </div>
        )}

        {!connected && (
          <div className="flex items-center justify-center gap-2 border-b border-amber-500/20 bg-amber-500/10 px-4 py-1.5 text-[11px] font-semibold text-amber-300 sm:hidden">
            <WifiOff size={14} /> Reconnecting — messages will send once restored.
          </div>
        )}

        {/* Message list viewport */}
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

        {/* Message Request Banner or Composer */}
        {channel.isRequest ? (
          <div className="border-t border-line/80 bg-shell px-4 py-3">
            <div className="mx-auto flex w-full max-w-[820px] flex-wrap items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-blue-500/25 bg-blue-600/15 text-blue-300">
                <Inbox size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-bold text-white">Message Request</p>
                <p className="truncate text-[11px] text-muted">
                  {channel.peer?.username ?? "Someone"} sent you a message request. Accept to reply.
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onAcceptRequest?.(channel.id)}
                  className="btn-primary shrink-0 px-4 py-2 text-[12px] font-bold"
                >
                  Accept Request
                </button>
                <button
                  type="button"
                  onClick={() => onDeclineRequest?.(channel.id)}
                  className="btn-ghost shrink-0 px-3.5 py-2 text-[12px]"
                >
                  Decline
                </button>
              </div>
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

      {/* Info Panel (Right Drawer) */}
      {showInfo && (
        <div className="absolute inset-0 z-40" role="dialog" aria-modal="true" aria-label="Conversation info">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-xs animate-fade-in" onClick={() => setShowInfo(false)} />
          <aside
            ref={infoPanelRef}
            className="slim-scroll absolute bottom-0 right-0 top-0 flex w-full max-w-[360px] flex-col overflow-y-auto border-l border-line/80 bg-shell p-5 shadow-2xl animate-slide-in-right"
          >
            <div className="flex items-center justify-between border-b border-line/70 pb-3">
              <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-blue-400">
                {channel.isGroup ? "Group Details" : "User Profile"}
              </h3>
              <button
                type="button"
                onClick={() => setShowInfo(false)}
                aria-label="Close info panel"
                className="icon-btn-sm"
              >
                <X size={18} />
              </button>
            </div>

            {/* Room identity card */}
            <div className="mt-4 flex items-center gap-3.5 rounded-2xl border border-line/80 bg-raised/40 p-3.5 shadow-sm">
              {channel.isGroup ? (
                <div className="relative shrink-0">
                  <ChannelAvatar channel={channel} size={46} />
                  {canModerateOthers && (
                    <>
                      <button
                        type="button"
                        title="Upload room picture"
                        aria-label="Change room picture"
                        disabled={busy === "image"}
                        onClick={() => imgInputRef.current?.click()}
                        className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-blue-600 text-white shadow transition hover:bg-blue-500 disabled:opacity-50"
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
                          e.target.value = "";
                          if (file) run("image", () => onSetImage(channel.id, file));
                        }}
                      />
                    </>
                  )}
                </div>
              ) : (
                <Avatar user={peer ?? { username: channel.name }} size={46} ringClass="ring-1 ring-blue-500/30" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-bold text-ink">{channel.name}</p>
                <p className="truncate text-[11px] text-muted">{subtitle}</p>
                {channel.isGroup && canModerateOthers && channel.imageUrl && (
                  <button
                    type="button"
                    disabled={busy === "image"}
                    onClick={() => run("image", () => onSetImage(channel.id, null))}
                    className="mt-1 text-[10px] font-semibold text-blue-400 transition hover:underline disabled:opacity-50"
                  >
                    {busy === "image" ? "Removing…" : "Remove image"}
                  </button>
                )}
              </div>
            </div>

            {/* Mute and Archive Toggles */}
            <div className="mt-3 space-y-1.5">
              <button
                onClick={() => onToggleMute?.(channel.id, !channel.muted)}
                className={`flex w-full items-center gap-3 rounded-xl border border-line/70 px-3 py-2.5 text-[12px] font-semibold transition ${
                  channel.muted
                    ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                    : "bg-panel/70 text-ink/90 hover:bg-hover hover:text-white"
                }`}
              >
                {channel.muted ? <VolumeX size={16} /> : <Volume2 size={16} className="text-blue-400" />}
                <span className="flex-1 text-left">
                  {channel.muted ? "Muted" : "Mute Notifications"}
                </span>
                <span className="text-[10px] text-muted">{channel.muted ? "On" : "Off"}</span>
              </button>

              <button
                onClick={() => onToggleArchive?.(channel.id, !channel.archived)}
                className="flex w-full items-center gap-3 rounded-xl border border-line/70 bg-panel/70 px-3 py-2.5 text-[12px] font-semibold text-ink/90 transition hover:bg-hover hover:text-white"
              >
                {channel.archived ? <ArchiveRestore size={16} className="text-blue-400" /> : <Archive size={16} className="text-blue-400" />}
                <span className="flex-1 text-left">
                  {channel.archived ? "Unarchive Conversation" : "Archive Conversation"}
                </span>
                <span className="text-[10px] text-muted">{channel.archived ? "Archived" : "Active"}</span>
              </button>
            </div>

            {/* Pinned Messages list */}
            {pins.length > 0 && (
              <div className="mt-5 border-t border-line/70 pt-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-blue-400">
                    Pinned Messages
                  </h4>
                  <span className="rounded-full bg-blue-600/20 px-2 py-0.5 text-[9.5px] font-bold text-blue-300">
                    {pins.length}
                  </span>
                </div>
                {pinsError && <p className="mt-2 text-xs text-red-400">{pinsError}</p>}
                <div className="mt-2.5 space-y-1.5">
                  {pins.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      title="Jump to message"
                      onClick={() => {
                        onJumpToMessage?.(p.channelId, p.id);
                        setShowInfo(false);
                      }}
                      className="flex w-full items-start gap-2.5 rounded-xl border border-line/60 bg-panel/70 p-2 text-left transition hover:border-blue-500/30 hover:bg-hover"
                    >
                      <Avatar user={p.sender} size={28} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-1">
                          <span className="truncate text-[11px] font-bold text-white">
                            {p.sender?.username}
                          </span>
                          <span className="shrink-0 text-[9.5px] text-muted">{timeAgo(p.createdAt)}</span>
                        </span>
                        <span className="mt-0.5 block truncate text-[10.5px] text-muted">
                          {p.isDeleted ? "Message deleted" : p.content || p.attachment?.name || "Attachment"}
                        </span>
                      </span>
                      <Pin size={13} className="mt-1 shrink-0 text-blue-400" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Moderation Reports Section */}
            {channel.isGroup && canModerateOthers && (
              <div className="mt-5 border-t border-line/70 pt-4">
                <h4 className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-blue-400">
                  Room Reports {reports.length > 0 ? `(${reports.length})` : ""}
                </h4>
                {reportsError && <p className="mt-2 text-xs text-red-400">{reportsError}</p>}
                {reports.length === 0 && !reportsError && (
                  <p className="mt-2 text-[12px] text-muted">No reported messages.</p>
                )}
                <div className="mt-2.5 space-y-2">
                  {reports.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-xl border border-line/80 bg-raised/50 p-2.5 shadow-sm"
                    >
                      <p className="truncate text-[11.5px] font-medium text-white">
                        {r.message?.isDeleted ? "Deleted message" : r.message?.content || "Attachment"}
                      </p>
                      <p className="mt-0.5 text-[10px] text-muted">
                        from {r.message?.sender?.username ?? "unknown"} · reported by {r.reporter?.username ?? "unknown"}
                      </p>
                      <div className="mt-2 flex gap-2">
                        {!r.message?.isDeleted && (
                          <button
                            onClick={() => {
                              onDelete?.(r.message.id);
                              setReports((prev) => prev.filter((x) => x.id !== r.id));
                            }}
                            className="rounded-lg bg-red-500/20 px-2.5 py-1 text-[10.5px] font-bold text-red-300 transition hover:bg-red-500/30"
                          >
                            Delete message
                          </button>
                        )}
                        <button
                          onClick={() => dismissReport(r.id)}
                          className="rounded-lg border border-line px-2.5 py-1 text-[10.5px] font-semibold text-muted transition hover:bg-hover hover:text-white"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Members List */}
            <div className="mt-5 border-t border-line/70 pt-4">
              <div className="flex items-center justify-between">
                <h4 className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-blue-400">
                  Members ({channel.members?.length ?? 0})
                </h4>
                {channel.isGroup && (
                  <button
                    onClick={() => {
                      setRenameValue(channel.name ?? "");
                      setRenaming((r) => !r);
                    }}
                    className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-blue-400 transition hover:underline"
                  >
                    <Pencil size={12} /> Rename
                  </button>
                )}
              </div>

              {renaming && channel.isGroup && (
                <form
                  className="mt-2.5 flex gap-1.5"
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
                    placeholder="New room name"
                    aria-label="Group name"
                    className="field min-w-0 flex-1 py-1.5 text-[12px]"
                  />
                  <button
                    type="submit"
                    disabled={!renameValue.trim() || busy === "rename"}
                    className="btn-primary shrink-0 px-3 py-1.5 text-[11px]"
                  >
                    {busy === "rename" ? "…" : "Save"}
                  </button>
                </form>
              )}

              <ul className="mt-2.5 space-y-1">
                {(channel.members ?? []).map((m) => {
                  const st = presence[m.id]?.status ?? m.status;
                  const isAdmin = m.role === "ADMIN";
                  return (
                    <li
                      key={m.id}
                      className="group/member flex items-center gap-2.5 rounded-xl p-2 transition hover:bg-hover"
                    >
                      <Avatar user={m} size={32} />
                      <div className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-[12px] font-semibold text-white">
                          <span className="truncate">{m.username}</span>
                          {isAdmin && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/20 px-1.5 py-0.2 text-[9px] font-bold text-amber-300">
                              <Crown size={9} /> Admin
                            </span>
                          )}
                          {m.id === meId && <span className="text-[10px] text-muted">(you)</span>}
                        </span>
                        <span className={`flex items-center gap-1 text-[10px] ${st === "ONLINE" ? "text-emerald-400" : "text-muted"}`}>
                          <span className={`h-1.5 w-1.5 rounded-full ${st === "ONLINE" ? "bg-emerald-400" : "bg-muted/40"}`} />
                          {st === "ONLINE" ? "Active" : "Offline"}
                        </span>
                      </div>

                      {channel.isGroup && iAmAdmin && m.id !== meId && (
                        <div className="hidden shrink-0 items-center gap-1 group-hover/member:flex">
                          <button
                            title={isAdmin ? `Dismiss ${m.username} as admin` : `Promote ${m.username} to admin`}
                            aria-label={isAdmin ? `Dismiss ${m.username} as admin` : `Make ${m.username} admin`}
                            onClick={() =>
                              run(`role:${m.id}`, () =>
                                isAdmin ? onDismissAdmin?.(channel.id, m.id) : onMakeAdmin?.(channel.id, m.id)
                              )
                            }
                            disabled={busy === `role:${m.id}`}
                            className="grid h-7 w-7 place-items-center rounded-lg text-muted transition hover:bg-amber-500/10 hover:text-amber-300"
                          >
                            <ShieldCheck size={14} />
                          </button>
                          <button
                            title={`Remove ${m.username}`}
                            aria-label={`Remove ${m.username}`}
                            onClick={() => removeMember(m.id, m.username)}
                            disabled={busy === `rm:${m.id}`}
                            className="grid h-7 w-7 place-items-center rounded-lg text-muted transition hover:bg-red-500/10 hover:text-red-400"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>

              {/* Add member controls */}
              {channel.isGroup && (!inviteLocked || iAmAdmin) && (
                <div className="mt-3">
                  {!adding ? (
                    <button
                      onClick={() => setAdding(true)}
                      className="btn-ghost w-full gap-2 py-2 text-[11.5px]"
                    >
                      <UserPlus size={15} /> Add member
                    </button>
                  ) : (
                    <div className="rounded-2xl border border-line/80 bg-panel p-2.5 shadow-sm">
                      <input
                        value={memberQuery}
                        onChange={(e) => setMemberQuery(e.target.value)}
                        placeholder="Search users to add…"
                        aria-label="Search users to add"
                        className="field mb-2 py-1.5 text-[11.5px]"
                      />
                      <div className="slim-scroll max-h-40 space-y-1 overflow-y-auto">
                        {filteredCandidates.map((u) => (
                          <div key={u.id} className="flex items-center gap-2 rounded-xl p-2 text-[11.5px] hover:bg-hover">
                            <Avatar user={u} size={28} />
                            <span className="min-w-0 flex-1 truncate font-medium text-white">{u.username}</span>
                            <button
                              onClick={() => run(`add:${u.id}`, () => onAddMembers?.(channel.id, [u.id]))}
                              disabled={busy === `add:${u.id}`}
                              className="rounded-lg bg-blue-600 px-3 py-1 text-[10.5px] font-bold text-white transition hover:bg-blue-500 disabled:opacity-40"
                            >
                              {busy === `add:${u.id}` ? "…" : "Add"}
                            </button>
                          </div>
                        ))}
                        {filteredCandidates.length === 0 && (
                          <p className="p-3 text-center text-[11px] text-muted">Everyone is already in this room.</p>
                        )}
                      </div>
                      <button
                        onClick={() => {
                          setAdding(false);
                          setMemberQuery("");
                        }}
                        className="mt-2 w-full rounded-xl border border-line/60 py-1.5 text-[11px] font-semibold text-muted transition hover:bg-hover hover:text-white"
                      >
                        Done
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Leave group */}
              {channel.isGroup && (
                <button
                  onClick={() => leaveGroup()}
                  disabled={busy === "leave"}
                  className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-red-500/25 bg-red-950/20 py-2.5 text-[12px] font-bold text-red-400 transition hover:bg-red-900/30 disabled:opacity-40"
                >
                  <LogOut size={15} /> {busy === "leave" ? "Leaving…" : "Leave Group"}
                </button>
              )}

              {panelError && (
                <p className="mt-2 rounded-xl border border-red-500/30 bg-red-950/40 px-3 py-2 text-[11px] text-red-300">
                  {panelError}
                </p>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Shared Media Gallery Modal */}
      {showMedia && (
        <div
          className="fixed inset-0 z-50 grid animate-fade-in place-items-center bg-black/70 p-4 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label="Shared media"
        >
          <div className="absolute inset-0" onClick={() => setShowMedia(false)} />
          <div
            ref={mediaModalRef}
            className="frosted-card relative flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-[26px] border border-blue-500/25 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-line/80 px-6 py-4">
              <div>
                <h2 className="text-[15px] font-bold text-white">Shared Media & Files</h2>
                <p className="mt-0.5 text-[11px] text-muted">
                  {mediaItems.length} item{mediaItems.length === 1 ? "" : "s"} in this conversation
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMedia(false)}
                aria-label="Close shared media"
                className="icon-btn-sm"
              >
                <X size={18} />
              </button>
            </div>

            <div className="slim-scroll overflow-y-auto p-6">
              {mediaLoading ? (
                <div className="grid place-items-center py-12">
                  <span className="h-7 w-7 animate-spin rounded-full border-2 border-line border-t-blue-500" />
                </div>
              ) : mediaError ? (
                <p className="py-8 text-center text-[12px] text-red-400">{mediaError}</p>
              ) : mediaItems.length === 0 ? (
                <div className="grid place-items-center gap-3 py-12 text-center">
                  <Images size={36} className="text-muted/60" />
                  <p className="text-[13.5px] font-bold text-white">No media shared yet</p>
                  <p className="max-w-xs text-[11.5px] text-muted">
                    Images and attachments shared in this room will appear here automatically.
                  </p>
                </div>
              ) : (
                <div className="space-y-6">
                  {mediaItems.filter((i) => i.mimeType?.startsWith("image/")).length > 0 && (
                    <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
                      {mediaItems
                        .filter((i) => i.mimeType?.startsWith("image/"))
                        .map((i) => (
                          <button
                            key={i.messageId}
                            onClick={() => onOpenImage({ url: i.url, name: i.name, size: i.size })}
                            title={i.name}
                            className="group aspect-square overflow-hidden rounded-xl border border-line/80 bg-raised/50 transition hover:border-blue-500 hover:scale-[1.02]"
                          >
                            <img
                              src={api.assetUrl(i.url)}
                              alt={i.name}
                              loading="lazy"
                              className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                            />
                          </button>
                        ))}
                    </div>
                  )}

                  {mediaItems.filter((i) => !i.mimeType?.startsWith("image/")).length > 0 && (
                    <div>
                      <h4 className="mb-2.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-blue-400">
                        Files & Documents
                      </h4>
                      <div className="space-y-1.5">
                        {mediaItems
                          .filter((i) => !i.mimeType?.startsWith("image/"))
                          .map((i) => (
                            <div
                              key={i.messageId}
                              className="flex items-center gap-3 rounded-xl border border-line/60 bg-panel/70 p-2.5 transition hover:bg-hover"
                            >
                              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-blue-600/15 text-blue-400">
                                <FileText size={18} />
                              </span>
                              <button
                                onClick={() => {
                                  onJumpToMessage?.(channel.id, i.messageId);
                                  setShowMedia(false);
                                }}
                                className="min-w-0 flex-1 text-left"
                                title="Jump to message"
                              >
                                <span className="block truncate text-[12px] font-bold text-white">{i.name}</span>
                                <span className="block text-[10px] text-muted">
                                  {i.message?.sender?.username} · {timeAgo(i.createdAt)}
                                </span>
                              </button>
                              <a
                                href={api.assetUrl(i.url)}
                                download={i.name}
                                aria-label={`Download ${i.name}`}
                                className="rounded-lg p-2 text-muted transition hover:bg-hover hover:text-white"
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
