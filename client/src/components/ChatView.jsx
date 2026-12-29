import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  NotebookPen,
  BookOpenCheck,
  ChevronRight,
  Pin,
  ArrowUpRight,
  PanelRight,
  ArrowLeft,
  Pencil,
  X,
  UserPlus,
  LogOut,
  ShieldCheck,
  Crown,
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
  Flag,
  Settings2,
  Download,
  Inbox,
  Paperclip,
  Bell,
  Check,
} from "lucide-react";
import MessageList, { ReadFooter } from "./MessageList.jsx";
import ChannelAvatar, { groupHue } from "./ChannelAvatar.jsx";
import MessageInput from "./MessageInput.jsx";
import GroupDecisions, { decisionDetails, decisionTitle, useGroupDecisions } from "./GroupDecisions.jsx";
import GroupLeadContact from "./GroupLeadContact.jsx";
import { lastSeenText, timeAgo } from "./MessageBubble.jsx";
import Avatar from "./Avatar.jsx";
import { api } from "../api.js";
import { useFocusTrap } from "../lib/focusTrap.js";
import { confirmDialog } from "../lib/confirm.js";
import { toast } from "../lib/toast.js";
import { afterReadingPoint } from "../lib/readingPoint.js";
import { formatDueDate, formatReminder, localDay } from "./FollowUpSchedule.jsx";

function FollowUpContextBar({ note, onBack, onDismiss, onUpdate }) {
  const [busy, setBusy] = useState(false);
  const [snooze, setSnooze] = useState(false);
  async function update(change) {
    if (busy) return;
    setBusy(true);
    try { await onUpdate(note.id, change); setSnooze(false); }
    catch (error) { toast(error.message || "Couldn’t update follow-up.", "error"); }
    finally { setBusy(false); }
  }
  const tomorrow = () => { const date = new Date(); date.setDate(date.getDate() + 1); date.setHours(9, 0, 0, 0); return date.toISOString(); };
  const dateLabel = note.completedAt ? "Completed" : note.dueOn === localDay() ? "Due today" : note.dueOn ? "Due " + formatDueDate(note.dueOn) : note.remindAt ? formatReminder(note.remindAt) : "Private follow-up";
  return (
    <div className="relative flex shrink-0 flex-wrap items-center gap-2 border-b border-warn/25 bg-warn/10 px-3 py-2 sm:px-5" aria-label="Private follow-up context">
      <button type="button" className="btn-quiet min-h-8 px-2 md:hidden" onClick={onBack}><ArrowLeft size={15} aria-hidden="true" /> Follow-ups</button>
      <Bell size={16} className="shrink-0 text-warn" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <p className="min-w-0 truncate text-sm font-medium text-ink"><span className="text-warn">Private follow-up:</span> {note.body}</p>
          <p className="shrink-0 text-xs text-muted">{dateLabel}</p>
        </div>
      </div>
      {!note.completedAt && <div className="relative">
        <button type="button" disabled={busy} className="btn-ghost min-h-8 px-2.5 text-xs" aria-expanded={snooze} onClick={() => setSnooze((open) => !open)}>Snooze</button>
        {snooze && <div className="menu absolute right-0 top-full z-40 mt-1 w-40">
          <button type="button" className="menu-item w-full" disabled={busy} onClick={() => update({ remindAt: new Date(Date.now() + 3600000).toISOString() })}>In 1 hour</button>
          <button type="button" className="menu-item w-full" disabled={busy} onClick={() => update({ remindAt: tomorrow() })}>Tomorrow at 9 AM</button>
        </div>}
      </div>}
      <button type="button" className="btn-primary min-h-8 px-2.5 text-xs" disabled={busy} onClick={() => update({ done: !note.completedAt })}>
        <Check size={14} aria-hidden="true" /> {note.completedAt ? "Reopen" : "Mark done"}
      </button>
      <button type="button" className="icon-btn-sm" aria-label="Dismiss follow-up context" onClick={onDismiss}><X size={15} /></button>
    </div>
  );
}

export default function ChatView({
  channel,
  historyLoaded,
  messages,
  pageInfo = {},
  loadingOlder,
  onLoadOlder,
  loadingNewer,
  onLoadNewer,
  jumpId,
  followUpContext,
  onBackToFollowUps,
  onDismissFollowUp,
  onUpdateFollowUp,
  onMarkDecision,
  onUpdateDecision,
  onJumpToMessage,
  unreadAnchor,
  meId,
  meUsername,
  socket,
  typingUsers,
  presence,
  connected,
  syncState,
  onRetrySync,
  onBack,
  onEdit,
  onDelete,
  onToggleReaction,
  onQueue,
  onRetry,
  onDiscard,
  onOpenImage,
  onOpenProfile,
  onContactLead,
  onToggleMute,
  onToggleArchive,
  meIsAdmin = false,
  onReport,
  onRename,
  onInviteMembers,
  onFollowUp,
  onReadingPointChange,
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
  const [showDecisions, setShowDecisions] = useState(false);
  const [leadContactGroupId, setLeadContactGroupId] = useState(null);
  const decisionSummary = useGroupDecisions(channel?.isGroup ? channel.id : null, socket);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [busy, setBusy] = useState("");
  const [panelError, setPanelError] = useState("");
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [matchIdx, setMatchIdx] = useState(0);
  const [replyTo, setReplyTo] = useState(null);

  const canManageGroup = !!(channel?.isGroup && channel.members?.some((m) => m.id === meId && m.role === "ADMIN"));
  const canModerateOthers = meIsAdmin || canManageGroup;
  const hasOtherLead = channel?.isGroup && channel.members?.some((member) => member.role === "ADMIN" && member.id !== meId);
  const canPin = !channel?.isGroup || !!canModerateOthers;
  const [reports, setReports] = useState([]);
  const [reportsError, setReportsError] = useState("");
  const [reportBusy, setReportBusy] = useState(null);
  const refreshDecisions = decisionSummary.refresh;
  const markDecision = useCallback(async (messageId, marked) => {
    if (!onMarkDecision) return null;
    const decision = await onMarkDecision(messageId, marked);
    if (decision) refreshDecisions();
    return decision;
  }, [onMarkDecision, refreshDecisions]);
  const updateDecision = useCallback(async (id, change) => {
    if (!onUpdateDecision) return undefined;
    const decision = await onUpdateDecision(id, change);
    if (decision) refreshDecisions();
    return decision;
  }, [onUpdateDecision, refreshDecisions]);
  const [pins, setPins] = useState([]);
  const [pinsError, setPinsError] = useState("");
  const [pinsVersion, setPinsVersion] = useState(0);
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
    setShowDecisions(false);
    setRenaming(false);
    setPanelError("");
    setShowSearch(false);
    setSearchQuery("");
    setSearchResults([]);
    setSearchMore(false);
    setMatchIdx(0);
    setReplyTo(null);
    setReports([]);
    setReportsError("");
    setReportBusy(null);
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

  useEffect(() => {
    if (!socket || !channel?.id || !canModerateOthers) return;
    const onReportUpdated = (event) => {
      if (event?.channelId === channel.id && showInfo) loadReports();
    };
    socket.on("report:updated", onReportUpdated);
    return () => socket.off("report:updated", onReportUpdated);
  }, [socket, channel?.id, canModerateOthers, showInfo, loadReports]);

  const pinCount = channel?.pins ?? 0;
  useEffect(() => {
    if (!channel?.id || (!showInfo && !pinCount)) return;
    const controller = new AbortController();
    api.channelPins(channel.id, controller.signal)
      .then(({ pins: list }) => {
        if (controller.signal.aborted) return;
        setPins(list ?? []);
        setPinsError("");
      })
      .catch((error) => {
        if (!controller.signal.aborted) setPinsError(error.message || "Couldn’t load pinned messages.");
      });
    return () => controller.abort();
  }, [showInfo, channel?.id, pinCount, pinsVersion]);

  useEffect(() => {
    if (!socket || !channel?.id) return;
    const onPin = (event) => {
      if (event?.channelId === channel.id) setPinsVersion((version) => version + 1);
    };
    socket.on("message:pin", onPin);
    return () => socket.off("message:pin", onPin);
  }, [socket, channel?.id]);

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
      message: "They’ll lose access to the conversation until a member adds them again.",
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
    if (reportBusy) return;
    setReportBusy({ id: reportId, action: "dismiss" });
    setReportsError("");
    try {
      await api.dismissReport(channel.id, reportId);
      setReports((prev) => prev.filter((r) => r.id !== reportId));
    } catch (e) {
      setReportsError(e?.message || "Couldn't dismiss the report");
    } finally {
      setReportBusy(null);
    }
  }

  async function deleteReportedMessage(report) {
    if (reportBusy) return;
    const ok = await confirmDialog({
      title: "Delete the reported message?",
      message: "The message will be removed for everyone in this conversation. All open reports for it will be resolved.",
      confirmLabel: "Delete message",
      cancelLabel: "Cancel",
      danger: true,
    });
    if (!ok) return;
    setReportBusy({ id: report.id, action: "delete" });
    setReportsError("");
    try {
      const deleted = await onDelete?.(report.message.id);
      if (!deleted) {
        setReportsError("Couldn't delete the message.");
        return;
      }
      setReports((prev) => prev.filter((x) => x.id !== report.id));
      await loadReports();
    } catch (e) {
      setReportsError(e?.message || "Couldn't delete the message.");
    } finally {
      setReportBusy(null);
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
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [searchAttempt, setSearchAttempt] = useState(0);
  useEffect(() => {
    const q = searchQuery.trim();
    setSearchResults([]);
    setSearchMore(false);
    setSearchError(false);
    if (!showSearch || !q || !channel?.id) {
      setSearchLoading(false);
      return;
    }
    setSearchLoading(true);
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
          if (!cancelled) setSearchError(true);
        })
        .finally(() => {
          if (!cancelled) setSearchLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [showSearch, searchQuery, channel?.id, searchAttempt]);

  // ---- Empty State: When no chat is selected ----
  if (!channel) return null;

  const peer = channel.peer;
  const peerPresence = peer ? presence[peer.id] : null;
  const peerLastSeen = lastSeenText(peerPresence ? peerPresence.lastSeen : peer?.lastSeen, peerPresence ? peerPresence.status : peer?.status);
  const subtitle = channel.isGroup
    ? `${channel.members?.length ?? 0} member${(channel.members?.length ?? 0) === 1 ? "" : "s"}`
    : peerLastSeen;

  const online = channel.isGroup ? false : (peerPresence ? peerPresence.status : peer?.status) === "ONLINE";
  const myRole = channel.isGroup ? channel.members?.find((m) => m.id === meId)?.role : null;
  const iAmAdmin = myRole === "ADMIN";
  const inviteLocked = channel.onlyAdminsCanAdd ?? false;

  const newestPin = pinCount > 0 ? pins.find((pin) => pin.channelId === channel.id) : null;
  const groupMembers = channel.members ?? [];
  const canInvite = channel.isGroup && (!inviteLocked || iAmAdmin);
  const showProfile = () => {
    if (!peer) return;
    setShowInfo(false);
    onOpenProfile?.(peer);
  };
  const openFiles = () => {
    setShowInfo(false);
    setShowMedia(true);
  };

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
      className="chat-room relative flex h-full min-w-0 flex-1"
      data-group-hue={channel.isGroup ? groupHue(channel) : undefined}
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
        <div className="pointer-events-none absolute inset-0 z-50 grid animate-fade-in place-items-center bg-app/70 p-6 backdrop-blur-[2px]">
          <div className="rounded-2xl border-2 border-dashed border-accent/50 bg-panel px-8 py-7 text-center shadow-pop">
            <span className="mx-auto grid h-11 w-11 place-items-center rounded-lg bg-accent-surface text-accent-text">
              <Paperclip size={20} aria-hidden="true" />
            </span>
            <p className="mt-3 text-[14px] font-semibold text-ink">Drop to attach</p>
            <p className="mt-1 font-mono text-[9px] uppercase tracking-[0.12em] text-muted">
              Images · PDF · text · ZIP · 10 MB max
            </p>
          </div>
        </div>
      )}

      <div className="flex h-full min-w-0 flex-1 flex-col">
        <header className="conversation-header flex min-h-[68px] shrink-0 items-center justify-between gap-2 px-3 py-2 sm:gap-4 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
            <button type="button" onClick={onBack} aria-label="Back to conversations" className="icon-btn -ml-1.5 md:hidden">
              <ArrowLeft size={19} aria-hidden="true" />
            </button>
            {followUpContext && <button type="button" onClick={onBackToFollowUps} aria-label="Back to follow-ups"
              className="btn-ghost hidden min-h-8 shrink-0 gap-1.5 px-2 text-xs md:inline-flex"><ArrowLeft size={14} aria-hidden="true" /> Follow-ups</button>}
            <button type="button" onClick={channel.isGroup ? () => setShowInfo(true) : showProfile}
              className="flex min-w-0 items-center gap-2.5 rounded-lg text-left sm:gap-3"
              aria-label={channel.isGroup ? "Open group details" : "View @" + channel.name + " profile"}>
              {channel.isGroup ? (
                <ChannelAvatar channel={channel} size={38} />
              ) : (
                <Avatar user={peer ?? { username: channel.name }} online={online} size={38} />
              )}
              <div className="min-w-0">
                <h2 className="truncate font-display text-[17px] font-semibold tracking-tight text-ink sm:text-[19px]">{channel.isGroup ? channel.name : `@${peer?.username ?? channel.name}`}</h2>
                <p className="truncate text-xs text-muted">
                  {typingUsers.length ? (
                    <span className="text-accent-text">{typingUsers.length <= 2 ? typingUsers.join(" and ") : typingUsers.length + " people"} typing…</span>
                  ) : (
                    channel.isGroup ? subtitle : channel.isRequest ? "Direct message · Request pending" : ["Direct message", peerLastSeen].filter(Boolean).join(" · ")
                  )}
                </p>
              </div>
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            {hasOtherLead && <button type="button" onClick={() => setLeadContactGroupId(channel.id)} title="Contact group lead privately" aria-label="Contact group lead"
              className="icon-btn sm:flex sm:w-auto sm:gap-2 sm:rounded-lg sm:border sm:border-line sm:px-2.5 sm:text-xs sm:font-semibold min-[1240px]:hidden">
              <Crown size={16} aria-hidden="true" /><span className="hidden xl:inline">Contact lead</span>
            </button>}
            {!channel.isRequest && (
              <button type="button" onClick={() => onFollowUp(channel.id)} title="Conversation follow-ups" aria-label="Conversation follow-ups"
                className="icon-btn thread-follow-up sm:flex sm:w-auto sm:gap-2 sm:rounded-lg sm:border sm:px-3 sm:text-xs sm:font-semibold">
                <NotebookPen size={17} aria-hidden="true" /><span className="hidden lg:inline">Follow-ups</span>
              </button>
            )}
            <button type="button" onClick={() => { setShowSearch((value) => !value); setSearchQuery(""); setMatchIdx(0); }}
              title="Search in conversation" aria-label="Search in conversation" aria-expanded={showSearch}
              className={"icon-btn " + (showSearch ? "bg-accent-surface text-accent-text" : "")}>
              <Search size={17} aria-hidden="true" />
            </button>
            <button type="button" onClick={() => setShowInfo((value) => !value)} title="Conversation details" aria-label="Toggle conversation info"
              aria-expanded={showInfo} className={"icon-btn " + (showInfo ? "bg-accent-surface text-accent-text" : "")}>
              <PanelRight size={18} aria-hidden="true" />
            </button>
          </div>
        </header>

        {followUpContext && <FollowUpContextBar key={followUpContext.id} note={followUpContext}
          onBack={onBackToFollowUps} onDismiss={onDismissFollowUp} onUpdate={onUpdateFollowUp} />}

        {/* In-chat search banner */}
        {showSearch && (
          <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-shell px-4">
            <Search size={14} className="shrink-0 text-accent-text" />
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
              placeholder="Search this conversation…"
              aria-label="Search messages"
              className="h-full min-w-0 flex-1 bg-transparent text-[12.5px] text-ink outline-none placeholder:text-muted/55"
            />
            {searchQuery.trim() && (
              <span role="status" className="shrink-0 text-xs text-muted">
                {searchError ? (
                  <button type="button" className="text-accent-text" onClick={() => setSearchAttempt((attempt) => attempt + 1)}>Retry search</button>
                ) : searchLoading ? "Searching…" : searchResults.length
                  ? `${Math.min(matchIdx + 1, searchResults.length)} / ${searchResults.length}${searchMore ? "+" : ""}`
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
              <ChevronUp size={15} />
            </button>
            <button
              type="button"
              onClick={() => stepMatch(1)}
              disabled={!searchResults.length}
              aria-label="Next match"
              className="icon-btn-sm disabled:opacity-30"
            >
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

        {(!connected || syncState) && (
          <div
            role="status"
            className={`flex shrink-0 items-center justify-center gap-2 border-b border-line px-4 py-2 text-xs ${connected && syncState === "syncing" ? "bg-shell text-muted" : "bg-warn/[0.08] text-warn"}`}
          >
            {!connected ? (
              <>
                <WifiOff size={12} /> Reconnecting… Messages you send will queue on this device.
              </>
            ) : syncState === "failed" ? (
              <>
                Couldn’t sync messages.{" "}
                <button type="button" className="underline underline-offset-2" onClick={onRetrySync}>
                  Retry
                </button>
              </>
            ) : (
              "Catching up on messages…"
            )}
          </div>
        )}

        {newestPin && (
          <div className="shrink-0 border-b border-line px-3 py-2 sm:px-6">
            <div className="pinned-strip thread-width mx-auto">
              <button type="button" className="pinned-strip-source" onClick={() => onJumpToMessage?.(channel.id, newestPin.id)}>
                <Pin size={17} className="shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold text-accent-text">Pinned message</span>
                  <span className="block truncate text-sm text-ink">{newestPin.content || (newestPin.poll ? "📊 " + newestPin.poll.question : "") || newestPin.attachment?.name || "Open attachment"}</span>
                </span>
                <ArrowUpRight size={15} className="shrink-0 text-muted" aria-hidden="true" />
              </button>
              {pinCount > 1 && <button type="button" onClick={() => setShowInfo(true)} className="icon-btn shrink-0"
                aria-label={"View all " + pinCount + " pinned messages"} title="View all pinned messages">{pinCount}</button>}
            </div>
          </div>
        )}

        {channel.readingPoint && (
          <div className="shrink-0 border-b border-line px-3 py-2 sm:px-6">
            <div className="reading-strip thread-width mx-auto">
              <button type="button" className="pinned-strip-source min-w-0"
                onClick={() => onJumpToMessage?.(channel.id, channel.readingPoint.messageId)}>
                <BookOpenCheck size={17} className="shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-ink">Resume reading</span>
                  <span className="block truncate text-xs text-muted">{afterReadingPoint(channel)}</span>
                </span>
                <ArrowUpRight size={15} className="shrink-0" aria-hidden="true" />
              </button>
              <button type="button" className="icon-btn-sm mr-1 shrink-0" aria-label="Clear reading spot" title="Clear reading spot"
                onClick={() => onReadingPointChange(channel.id, null)}><X size={15} aria-hidden="true" /></button>
            </div>
          </div>
        )}

        {/* Message list viewport */}
        <div className="chat-bg flex min-h-0 flex-1 flex-col">
          <MessageList
            messages={messages}
            channelName={channel.name}
            isRequest={channel.isRequest}
            onCompose={() => inputApiRef.current?.focus()}
            initialLoading={!historyLoaded && syncState !== "failed"}
            initialError={!historyLoaded && syncState === "failed"}
            channelId={channel.id}
            meId={meId}
            meUsername={meUsername}
            typingUsers={typingUsers}
            isGroup={channel.isGroup}
            matchIds={matchIds}
            activeMatchId={activeMatchId}
            highlightId={jumpId}
            followUpMessageId={followUpContext?.messageId}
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
            onToggleReaction={channel.directBlocked ? undefined : onToggleReaction}
            onRetry={onRetry}
            onDiscard={onDiscard}
            onOpenImage={onOpenImage}
            onOpenProfile={onOpenProfile}
            onQuote={channel.isRequest || channel.directBlocked ? undefined : (message) => {
              setReplyTo(message);
              inputApiRef.current?.focus();
            }}
            onJumpToMessage={onJumpToMessage}
            canModerate={!!canModerateOthers}
            canPin={canPin}
            onMarkDecision={canManageGroup ? markDecision : undefined}
            onUpdateDecision={channel.isGroup ? updateDecision : undefined}
            onOpenDecision={canManageGroup ? () => { decisionSummary.refresh(); setShowDecisions(true); } : undefined}
            groupMembers={groupMembers}
            onTogglePin={onTogglePin}
            onReport={onReport}
            onFollowUp={channel.isRequest ? undefined : (messageId) => onFollowUp(channel.id, messageId)}
            readingMessageId={channel.readingPoint?.messageId}
            onReadingPointChange={channel.isRequest ? undefined : (messageId) => onReadingPointChange(channel.id, messageId)}
            onVotePoll={onVotePoll}
            onClosePoll={onClosePoll}
          />
          <ReadFooter messages={messages} meId={meId} />
        </div>

        {/* Message request Banner or Composer */}
        {channel.directBlocked ? (
          <div className="shrink-0 border-t border-line bg-app px-4 py-4 text-center text-sm text-muted" role="status">
            Direct messages are unavailable in this conversation.
          </div>
        ) : channel.isRequest ? (
          <div className="shrink-0 border-t border-line bg-app px-3.5 py-3 sm:px-6">
            <div className="mx-auto flex w-full max-w-[760px] flex-wrap items-center gap-3 rounded-xl border border-accent/25 bg-accent/[0.05] p-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent-surface text-accent-text">
                <Inbox size={17} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px] font-semibold text-ink">Message request</p>
                <p className="text-xs leading-snug text-muted">Accept to reply to @{channel.peer?.username ?? channel.name}.</p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onAcceptRequest?.(channel.id)}
                  className="btn-primary min-h-8 shrink-0 px-3.5 py-1.5 text-[11.5px]"
                >
                  Accept
                </button>
                <button
                  type="button"
                  onClick={() => onDeclineRequest?.(channel.id)}
                  className="btn-ghost min-h-8 shrink-0 px-3 py-1.5 text-[11.5px]"
                >
                  Decline
                </button>
              </div>
            </div>
          </div>
        ) : (
          <MessageInput
            key={`${meId}:${channel.id}`}
            ref={inputApiRef}
            socket={socket}
            channelId={channel.id}
            meId={meId}
            placeholder={channel.isGroup ? "Message everyone in " + channel.name : "Private message to @" + (peer?.username ?? channel.name)}
            members={groupMembers}
            onQueue={onQueue}
            offline={!connected}
            replyTo={replyTo}
            onClearReply={() => setReplyTo(null)}
          />
        )}
      </div>

      <aside className="conversation-context slim-scroll hidden h-full w-[254px] shrink-0 overflow-y-auto border-l border-line bg-shell min-[1240px]:block" aria-label={channel.isGroup ? "Group overview" : "Direct message overview"}>
        <div className="flex h-[68px] items-center border-b border-line px-4">
          <h3 className="flex-1 font-display text-sm font-semibold text-ink">{channel.isGroup ? "Group overview" : "Contact"}</h3>
          <button type="button" className="icon-btn" onClick={() => setShowInfo(true)} aria-label={channel.isGroup ? "Group settings" : "Chat settings"}>
            <Settings2 size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="p-4">
          {channel.isGroup ? (
            <>
              <div className="flex min-w-0 items-center gap-2.5">
                <ChannelAvatar channel={channel} size={42} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-display text-sm font-semibold text-ink">{channel.name}</p>
                  <p className="text-xs text-muted">{subtitle}</p>
                </div>
              </div>
              {hasOtherLead && <button type="button" className="thread-context-action mt-3 border border-line" aria-label="Contact group lead" onClick={() => setLeadContactGroupId(channel.id)}>
                <Crown size={16} className="text-accent-text" aria-hidden="true" />
                <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-ink">Contact group lead</span><span className="block text-xs text-muted">Private conversation</span></span>
                <ChevronRight size={14} aria-hidden="true" />
              </button>}
              <section aria-label="Shared context" className="group-rail-section">
                <h4 className="group-rail-label">Shared context</h4>
                <button type="button" className="group-rail-link" onClick={() => { decisionSummary.refresh(); setShowDecisions(true); }}>
                  <Flag size={16} aria-hidden="true" /> <span>Group decisions</span><ChevronRight size={14} aria-hidden="true" />
                </button>
                {decisionSummary.items?.[0] && <button type="button" className="group-rail-decision"
                  onClick={() => onJumpToMessage?.(channel.id, decisionSummary.items[0].id)}>
                  <span className="block text-xs font-medium text-muted">Latest decision</span>
                  <span className="mt-1 line-clamp-2 text-sm text-ink">{decisionSummary.items[0].decisionOutcome || decisionTitle(decisionSummary.items[0])}</span>
                  {decisionDetails(decisionSummary.items[0]) && <span className="mt-1 block text-xs text-muted">{decisionDetails(decisionSummary.items[0])}</span>}
                </button>}
                {newestPin && <button type="button" className="group-rail-link" onClick={() => onJumpToMessage?.(channel.id, newestPin.id)}>
                  <Pin size={16} aria-hidden="true" /><span>Latest pin</span><ChevronRight size={14} aria-hidden="true" />
                </button>}
                <button type="button" className="group-rail-link" onClick={openFiles}>
                  <Images size={16} aria-hidden="true" /> <span>Shared files</span><ChevronRight size={14} aria-hidden="true" />
                </button>
              </section>
              <section aria-label="Group members" className="group-rail-section">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="group-rail-label">Members</h4>
                  {canInvite && <button type="button" className="btn-quiet min-h-8 gap-1.5 px-2 text-xs text-accent-text"
                    aria-label="Invite a group member" onClick={() => onInviteMembers(channel.id)}>
                    <UserPlus size={15} aria-hidden="true" /> Invite
                  </button>}
                </div>
                <ul className="mt-1 space-y-0.5">
                  {[...groupMembers].sort((a, b) => Number(b.role === "ADMIN") - Number(a.role === "ADMIN")).slice(0, 5).map((member) => (
                    <li key={member.id}>
                      <button type="button" onClick={() => onOpenProfile?.(member)} className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-hover">
                        <Avatar user={member} size={28} />
                        <span className="min-w-0 flex-1"><span className="block truncate text-xs font-medium text-ink">{member.id === meId ? "You" : "@" + member.username}</span>{member.role === "ADMIN" && <span className="block text-[11px] text-muted">Group lead</span>}</span>
                        {member.role === "ADMIN" && <Crown size={14} className="shrink-0 text-accent-text" aria-label="Group admin" />}
                      </button>
                    </li>
                  ))}
                </ul>
                {groupMembers.length > 5 && <button type="button" className="btn-quiet mt-1 w-full justify-start" onClick={() => setShowInfo(true)}>See all members</button>}
              </section>
            </>
          ) : (
            <button type="button" onClick={showProfile} className="conversation-context-card flex w-full items-center gap-2.5 text-left hover:bg-hover">
              <Avatar user={peer ?? { username: channel.name }} size={40} online={online} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-ink">@{peer?.username ?? channel.name}</span>
                <span className="block truncate text-xs text-muted">View profile</span>
              </span>
              <ChevronRight size={14} className="shrink-0 text-muted" aria-hidden="true" />
            </button>
          )}
          {!channel.isGroup && <div className="group-rail-section">
            <button type="button" className="group-rail-link" onClick={openFiles}><Images size={16} aria-hidden="true" /><span>Shared files</span><ChevronRight size={14} aria-hidden="true" /></button>
          </div>}
        </div>
      </aside>

      {leadContactGroupId === channel.id && channel.isGroup && <GroupLeadContact key={channel.id} group={channel} meId={meId}
        onContact={onContactLead} onClose={() => setLeadContactGroupId(null)} />}
      {showDecisions && channel.isGroup && <GroupDecisions key={channel.id} channel={channel} summary={decisionSummary}
        meId={meId} canManageGroup={canManageGroup} onUpdateDecision={updateDecision}
        onClose={() => setShowDecisions(false)} onJump={onJumpToMessage} />}

      {/* Info Panel (Right Drawer) */}
      {showInfo && (
        <div className="absolute inset-0 z-40" role="dialog" aria-modal="true" aria-label="Conversation info">
          <div className="absolute inset-0 bg-black/45 animate-fade-in" onClick={() => setShowInfo(false)} />
          <aside
            ref={infoPanelRef}
            className="slim-scroll absolute bottom-0 right-0 top-0 flex w-full max-w-[364px] flex-col overflow-y-auto border-l border-line bg-shell p-5 shadow-pop animate-slide-in-right"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-xl font-semibold leading-none tracking-tight text-ink">{channel.isGroup ? "Group settings" : "Chat settings"}</h3>
              </div>
              <button type="button" onClick={() => setShowInfo(false)} aria-label="Close info panel" className="icon-btn-sm">
                <X size={17} />
              </button>
            </div>

            {/* Room identity card */}
            <div className="mt-4 flex items-center gap-3.5 rounded-xl border border-line bg-panel p-3.5">
              {channel.isGroup ? (
                <div className="relative shrink-0">
                  <ChannelAvatar channel={channel} size={44} />
                  {canManageGroup && (
                    <>
                      <button
                        type="button"
                        title="Upload group photo"
                        aria-label="Change group photo"
                        disabled={busy === "image"}
                        onClick={() => imgInputRef.current?.click()}
                        className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-accent text-on-accent shadow-sm transition hover:bg-accent-hover disabled:opacity-50"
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
                <Avatar user={peer ?? { username: channel.name }} size={44} ringClass="ring-1 ring-line" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13.5px] font-semibold text-ink">{channel.name}</p>
                <p className="truncate text-xs text-muted">{subtitle}</p>
                {channel.isGroup && canManageGroup && channel.imageUrl && (
                  <button
                    type="button"
                    disabled={busy === "image"}
                    onClick={() => run("image", () => onSetImage(channel.id, null))}
                    className="mt-1 text-[10.5px] font-medium text-accent-text transition hover:underline disabled:opacity-50"
                  >
                    {busy === "image" ? "Removing…" : "Remove photo"}
                  </button>
                )}
              </div>
            </div>

            <button type="button" onClick={openFiles} className="thread-context-action mt-3 border border-line">
              <Images size={17} aria-hidden="true" /> Shared files <ChevronRight size={14} className="ml-auto" aria-hidden="true" />
            </button>
            {channel.isGroup && <button type="button" className="thread-context-action mt-2 border border-line"
              onClick={() => { setShowInfo(false); decisionSummary.refresh(); setShowDecisions(true); }}>
              <Flag size={17} aria-hidden="true" /> Group decisions <ChevronRight size={14} className="ml-auto" aria-hidden="true" />
            </button>}

            {/* Mute and Archive toggles */}
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                onClick={() => onToggleMute?.(channel.id, !channel.muted)}
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-[11.5px] font-medium transition ${
                  channel.muted
                    ? "border-warn/30 bg-warn/[0.08] text-warn"
                    : "border-line bg-panel text-ink hover:bg-hover"
                }`}
              >
                {channel.muted ? <VolumeX size={15} /> : <Volume2 size={15} className="text-muted" />}
                <span className="flex-1 text-left">{channel.muted ? "Muted" : "Mute"}</span>
              </button>

              <button
                onClick={() => onToggleArchive?.(channel.id, !channel.archived)}
                className="flex items-center gap-2 rounded-lg border border-line bg-panel px-2.5 py-2 text-[11.5px] font-medium text-ink transition hover:bg-hover"
              >
                {channel.archived ? <ArchiveRestore size={15} className="text-muted" /> : <Archive size={15} className="text-muted" />}
                <span className="flex-1 text-left">{channel.archived ? "Unarchive" : "Archive"}</span>
              </button>
            </div>

            {/* Pinned Messages list */}
            {(pins.length > 0 || pinsError) && (
              <div className="mt-5 border-t border-line pt-4">
                <div className="flex items-center justify-between">
                  <h4 className="eyebrow">Pinned</h4>
                  <span className="font-mono text-[9.5px] text-muted">{pins.length}</span>
                </div>
                {pinsError && <p className="mt-2 text-[11.5px] text-danger">{pinsError}</p>}
                <div className="mt-2 space-y-1.5">
                  {pins.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      title="Jump to message"
                      onClick={() => {
                        onJumpToMessage?.(p.channelId, p.id);
                        setShowInfo(false);
                      }}
                      className="flex w-full items-start gap-2.5 rounded-lg border border-line bg-panel p-2 text-left transition hover:border-accent/40 hover:bg-hover/60"
                    >
                      <Avatar user={p.sender} size={26} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-1">
                          <span className="truncate text-[11px] font-semibold text-ink">{p.sender?.username}</span>
                          <span className="shrink-0 font-mono text-[9px] text-muted">{timeAgo(p.createdAt)}</span>
                        </span>
                        <span className="mt-0.5 block truncate text-[10.5px] text-muted">
                          {p.isDeleted ? "Message deleted" : p.content || (p.poll ? "📊 " + p.poll.question : "") || p.attachment?.name || "Attachment"}
                        </span>
                      </span>
                      <Pin size={12} className="mt-1 shrink-0 text-accent-text" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Moderation Reports Section */}
            {channel.isGroup && canModerateOthers && (
              <div className="mt-5 border-t border-line pt-4">
                <h4 className="eyebrow">
                  Reports{reports.length > 0 ? ` · ${reports.length}` : ""}
                </h4>
                {reportsError && <p className="mt-2 text-[11.5px] text-danger">{reportsError}</p>}
                {reports.length === 0 && !reportsError && (
                  <p className="mt-2 text-[12px] text-muted">Nothing has been reported here.</p>
                )}
                <div className="mt-2 space-y-2">
                  {reports.map((r) => {
                    const busyReport = reportBusy?.id === r.id;
                    const preview = r.message?.isDeleted
                      ? "Deleted message"
                      : r.message?.content
                        || (r.message?.poll ? "📊 " + r.message.poll.question : "")
                        || (r.message?.attachment ? "📎 " + r.message.attachment.name : "Attachment");
                    return (
                      <div key={r.id} className="rounded-lg border border-line bg-panel p-2.5">
                        <p className="break-words line-clamp-2 text-[11.5px] font-medium text-ink">
                          {preview}
                        </p>
                        <p className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.06em] text-muted">
                          from {r.message?.sender?.username ?? "unknown"} · by {r.reporter?.username ?? "unknown"}
                        </p>
                        {r.reason && (
                          <p className="mt-1 whitespace-pre-wrap break-words text-[11px] text-muted">{r.reason}</p>
                        )}
                        <div className="mt-2 flex gap-1.5">
                          {!r.message?.isDeleted && (
                            <button
                              type="button"
                              disabled={!!reportBusy}
                              onClick={() => deleteReportedMessage(r)}
                              className="rounded-md bg-danger/10 px-2.5 py-1 text-[10.5px] font-semibold text-danger transition hover:bg-danger/15 disabled:opacity-50"
                            >
                              {busyReport && reportBusy.action === "delete" ? "Deleting…" : "Delete message"}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={!!reportBusy}
                            onClick={() => dismissReport(r.id)}
                            className="rounded-md border border-line px-2.5 py-1 text-[10.5px] font-medium text-muted transition hover:bg-hover hover:text-ink disabled:opacity-50"
                          >
                            {busyReport && reportBusy.action === "dismiss" ? "Dismissing…" : "Dismiss"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Members List */}
            <div className="mt-5 border-t border-line pt-4">
              <div className="flex items-center justify-between">
                <h4 className="eyebrow">Members · {channel.members?.length ?? 0}</h4>
                {channel.isGroup && (
                  <button
                    onClick={() => {
                      setRenameValue(channel.name ?? "");
                      setRenaming((r) => !r);
                    }}
                    className="inline-flex items-center gap-1 text-[10.5px] font-medium text-accent-text transition hover:underline"
                  >
                    <Pencil size={11} /> Rename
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
                    placeholder="Group name"
                    aria-label="Group name"
                    className="field min-w-0 flex-1 py-1.5 text-[12px]"
                  />
                  <button
                    type="submit"
                    disabled={!renameValue.trim() || busy === "rename"}
                    className="btn-primary min-h-8 shrink-0 px-3 py-1 text-[11px]"
                  >
                    {busy === "rename" ? "…" : "Save"}
                  </button>
                </form>
              )}

              <ul className="mt-2 space-y-px">
                {(channel.members ?? []).map((m) => {
                  const st = presence[m.id] ? presence[m.id].status : m.status;
                  const isAdmin = m.role === "ADMIN";
                  return (
                    <li key={m.id} className="group/member flex items-center gap-2.5 rounded-lg px-1.5 py-1.5 transition hover:bg-hover/70">
                      <Avatar user={m} size={30} />
                      <div className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-[12px] font-medium text-ink">
                          <span className="truncate">{m.username}</span>
                          {isAdmin && (
                            <span
                              title="Group admin · manages decisions and members"
                              className="inline-flex items-center gap-0.5 rounded-full bg-accent-surface px-1.5 py-px font-mono text-[8.5px] uppercase tracking-[0.06em] text-accent-text"
                            >
                              <Crown size={8} /> Admin
                            </span>
                          )}
                          {m.id === meId && <span className="text-[10px] text-muted">you</span>}
                        </span>
                        <span className={`flex items-center gap-1 font-mono text-[8.5px] uppercase tracking-[0.1em] ${st === "ONLINE" ? "text-accent-text" : "text-muted/80"}`}>
                          <span className={`h-1 w-1 rounded-full ${st === "ONLINE" ? "bg-ok" : "bg-muted/40"}`} />
                          {st === "ONLINE" ? "Active" : "Offline"}
                        </span>
                      </div>

                      {channel.isGroup && iAmAdmin && m.id !== meId && (
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            title={isAdmin ? `Dismiss ${m.username} as admin` : `Promote ${m.username} to admin`}
                            aria-label={isAdmin ? `Dismiss ${m.username} as admin` : `Make ${m.username} admin`}
                            onClick={() =>
                              run(`role:${m.id}`, () =>
                                isAdmin ? onDismissAdmin?.(channel.id, m.id) : onMakeAdmin?.(channel.id, m.id)
                              )
                            }
                            disabled={busy === `role:${m.id}`}
                            className="grid h-6 w-6 place-items-center rounded-md text-muted transition hover:bg-hover hover:text-ink"
                          >
                            <ShieldCheck size={13} />
                          </button>
                          <button
                            title={`Remove ${m.username}`}
                            aria-label={`Remove ${m.username}`}
                            onClick={() => removeMember(m.id, m.username)}
                            disabled={busy === `rm:${m.id}`}
                            className="grid h-6 w-6 place-items-center rounded-md text-muted transition hover:bg-danger/10 hover:text-danger"
                          >
                            <X size={13} />
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>

              {channel.isGroup && iAmAdmin && (
                <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-line bg-panel px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="text-[11.5px] font-medium text-ink">Only admins can add members</p>
                    <p className="mt-0.5 text-[10px] text-muted">Members can still leave the group.</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={inviteLocked}
                    aria-label="Only admins can add members"
                    disabled={busy === "invite-policy"}
                    onClick={() => run("invite-policy", () => onToggleInvitePolicy?.(channel.id, !inviteLocked))}
                    className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors disabled:opacity-50 ${
                      inviteLocked ? "bg-accent" : "bg-line"
                    }`}
                  >
                    <span
                      className={`absolute top-[3px] h-4 w-4 rounded-full bg-panel shadow-sm transition-all ${
                        inviteLocked ? "left-[19px]" : "left-[3px]"
                      }`}
                    />
                  </button>
                </div>
              )}

              {channel.isGroup && (!inviteLocked || iAmAdmin) && (
                <button type="button" onClick={() => { setShowInfo(false); onInviteMembers(channel.id); }} className="btn-ghost mt-3 w-full gap-2 py-2 text-sm">
                  <UserPlus size={15} /> Add by @username
                </button>
              )}

              {/* Leave group */}
              {channel.isGroup && (
                <button
                  onClick={() => leaveGroup()}
                  disabled={busy === "leave"}
                  className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg border border-danger/25 py-2 text-[11.5px] font-semibold text-danger transition hover:bg-danger/[0.07] disabled:opacity-40"
                >
                  <LogOut size={14} /> {busy === "leave" ? "Leaving…" : "Leave group"}
                </button>
              )}

              {panelError && (
                <p className="mt-2 rounded-lg border border-danger/30 bg-danger/[0.07] px-3 py-2 text-[11px] text-danger">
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
          className="fixed inset-0 z-50 grid animate-fade-in place-items-center bg-black/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Shared media"
        >
          <div className="absolute inset-0" onClick={() => setShowMedia(false)} />
          <div ref={mediaModalRef} className="dialog-panel relative flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div>
                <p className="eyebrow">Attachments</p>
                <h2 className="mt-1 font-display text-[21px] leading-none tracking-[-0.01em] text-ink">Shared files</h2>
              </div>
              <button type="button" onClick={() => setShowMedia(false)} aria-label="Close shared media" className="icon-btn-sm">
                <X size={17} />
              </button>
            </div>

            <div className="slim-scroll overflow-y-auto p-5">
              {mediaLoading ? (
                <div className="grid place-items-center py-12">
                  <span className="h-6 w-6 animate-spin rounded-full border border-line border-t-accent" />
                </div>
              ) : mediaError ? (
                <p className="py-8 text-center text-[12px] text-danger">{mediaError}</p>
              ) : mediaItems.length === 0 ? (
                <div className="grid place-items-center gap-2.5 py-12 text-center">
                  <Images size={30} className="text-muted/50" />
                  <p className="text-[13px] font-medium text-ink">Nothing shared yet</p>
                  <p className="max-w-[30ch] font-mono text-[9px] uppercase tracking-[0.1em] text-muted">
                    Photos and files you send will collect here
                  </p>
                </div>
              ) : (
                <div className="space-y-6">
                  {mediaItems.filter((i) => i.mimeType?.startsWith("image/")).length > 0 && (
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                      {mediaItems
                        .filter((i) => i.mimeType?.startsWith("image/"))
                        .map((i) => (
                          <button
                            key={i.messageId}
                            type="button"
                            onClick={() => onOpenImage({ url: i.url, name: i.name, size: i.size })}
                            aria-label={`View image: ${i.name}`}
                            className="chat-photo-trigger aspect-square overflow-hidden rounded-lg border border-line bg-raised"
                          >
                            <img
                              src={api.assetUrl(i.url)}
                              alt={i.name}
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          </button>
                        ))}
                    </div>
                  )}

                  {mediaItems.filter((i) => !i.mimeType?.startsWith("image/")).length > 0 && (
                    <div>
                      <h4 className="eyebrow mb-2">Files & documents</h4>
                      <div className="space-y-1">
                        {mediaItems
                          .filter((i) => !i.mimeType?.startsWith("image/"))
                          .map((i) => (
                            <div
                              key={i.messageId}
                              className="flex items-center gap-3 rounded-lg border border-line bg-panel p-2.5 transition hover:bg-hover/60"
                            >
                              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-accent-surface text-accent-text">
                                <FileText size={16} />
                              </span>
                              <button
                                onClick={() => {
                                  onJumpToMessage?.(channel.id, i.messageId);
                                  setShowMedia(false);
                                }}
                                className="min-w-0 flex-1 text-left"
                                title="Jump to message"
                              >
                                <span className="block truncate text-[12px] font-medium text-ink">{i.name}</span>
                                <span className="block font-mono text-[9px] uppercase tracking-[0.06em] text-muted">
                                  {i.message?.sender?.username} · {timeAgo(i.createdAt)}
                                </span>
                              </button>
                              <a
                                href={api.assetUrl(i.url)}
                                download={i.name}
                                aria-label={`Download ${i.name}`}
                                className="icon-btn-sm"
                              >
                                <Download size={15} />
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
