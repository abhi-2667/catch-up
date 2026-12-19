import { useEffect, useRef, useState } from "react";
import { MessageCircle, CheckCheck, ArrowDown } from "lucide-react";
import MessageBubble, { TimeAgo } from "./MessageBubble.jsx";

function dateLabel(iso) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const sameDay = (a, b) => a.toDateString() === b.toDateString();
  if (sameDay(d, today)) return "Today";
  if (sameDay(d, yesterday)) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

const GROUP_WINDOW_MS = 3 * 60 * 1000;

export default function MessageList({
  channelName,
  isRequest,
  onCompose,
  messages,
  initialLoading = false,
  initialError = false,
  channelId,
  meId,
  meUsername,
  typingUsers,
  isGroup,
  matchIds = [],
  activeMatchId = null,
  highlightId = null,
  followUpMessageId = null,
  unreadAnchor = null,
  hasMoreBefore = false,
  loadingOlder = false,
  onLoadOlder,
  hasMoreAfter = false,
  loadingNewer = false,
  onLoadNewer,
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
  groupMembers,
  onReport,
  onFollowUp,
  readingMessageId,
  onReadingPointChange,
  onVotePoll,
  onClosePoll,
}) {
  const bottomRef = useRef(null);
  const scrollRef = useRef(null);
  const [stuck, setStuck] = useState(false);
  const [farFromBottom, setFarFromBottom] = useState(false);
  const stuckRef = useRef(false);
  stuckRef.current = stuck;
  const [newCount, setNewCount] = useState(0);
  const prevAppendIdRef = useRef(null);
  const jumpAtRef = useRef(0);

  useEffect(() => {
    if (highlightId) jumpAtRef.current = Date.now();
  }, [highlightId]);

  useEffect(() => {
    const last = messages[messages.length - 1];
    const prevId = prevAppendIdRef.current;
    prevAppendIdRef.current = last?.id ?? null;
    if (!prevId || !last || last.id === prevId) return;
    const idx = messages.findIndex((m) => m.id === prevId);
    if (idx === -1) return;
    if (loadingNewer) return;
    if (Date.now() - jumpAtRef.current < 600) return;
    const added = messages.slice(idx + 1).filter((m) => m.senderId !== meId).length;
    if (added > 0 && stuckRef.current) setNewCount((c) => c + added);
  }, [messages, loadingNewer, meId]);

  const matchSet = new Set(matchIds);
  const prevFirstIdRef = useRef(null);
  const prevHeightRef = useRef(0);
  function onScroll() {
    const el = scrollRef.current;
    const distance = el ? el.scrollHeight - el.scrollTop - el.clientHeight : 0;
    const atBottom = distance < 120;
    setStuck(!atBottom);
    if (atBottom) setNewCount(0);
    setFarFromBottom(distance > 480);
    if (el && el.scrollTop < 60 && hasMoreBefore && !loadingOlder) onLoadOlder?.();
  }

  function jumpToBottom(smooth = true) {
    bottomRef.current?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "end" });
  }

  function scrollToStart(smooth = false) {
    const a = unreadAnchor?.messageId;
    const el = a ? document.getElementById(`msg-${a}`) : null;
    if (el) el.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "center" });
    else jumpToBottom(smooth);
  }

  useEffect(() => {
    prevFirstIdRef.current = null;
    prevHeightRef.current = 0;
    prevAppendIdRef.current = null;
    setNewCount(0);
    scrollToStart(false);
  }, [channelId]);

  useEffect(() => {
    const el = scrollRef.current;
    const firstId = messages[0]?.id ?? null;
    const prepended = !!el && !!prevFirstIdRef.current && !!firstId && firstId !== prevFirstIdRef.current;
    if (prepended) {
      const delta = el.scrollHeight - prevHeightRef.current;
      if (delta > 0) el.scrollTop += delta;
    }
    prevFirstIdRef.current = firstId;
    prevHeightRef.current = el?.scrollHeight ?? 0;
  }, [messages]);

  const lastIdRef = useRef(null);
  useEffect(() => {
    const last = messages[messages.length - 1];
    const isNew = last && last.id !== lastIdRef.current;
    lastIdRef.current = last?.id ?? null;
    if (!isNew) return;
    if (!stuckRef.current || last?.senderId === meId) {
      jumpToBottom(last?.senderId === meId ? false : true);
    }
  }, [messages, meId]);

  useEffect(() => {
    scrollToStart(false);
  }, [messages.length === 0]);

  useEffect(() => {
    if (typingUsers.length && !stuckRef.current) jumpToBottom(true);
  }, [typingUsers.join(",")]);

  useEffect(() => {
    if (!activeMatchId) return;
    document
      .getElementById(`msg-${activeMatchId}`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [activeMatchId]);

  useEffect(() => {
    if (!highlightId) return;
    document
      .getElementById(`msg-${highlightId}`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [highlightId]);

  if (!messages.length && initialLoading) {
    return (
      <div className="flex min-h-0 flex-1 items-end px-5 pb-6" role="status" aria-label="Loading messages">
        <div className="mx-auto grid w-full max-w-[820px] gap-4" aria-hidden="true">
          <span className="skeleton h-12 w-2/5 rounded-xl" />
          <span className="skeleton h-12 w-1/3 justify-self-end rounded-xl" />
          <span className="skeleton h-12 w-1/2 rounded-xl" />
        </div>
      </div>
    );
  }

  if (!messages.length && initialError) return <div className="flex-1" />;

  if (!messages.length) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto px-5 py-6">
        <div className="w-full max-w-[340px] rounded-xl border border-line bg-shell p-5 sm:p-6">
          <span className="grid size-10 place-items-center rounded-lg bg-accent-surface text-accent-text">
            <MessageCircle size={19} aria-hidden="true" />
          </span>
          <h3 className="mt-3 font-display text-lg font-semibold tracking-tight text-ink">
            {isRequest ? "No messages yet" : isGroup ? "Start " + channelName : "Say hello to @" + channelName}
          </h3>
          {!isRequest && (
            <>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">
                {isGroup ? "Send the group a message to get started." : "This is the start of your direct conversation."}
              </p>
              <button type="button" onClick={onCompose} className="btn-ghost mt-4">Write a message</button>
            </>
          )}
        </div>
      </div>
    );
  }

  let lastDate = null;
  let lastSender = null;
  let lastTime = 0;

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        data-chat-scroll
        className="slim-scroll h-full overflow-y-auto px-3.5 py-4 sm:px-7"
      >
        <div className="thread-width mx-auto flex min-h-full w-full flex-col">
          {hasMoreBefore && (
            <div className="flex justify-center pb-3 pt-1">
              {loadingOlder ? (
                <span className="flex items-center gap-2 font-mono text-[9.5px] uppercase tracking-[0.14em] text-muted">
                  <span className="h-3 w-3 animate-spin rounded-full border border-line border-t-accent" />
                  Loading earlier
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onLoadOlder?.()}
                  className="rounded-full border border-line bg-panel px-3 py-1 text-[11px] font-medium text-muted transition hover:border-ink/20 hover:text-ink"
                >
                  Load earlier messages
                </button>
              )}
            </div>
          )}

          {messages.map((m) => {
            const day = new Date(m.createdAt).toDateString();
            const showDivider = day !== lastDate;
            const gap = new Date(m.createdAt).getTime() - lastTime;
            const grouped = !showDivider && m.senderId === lastSender && gap < GROUP_WINDOW_MS && !m.isDeleted;
            lastDate = day;
            lastSender = m.senderId;
            lastTime = new Date(m.createdAt).getTime();
            const isMatch = matchSet.has(m.id);
            const isActiveMatch = activeMatchId === m.id;
            const isFollowUpSource = followUpMessageId === m.id && !m.isDeleted;

            return (
              <div
                key={m.id}
                id={`msg-${m.id}`}
                className={`${grouped ? "mt-0.5" : "mt-3"} first:mt-0 scroll-mt-16 rounded-xl transition-shadow ${
                  isFollowUpSource || highlightId === m.id
                    ? "ring-1 ring-accent/65 bg-accent-surface/50 px-2 py-2"
                    : isActiveMatch
                    ? "ring-2 ring-accent/60 ring-offset-2 ring-offset-app"
                    : isMatch
                      ? "ring-1 ring-accent/30"
                      : ""
                }`}
              >
                {showDivider && (
                  <div className="my-4 flex items-center gap-3">
                    <span className="h-px flex-1 bg-line/80" />
                    <span className="shrink-0 px-1.5 text-xs font-medium text-muted">
                      {dateLabel(m.createdAt)}
                    </span>
                    <span className="h-px flex-1 bg-line/80" />
                  </div>
                )}

                {m.id === unreadAnchor?.messageId && (
                  <div className="my-3.5 flex items-center gap-3">
                    <span className="h-px flex-1 bg-accent/35" />
                    <span className="shrink-0 text-xs font-medium text-accent-text">
                      {unreadAnchor.count ? `${unreadAnchor.count} new ${unreadAnchor.count === 1 ? "message" : "messages"}` : "New messages"}
                    </span>
                    <span className="h-px flex-1 bg-accent/35" />
                  </div>
                )}

                <MessageBubble
                  msg={m}
                  mine={m.senderId === meId}
                  meId={meId}
                  meUsername={meUsername}
                  grouped={grouped}
                  showSender={isGroup}
                  onEdit={onEdit}
                  onDelete={onDelete}
                  onToggleReaction={onToggleReaction}
                  onRetry={onRetry}
                  onDiscard={onDiscard}
                  onOpenImage={onOpenImage}
                  onOpenProfile={onOpenProfile}
                  onQuote={onQuote}
                  onJumpToMessage={onJumpToMessage}
                  canModerate={canModerate}
                  canPin={canPin}
                  onTogglePin={onTogglePin}
                  onMarkDecision={onMarkDecision}
                  onUpdateDecision={onUpdateDecision}
                  onOpenDecision={onOpenDecision}
                  groupMembers={groupMembers}
                  onReport={onReport}
                  onFollowUp={onFollowUp}
                  isReadingPoint={m.id === readingMessageId}
                  onReadingPointChange={onReadingPointChange}
                  onVotePoll={onVotePoll}
                  onClosePoll={onClosePoll}
                />
                {isFollowUpSource && <p className="mt-1 px-2 text-xs font-medium text-warn">Follow-up saved · only you can see this</p>}
              </div>
            );
          })}

          {/* Typing indicator bubble */}
          {typingUsers.length > 0 && (
            <div className="mt-2.5 flex justify-start animate-fade-in">
              <div className="flex items-center gap-2.5 rounded-xl rounded-bl-[4px] border border-line bg-panel px-3 py-2">
                <span className="flex gap-1">
                  {[0, 1, 2].map((i) => (
                    <span
                      key={i}
                      className="h-1 w-1 animate-bounce rounded-full bg-muted/70"
                      style={{ animationDelay: `${i * 140}ms` }}
                    />
                  ))}
                </span>
                <span className="text-[11px] text-muted">
                  {typingUsers.length <= 2 ? typingUsers.join(" and ") : `${typingUsers.length} people`} typing
                </span>
              </div>
            </div>
          )}

          {hasMoreAfter && (
            <div className="flex justify-center pb-1 pt-2.5">
              {loadingNewer ? (
                <span className="flex items-center gap-2 font-mono text-[9.5px] uppercase tracking-[0.14em] text-muted">
                  <span className="h-3 w-3 animate-spin rounded-full border border-line border-t-accent" />
                  Loading newer
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onLoadNewer?.()}
                  className="rounded-full border border-line bg-panel px-3 py-1 text-[11px] font-medium text-muted transition hover:border-ink/20 hover:text-ink"
                >
                  Load newer messages
                </button>
              )}
            </div>
          )}
          <div ref={bottomRef} className="h-2" />
        </div>
      </div>

      {/* Floating scroll to bottom / new messages pill */}
      {stuck && (newCount > 0 || farFromBottom) && (
        <button
          type="button"
          onClick={() => {
            setNewCount(0);
            jumpToBottom(true);
          }}
          aria-label={
            newCount > 0 ? `Scroll to ${newCount} new message${newCount === 1 ? "" : "s"}` : "Scroll to latest messages"
          }
          className={`absolute bottom-3 left-1/2 flex -translate-x-1/2 animate-pop-in items-center gap-2 rounded-full px-3.5 py-2 text-[11px] font-semibold shadow-pop transition active:scale-95 ${
            newCount > 0
              ? "bg-accent text-on-accent"
              : "border border-line bg-panel text-ink hover:bg-hover"
          }`}
        >
          {newCount > 0 ? (
            <>
              <span>{newCount} new message{newCount === 1 ? "" : "s"}</span>
              <ArrowDown size={13} />
            </>
          ) : (
            <>
              <span>Latest</span>
              <ArrowDown size={13} />
            </>
          )}
        </button>
      )}
    </div>
  );
}

export function ReadFooter({ messages, meId }) {
  const mine = messages.filter((m) => m.senderId === meId && !m.pending && !m.failed);
  if (!mine.length) return null;
  const allRead = mine.every((m) => m.isRead);
  if (!allRead) return null;
  const last = mine[mine.length - 1];
  return (
    <p className="thread-width mx-auto flex w-full items-center justify-end gap-1.5 px-4 pb-1.5 pt-1 text-xs text-muted sm:px-7">
      <CheckCheck size={12} className="text-accent-text" /> Seen <TimeAgo iso={last.readAt ?? last.createdAt} />
    </p>
  );
}
