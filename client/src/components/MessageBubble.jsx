import DecisionResolution from "./DecisionResolution.jsx";
import { NotebookPen } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import { remarkMentions } from "../lib/mentions.js";
import Avatar from "./Avatar.jsx";
import PollCard from "./PollCard.jsx";
import ReactionSummary, { QuickReactionPicker, reactionName } from "./MessageReactions.jsx";
import {
  Check,
  CheckCheck,
  Pencil,
  Pin,
  Trash2,
  Loader2,
  RotateCcw,
  FileText,
  Info,
  X,
  MoreHorizontal,
  SmilePlus,
  Copy,
  Reply,
  BookOpenCheck,
  Flag,
} from "lucide-react";
import { formatBytes } from "./MessageInput.jsx";
import { formatDueDate, localDay } from "./FollowUpSchedule.jsx";
import { api } from "../api.js";
import { toast } from "../lib/toast.js";
import { useFocusTrap } from "../lib/focusTrap.js";

export function formatTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch {
    return "";
  }
}


export function listStamp(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const now = new Date();
  const startOfDay = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86400000);
  if (days <= 0) return formatTime(iso);
  if (days === 1) return "Yesterday";
  if (days < 7) return d.toLocaleDateString([], { weekday: "short" });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { month: "short", day: "numeric" });
  return d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}

export function timeAgo(iso) {
  if (!iso) return "";
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
}

let timeListeners = new Set();
let timeTimer = null;
function subscribeTime(cb) {
  timeListeners.add(cb);
  if (!timeTimer) {
    timeTimer = setInterval(() => {
      for (const fn of timeListeners) fn();
    }, 30_000);
  }
  return () => {
    timeListeners.delete(cb);
    if (timeListeners.size === 0 && timeTimer) {
      clearInterval(timeTimer);
      timeTimer = null;
    }
  };
}
function timeSnapshot() {
  return Math.floor(Date.now() / 30_000);
}
export function TimeAgo({ iso }) {
  useSyncExternalStore(subscribeTime, timeSnapshot, timeSnapshot);
  return <>{timeAgo(iso)}</>;
}

export function lastSeenText(lastSeen, status) {
  if (status === "ONLINE") return "Active now";
  if (!lastSeen) return "Activity unavailable";
  return `Active ${timeAgo(lastSeen)}`;
}


function groupReactions(reactions = [], meId) {
  const map = new Map();
  for (const r of reactions) {
    const g = map.get(r.emoji) ?? { emoji: r.emoji, count: 0, mine: false, users: [] };
    g.count += 1;
    const userId = r.userId ?? r.user?.id;
    const mine = userId === meId;
    g.users.push({ id: userId, label: mine ? "You" : r.user?.username ? "@" + r.user.username : "Unknown user" });
    if (mine) g.mine = true;
    map.set(r.emoji, g);
  }
  return [...map.values()];
}

async function copyText(text) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied to clipboard", "success");
  } catch {
    toast("Couldn't copy", "error");
  }
}

const imgMeta = new Map();
const IMG_MAX_W = 380;
const IMG_MAX_H = 320;

export default function MessageBubble({
  msg,
  mine,
  meId,
  meUsername,
  grouped,
  showSender,
  onEdit,
  onDelete,
  onToggleReaction,
  onRetry,
  onDiscard,
  onOpenImage,
  onOpenProfile,
  onQuote,
  onJumpToMessage,
  canModerate = false,
  canPin = false,
  onTogglePin,
  onMarkDecision,
  onUpdateDecision,
  onOpenDecision,
  groupMembers = [],
  onReport,
  onFollowUp,
  isReadingPoint,
  onReadingPointChange,
  onVotePoll,
  onClosePoll,
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(msg.content);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [info, setInfo] = useState(null);
  const [infoLoading, setInfoLoading] = useState(false);
  const [showReactions, setShowReactions] = useState(false);
  const [reactionTrigger, setReactionTrigger] = useState(null);
  const closeReactionPicker = useCallback(() => setReactionTrigger(null), []);
  const [reactionBusy, setReactionBusy] = useState(false);
  const reactionRequest = useRef(false);
  const canMarkDecision = !!onMarkDecision;
  const decisionAction = msg.decisionAt ? "Remove decision mark" : "Mark as decision";

  const actionsRef = useRef(null);
  const actionsTrigger = useRef(null);
  useFocusTrap(actionsRef, actionsOpen);
  useEffect(() => {
    if (!actionsOpen) return;
    const trigger = actionsTrigger.current;
    actionsRef.current?.querySelector("button")?.focus();
    return () => trigger?.focus({ preventScroll: true });
  }, [actionsOpen]);

  const [imgRatio, setImgRatio] = useState(() => {
    const first = msg.attachment;
    return first?.mimeType?.startsWith("image/") ? imgMeta.get(first.url) ?? null : null;
  });

  function openInfo() {
    setActionsOpen(false);
    setInfoOpen(true);
    setInfoLoading(true);
    api
      .messageInfo(msg.id)
      .then(({ info }) => setInfo(info))
      .catch(() => setInfo(null))
      .finally(() => setInfoLoading(false));
  }

  if (msg.isDeleted) {
    return (
      <div className={`flex ${showSender ? "pl-10 sm:pl-12" : mine ? "justify-end" : "justify-start"}`}>
        <div className="flex items-center gap-2 rounded-lg border border-dashed border-line px-3 py-1.5 font-mono text-[9.5px] uppercase tracking-[0.1em] text-muted/80">
          <Trash2 size={11} className="shrink-0 opacity-60" aria-hidden />
          Message deleted
        </div>
      </div>
    );
  }

  const groups = groupReactions(msg.reactions, meId);
  async function selectReaction(emoji) {
    if (!onToggleReaction || reactionRequest.current) return;
    reactionRequest.current = true;
    setReactionBusy(true);
    try {
      await onToggleReaction(msg.id, emoji, !groups.some((group) => group.emoji === emoji && group.mine));
      closeReactionPicker();
    } catch (error) {
      toast(error.message || "Couldn’t update the reaction.", "error");
    } finally {
      reactionRequest.current = false;
      setReactionBusy(false);
    }
  }

  function save() {
    const text = draft.trim();
    if ((!text && !msg.attachment) || text === msg.content) {
      setEditing(false);
      setDraft(msg.content);
      return;
    }
    onEdit?.(msg.id, text);
    setEditing(false);
  }

  const att = msg.attachment ?? null;
  const attIsImg = !!att?.mimeType?.startsWith("image/");
  const senderName = mine ? (msg.sender?.username || meUsername) : msg.sender?.username ?? "Unknown";

  let imgBox;
  if (attIsImg && imgRatio) {
    const ar = imgRatio.w / imgRatio.h;
    const capW = Math.round(Math.min(IMG_MAX_W, IMG_MAX_H * ar, imgRatio.w));
    imgBox = { aspectRatio: `${imgRatio.w} / ${imgRatio.h}`, width: `${capW}px`, maxWidth: "100%" };
  }
  function onImgLoad(e) {
    const w = e.currentTarget.naturalWidth;
    const h = e.currentTarget.naturalHeight;
    if (!att || !w || !h || imgRatio) return;
    imgMeta.set(att.url, { w, h });
    setImgRatio({ w, h });
  }

  const canAct = !editing && !msg.pending && !msg.failed;
  const imageOnly = attIsImg && !msg.poll && !(msg.content ?? "").trim();
  const isDecision = !!msg.decisionAt && !msg.isDeleted;
  const decisionOwner = groupMembers.find((member) => member.id === msg.decisionOwnerId);
  const hasDecisionTask = !!(msg.decisionOwnerId || msg.decisionDueOn || msg.decisionCompletedAt);
  const canResolveDecision = hasDecisionTask && (msg.decisionOwnerId ? msg.decisionOwnerId === meId : canMarkDecision);
  const bare = imageOnly && !editing && !msg.pinnedAt && !msg.replyTo && !isDecision && !(showSender && !grouped);

  const metaTone = mine ? "text-on-accent/80" : "text-muted";

  return (
    <div
      className={`relative flex ${showSender ? "items-start gap-2.5 sm:gap-3" : mine ? "justify-end" : "justify-start"} animate-bubble-in`}
      role="group"
      aria-label={"Message from " + senderName}
    >
      {showSender && (
        <div className="mt-1.5 grid w-[30px] shrink-0 place-items-center sm:w-9">
          {!grouped && (
            <button type="button" onClick={() => onOpenProfile?.({ ...msg.sender, id: msg.senderId, username: senderName })}
              aria-label={"View " + senderName + " profile"} className="rounded-full">
              <Avatar user={{ ...msg.sender, username: senderName }} size={30} />
            </button>
          )}
        </div>
      )}
      <div
        className={`relative min-w-0 ${showSender ? "max-w-[calc(100%_-_40px)] sm:max-w-[calc(100%_-_48px)]" : "max-w-[86%] sm:max-w-[76%]"} ${bare ? "p-1" : "px-3.5 py-2"} text-sm leading-relaxed ${
          isDecision ? "decision-message mt-5 rounded-2xl border" : showSender
            ? mine ? "group-message--mine rounded-lg border" : "rounded-lg border border-line bg-panel text-ink"
            : mine ? "message-bubble--mine rounded-xl rounded-br-md border" : "rounded-xl rounded-bl-md border border-line bg-panel text-ink"
        } ${msg.pending ? "opacity-70" : ""} ${msg.failed ? "ring-2 ring-danger/60" : ""}`}
      >
        {showSender && (!grouped || isDecision) && (
          <span className={`block text-xs font-semibold ${isDecision ? "absolute -top-5 left-0 text-accent-text" : mine ? "mb-0.5 text-on-accent" : "mb-0.5 text-accent-text"}`}>
            {mine ? "You" : senderName}
          </span>
        )}

        {isDecision && (
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-ok">
            <Flag size={14} aria-hidden="true" />
            {msg.decisionCompletedAt ? "Decision completed" : hasDecisionTask ? "Decision needed" : "Group decision"}
          </div>
        )}

        {msg.replyTo && (
          <button
            type="button"
            onClick={() => onJumpToMessage?.(msg.channelId, msg.replyTo.id)}
            title="Jump to quoted message"
            className={`mb-1.5 flex w-full items-start gap-2 rounded-md border-l-2 px-2 py-1 text-left text-[11px] transition ${
              mine
                ? "border-on-accent/40 bg-black/15 hover:bg-black/25"
                : "border-accent/50 bg-raised/60 hover:bg-raised"
            }`}
          >
            <span className="min-w-0 flex-1">
              <span className={`block font-semibold ${mine ? "text-on-accent" : "text-accent-text"}`}>
                {msg.replyTo.sender?.username ?? "Unknown"}
              </span>
              <span className={`block truncate ${mine ? "text-on-accent/80" : "text-muted"}`}>
                {msg.replyTo.isDeleted ? "Message deleted" : msg.replyTo.content || (msg.replyTo.poll ? "📊 " + msg.replyTo.poll.question : "") || (msg.replyTo.attachment ? "📎 " + msg.replyTo.attachment.name : "Attachment")}
              </span>
            </span>
          </button>
        )}

        {/* Attachment & Media */}
        {att && (
          <div className={bare ? "" : "mb-1.5"}>
            {attIsImg ? (
              <button type="button" onClick={() => onOpenImage?.(att)}
                aria-label={`View image: ${att.name}`}
                className={`chat-photo-trigger relative grid min-h-11 min-w-11 max-w-full cursor-pointer place-items-center overflow-hidden rounded-lg border ${
                  mine ? "border-black/20" : "border-line"
                }`}
                style={imgBox ?? undefined}
              >
                <img
                  src={api.assetUrl(att.url)}
                  alt={att.name}
                  loading="lazy"
                  decoding="async"
                  onLoad={onImgLoad}
                  className={`block ${
                    imgRatio ? "absolute inset-0 h-full w-full object-contain" : "max-h-[min(48vh,340px)] w-auto max-w-full"
                  }`}
                />
              </button>
            ) : (
              <a
                href={api.assetUrl(att.url)}
                download={att.name}
                target="_blank"
                rel="noreferrer"
                className={`flex items-center gap-2.5 rounded-lg p-2.5 text-left transition ${
                  mine ? "bg-black/15 hover:bg-black/25" : "border border-line bg-raised/50 hover:bg-raised"
                }`}
              >
                <span
                  className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${
                    mine ? "bg-on-accent/15 text-on-accent" : "bg-panel text-accent-text"
                  }`}
                >
                  <FileText size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-[12px] font-semibold ${mine ? "text-on-accent" : "text-ink"}`}>
                    {att.name}
                  </span>
                  <span className={`font-mono text-[9.5px] ${mine ? "text-on-accent/70" : "text-muted"}`}>
                    {formatBytes(att.size)}
                  </span>
                </span>
              </a>
            )}
          </div>
        )}

        {/* Message Content / Editing Mode */}
        {editing ? (
          <div className="min-w-[240px]">
            <textarea
              value={draft}
              autoFocus
              rows={2}
              maxLength={2000}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  save();
                }
                if (e.key === "Escape") {
                  setEditing(false);
                  setDraft(msg.content);
                }
              }}
              className={`w-full resize-none rounded-lg border p-2.5 text-[13px] outline-none ${
                mine
                  ? "border-on-accent/30 bg-black/20 text-on-accent placeholder:text-on-accent/50 focus:border-on-accent/60"
                  : "border-line bg-app text-ink placeholder:text-muted/60 focus:border-accent"
              }`}
            />
            <div className="mt-1.5 flex justify-end gap-1.5">
              <button
                onClick={() => {
                  setEditing(false);
                  setDraft(msg.content);
                }}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                  mine ? "text-on-accent/80 hover:bg-white/10" : "text-muted hover:bg-hover hover:text-ink"
                }`}
              >
                Cancel
              </button>
              <button
                onClick={save}
                disabled={!draft.trim() && !msg.attachment}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-40 ${
                  mine ? "bg-on-accent/20 text-on-accent hover:bg-on-accent/30" : "bg-accent text-on-accent hover:bg-accent-hover"
                }`}
              >
                Save
              </button>
            </div>
          </div>
        ) : msg.content ? (
          <div className={`md-bubble whitespace-pre-wrap break-words ${mine ? "md-bubble--mine" : ""}`}>
            <ReactMarkdown
              remarkPlugins={[remarkMentions]}
              urlTransform={(url) => (url.startsWith("mention:") ? url : defaultUrlTransform(url))}
              components={{
                a({ href, children }) {
                  const url = href ?? "";
                  if (url.startsWith("mention:")) {
                    const name = url.slice("mention:".length);
                    const isMe = name.toLowerCase() === (meUsername ?? "").toLowerCase();
                    return (
                      <span
                        title={isMe ? `You were mentioned by @${name}` : `@${name}`}
                        className={`mx-0.5 rounded-[4px] px-1 py-px text-[0.95em] font-semibold ${
                          isMe
                            ? mine
                              ? "bg-on-accent/20 text-on-accent"
                              : "bg-accent/15 text-accent-text ring-1 ring-accent/25"
                            : mine
                              ? "bg-white/10 text-on-accent"
                              : "bg-raised text-ink/90"
                        }`}
                      >
                        {children}
                      </span>
                    );
                  }
                  return (
                    <a href={url} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:opacity-90">
                      {children}
                    </a>
                  );
                },
              }}
            >
              {msg.content}
            </ReactMarkdown>
          </div>
        ) : null}

        {/* Poll Card */}
        {msg.poll && !editing && (
          <PollCard
            msg={msg}
            mine={mine}
            meId={meId}
            onVote={onVotePoll}
            onClosePoll={onClosePoll}
            canClose={mine || canModerate}
          />
        )}

        {groups.length > 0 && !editing && (
          <div className="reaction-bar" aria-label="Message reactions">
            {groups.map(({ emoji, count, mine: selected }) => (
              <button key={emoji} type="button" className="reaction-chip" disabled={reactionBusy || !onToggleReaction}
                onClick={() => selectReaction(emoji)} aria-pressed={selected} aria-label={reactionName(emoji) + " reaction, " + count}>
                <span aria-hidden="true">{emoji}</span><span>{count}</span>
              </button>
            ))}
            <button type="button" className="reaction-people" onClick={() => setShowReactions(true)}>
              Who reacted
            </button>
          </div>
        )}
        {showReactions && <ReactionSummary groups={groups} onClose={() => setShowReactions(false)} />}

        {isReadingPoint && (
          <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-muted">
            <BookOpenCheck size={13} aria-hidden="true" /> Your reading spot
          </p>
        )}

        {isDecision && (
          <div className="mt-2">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
              {msg.decisionOwnerId && <span className="decision-assignment-tag">{msg.decisionOwnerId === meId ? "Assigned to you" : decisionOwner ? "@" + decisionOwner.username : "Assigned member"}</span>}
              {msg.decisionDueOn && <span className={`rounded-full px-2.5 py-1 ${msg.decisionDueOn.slice(0, 10) < localDay() && !msg.decisionCompletedAt ? "bg-warn/10 text-warn" : "bg-ok/10 text-ok"}`}>Due {formatDueDate(msg.decisionDueOn.slice(0, 10))}</span>}
              {!msg.decisionOwnerId && !msg.decisionDueOn && <span className="text-xs font-medium text-muted">Shared with the group</span>}
            </div>
            <DecisionResolution key={[msg.id, msg.decisionOwnerId ?? "", msg.decisionCompletedAt ?? "", msg.decisionOutcome ?? ""].join(":")}
              completed={!!msg.decisionCompletedAt} canResolve={canResolveDecision && !!onUpdateDecision}
              outcome={msg.decisionOutcome} onSave={(change) => onUpdateDecision(msg.id, change)} />
            {canMarkDecision && onOpenDecision && (
              <button type="button" className="btn-quiet mt-1 min-h-8 px-2 text-xs text-accent-text" onClick={onOpenDecision}>
                {hasDecisionTask ? "Manage decision" : "Assign owner and deadline"}
              </button>
            )}
          </div>
        )}
        {msg.pinnedAt && (
          <div
            className={`mt-1.5 inline-flex items-center gap-1 rounded-[4px] px-1.5 py-px font-mono text-[8.5px] uppercase tracking-[0.1em] ${
              mine ? "bg-black/15 text-on-accent/90" : "border border-accent/25 text-accent-text"
            }`}
            title="Pinned message"
          >
            <Pin size={9} /> Pinned
          </div>
        )}

        {msg.queuedFileName && <p className="mt-1 flex items-center gap-1 text-xs"><FileText size={13} />{msg.queuedFileName}</p>}
        {/* Timestamp and Delivery Receipts */}
        <div
          className={`mt-0.5 flex items-center gap-1.5 text-[11px] tabular-nums ${bare ? "px-2" : ""} ${metaTone}`}
        >
          <span className="tabular-nums">{formatTime(msg.createdAt)}</span>
          {msg.isEdited && <span className="italic">edited</span>}
          {msg.pending && (
            <span className="inline-flex items-center gap-1 italic">
              <Loader2 size={10} aria-hidden="true" /> Queued
            </span>
          )}
          {mine &&
            !msg.pending &&
            !msg.failed &&
            (msg.isRead ? (
              <CheckCheck size={13} className="text-on-accent" aria-label="Read" />
            ) : (
              <Check size={12} className={mine ? "text-on-accent/60" : "text-muted"} aria-label="Sent" />
            ))}
          {canAct && (
            <div role="group" aria-label="Quick message actions" className={`message-quick-actions ml-auto flex shrink-0 items-center ${mine ? "message-quick-actions--mine" : ""}`}>
              {onQuote && (
                <button type="button" aria-label="Reply" title="Reply" onClick={() => onQuote(msg)}>
                  <Reply size={15} aria-hidden="true" />
                </button>
              )}
              {onToggleReaction && (
                <button type="button" aria-label="Add reaction" title="Add reaction" aria-haspopup="dialog"
                  aria-expanded={!!reactionTrigger} onClick={(event) => setReactionTrigger(event.currentTarget)}>
                  <SmilePlus size={15} aria-hidden="true" />
                </button>
              )}
              <button type="button" ref={actionsTrigger} aria-haspopup="dialog" aria-label="Message options" title="More actions"
                aria-expanded={actionsOpen} className="message-options" onClick={() => setActionsOpen(true)}>
                <MoreHorizontal size={16} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
        {canAct && reactionTrigger && (
          <QuickReactionPicker trigger={reactionTrigger} groups={groups} busy={reactionBusy}
            onSelect={selectReaction} onClose={closeReactionPicker} />
        )}

        {/* Failed send banner */}
        {msg.failed && (
          <div className="mt-1.5 flex items-center justify-end gap-2 border-t border-on-accent/20 pt-1.5 text-[10px]">
            <span className="font-semibold text-on-accent/90" title={msg.outboxError || undefined}>Not delivered</span>
            <button
              onClick={() => onRetry?.(msg)}
              className="inline-flex items-center gap-1 rounded bg-danger px-2 py-0.5 font-semibold text-app transition hover:brightness-110"
            >
              <RotateCcw size={10} /> Retry
            </button>
            <button
              onClick={() => onDiscard?.(msg.clientId)}
              className="text-on-accent/70 hover:text-on-accent"
            >
              Discard
            </button>
          </div>
        )}

        {actionsOpen && createPortal(
          <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/55 sm:items-center sm:p-4"
            onClick={(event) => { if (event.target === event.currentTarget) setActionsOpen(false); }}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.stopPropagation();
              setActionsOpen(false);
            }}>
            <section ref={actionsRef} role="dialog" aria-modal="true" aria-label="Message actions"
              className="slim-scroll max-h-[85dvh] w-full max-w-sm overflow-auto rounded-t-2xl border border-line bg-panel px-3 pt-3 pb-[max(.75rem,env(safe-area-inset-bottom))] shadow-pop sm:rounded-xl">
              <header className="mb-2 flex items-center justify-between border-b border-line px-2 pb-2">
                <h3 className="text-sm font-semibold text-ink">Message actions</h3>
                <button type="button" onClick={() => setActionsOpen(false)} className="icon-btn" aria-label="Close message actions">
                  <X size={17} aria-hidden="true" />
                </button>
              </header>
              <div className="message-action-list">
                {onFollowUp && (
                  <button type="button" className="menu-item" onClick={() => {
                    setActionsOpen(false);
                    onFollowUp(msg.id);
                  }}>
                    <NotebookPen size={15} /> Save as follow-up
                  </button>
                )}
                {onReadingPointChange && (
                  <button type="button" className="menu-item reading-action" aria-pressed={!!isReadingPoint} onClick={() => {
                    setActionsOpen(false);
                    onReadingPointChange(msg.id);
                  }}>
                    <BookOpenCheck size={15} /> Save reading spot
                  </button>
                )}
                {msg.content && (
                  <button
                    onClick={() => {
                      copyText(msg.content);
                      setActionsOpen(false);
                    }}
                    className="menu-item"
                  >
                    <Copy size={15} /> Copy
                  </button>
                )}
                {canMarkDecision && (
                  <button type="button" className="menu-item" onClick={() => {
                    setActionsOpen(false);
                    onMarkDecision(msg.id, !msg.decisionAt);
                  }}><Flag size={15} aria-hidden="true" /> {decisionAction}</button>
                )}
                {canPin && (
                  <button
                    type="button"
                    aria-label={msg.pinnedAt ? "Unpin message" : "Pin message"}
                    onClick={() => {
                      onTogglePin?.(msg.id, !msg.pinnedAt);
                      setActionsOpen(false);
                    }}
                    className="menu-item"
                  >
                    <Pin size={15} /> {msg.pinnedAt ? "Unpin" : "Pin"}
                  </button>
                )}
                {mine && (
                  <>
                    {!msg.poll && (
                      <button
                        onClick={() => {
                          setDraft(msg.content);
                          setEditing(true);
                          setActionsOpen(false);
                        }}
                        className="menu-item"
                      >
                        <Pencil size={15} /> Edit
                      </button>
                    )}
                    <button
                      onClick={() => {
                        openInfo();
                      }}
                      className="menu-item"
                    >
                      <Info size={15} /> Info
                    </button>
                  </>
                )}
                {!mine && onReport && (
                  <button type="button" className="menu-item text-danger hover:bg-danger/10" onClick={() => {
                    setActionsOpen(false);
                    onReport(msg.id);
                  }}><Flag size={15} aria-hidden="true" /> Report message</button>
                )}
                {(mine || canModerate) && (
                  <button
                    onClick={() => {
                      onDelete?.(msg.id);
                      setActionsOpen(false);
                    }}
                    className="menu-item text-danger hover:bg-danger/10"
                  >
                    <Trash2 size={15} /> Delete
                  </button>
                )}
              </div>
            </section>
          </div>,
          document.body
        )}
      </div>

      {/* Message Info Modal */}
      {infoOpen && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 animate-fade-in"
          onClick={() => setInfoOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Message info"
        >
          <div
            className="dialog-panel w-full max-w-sm p-5 animate-pop-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <p className="eyebrow">Delivery</p>
                <h3 className="mt-1 text-[14px] font-semibold text-ink">Message details</h3>
              </div>
              <button type="button" onClick={() => setInfoOpen(false)} className="icon-btn-sm" aria-label="Close">
                <X size={17} />
              </button>
            </div>
            {infoLoading ? (
              <div className="space-y-2.5 py-6">
                <div className="skeleton h-3 w-3/4 rounded" />
                <div className="skeleton h-3 w-1/2 rounded" />
                <div className="skeleton h-3 w-2/3 rounded" />
              </div>
            ) : !info ? (
              <p className="py-6 text-center text-[12px] text-muted">Couldn't load message receipts.</p>
            ) : (
              <div className="mt-4 space-y-4">
                <div>
                  <p className="eyebrow">Read by ({info.readBy.length})</p>
                  {info.readBy.length === 0 ? (
                    <p className="mt-1.5 text-[12px] text-muted">Unread by members.</p>
                  ) : (
                    <ul className="mt-2 space-y-1.5">
                      {info.readBy.map((r) => (
                        <li key={r.userId} className="flex items-baseline justify-between gap-2 text-[12px]">
                          <span className="font-medium text-ink">{r.username}</span>
                          <span className="font-mono text-[9.5px] tabular-nums text-muted">
                            {formatTime(r.readAt)} · <TimeAgo iso={r.readAt} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="border-t border-line pt-3">
                  <p className="eyebrow">Delivered to ({info.deliveredTo.length})</p>
                  {info.deliveredTo.length === 0 ? (
                    <p className="mt-1.5 text-[12px] text-muted">Everyone has seen this.</p>
                  ) : (
                    <ul className="mt-2 space-y-1">
                      {info.deliveredTo.map((u) => (
                        <li key={u.userId} className="text-[12px] text-ink">
                          {u.username}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
