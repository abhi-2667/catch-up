import { useEffect, useRef, useState } from "react";
import { Hash, CheckCheck, ArrowDown, ArrowUp, Sparkles } from "lucide-react";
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
  messages,
  channelId,
  meId,
  meUsername,
  typingUsers,
  isGroup,
  matchIds = [],
  activeMatchId = null,
  highlightId = null,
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
  onReport,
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
  const [bannerOn, setBannerOn] = useState(false);
  useEffect(() => {
    setBannerOn(!!unreadAnchor);
  }, [unreadAnchor?.messageId]);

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

  function jumpToUnread() {
    const a = unreadAnchor?.messageId;
    if (a) document.getElementById(`msg-${a}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    setBannerOn(false);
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

  if (!messages.length) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <span className="grid h-12 w-12 place-items-center rounded-2xl border border-blue-500/25 bg-blue-600/10 text-blue-400 shadow-md">
          <Hash size={22} strokeWidth={2.2} />
        </span>
        <p className="text-[14px] font-bold text-ink">No messages here yet</p>
        <p className="max-w-[260px] text-[11.5px] leading-relaxed text-muted">
          Be the first to say hello. Real-time markdown, code snippets, polls, and media sharing are ready.
        </p>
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
        className="slim-scroll h-full overflow-y-auto px-3.5 py-4 sm:px-6"
      >
        <div className="mx-auto w-full max-w-[820px]">
          {hasMoreBefore && (
            <div className="flex justify-center pb-2.5 pt-1">
              {loadingOlder ? (
                <span className="flex items-center gap-2 rounded-full border border-blue-500/30 bg-panel/90 px-3.5 py-1 text-[10.5px] font-semibold text-blue-300">
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-line border-t-blue-500" />
                  Loading earlier history…
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onLoadOlder?.()}
                  className="rounded-full border border-line/80 bg-panel/80 px-3.5 py-1 text-[11px] font-medium text-muted transition hover:border-blue-500/40 hover:bg-hover hover:text-white"
                >
                  Load earlier messages
                </button>
              )}
            </div>
          )}

          {bannerOn && unreadAnchor && (
            <button
              type="button"
              onClick={jumpToUnread}
              className="mb-2 flex w-full items-center justify-center gap-2 rounded-xl border border-blue-500/30 bg-blue-600/15 py-1.5 text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-blue-300 shadow-sm transition hover:bg-blue-600/25"
            >
              <ArrowUp size={13} /> {unreadAnchor.count} Unread Message{unreadAnchor.count === 1 ? "" : "s"}
            </button>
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

            return (
              <div
                key={m.id}
                id={`msg-${m.id}`}
                className={`${grouped ? "mt-1" : "mt-3"} first:mt-0 scroll-mt-16 rounded-2xl transition-all ${
                  isActiveMatch
                    ? "ring-2 ring-blue-500 ring-offset-2 ring-offset-app shadow-[0_0_15px_rgba(59,130,246,0.5)]"
                    : isMatch
                      ? "ring-1 ring-blue-500/50"
                      : ""
                }`}
              >
                {m.id === unreadAnchor?.messageId && (
                  <div className="my-3 flex items-center gap-3">
                    <span className="h-px flex-1 bg-gradient-to-r from-transparent via-blue-500/40 to-transparent" />
                    <span className="rounded-full border border-blue-500/30 bg-blue-950/70 px-3 py-0.5 text-[9.5px] font-extrabold uppercase tracking-[0.14em] text-blue-300 shadow-sm">
                      New Messages
                    </span>
                    <span className="h-px flex-1 bg-gradient-to-r from-transparent via-blue-500/40 to-transparent" />
                  </div>
                )}

                {showDivider && (
                  <div className="my-3 flex items-center gap-3">
                    <span className="h-px flex-1 bg-line/60" />
                    <span className="rounded-full border border-line/80 bg-panel/90 px-3 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-blue-300/80 shadow-xs backdrop-blur-md">
                      {dateLabel(m.createdAt)}
                    </span>
                    <span className="h-px flex-1 bg-line/60" />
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
                  onReport={onReport}
                  onVotePoll={onVotePoll}
                  onClosePoll={onClosePoll}
                />
              </div>
            );
          })}

          {/* Typing indicator bubble */}
          {typingUsers.length > 0 && (
            <div className="mt-3 flex justify-start animate-fade-in">
              <div className="flex items-center gap-2 rounded-2xl rounded-bl-sm border border-line/80 bg-panel/90 px-3.5 py-2 shadow-sm backdrop-blur-md">
                <span className="flex gap-1">
                  {[0, 1, 2].map((i) => (
                    <span
                      key={i}
                      className="h-1.5 w-1.5 animate-bounce rounded-full bg-blue-400"
                      style={{ animationDelay: `${i * 140}ms` }}
                    />
                  ))}
                </span>
                <span className="text-[11px] font-medium text-blue-300">
                  {typingUsers.length <= 2 ? typingUsers.join(" and ") : `${typingUsers.length} people`} typing…
                </span>
              </div>
            </div>
          )}

          {hasMoreAfter && (
            <div className="flex justify-center pb-1 pt-2">
              {loadingNewer ? (
                <span className="flex items-center gap-2 rounded-full border border-blue-500/30 bg-panel/90 px-3 py-1 text-[10px] font-semibold text-blue-300">
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-line border-t-blue-500" />
                  Loading newer messages…
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onLoadNewer?.()}
                  className="rounded-full border border-line/70 bg-panel/70 px-3 py-1 text-[10.5px] font-medium text-muted transition hover:bg-hover hover:text-white"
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
          className={`absolute bottom-3 left-1/2 flex -translate-x-1/2 animate-pop-in items-center gap-2 rounded-full py-2 pl-4 pr-3.5 text-[11.5px] font-bold shadow-2xl transition hover:scale-105 active:scale-95 ${
            newCount > 0
              ? "bg-gradient-to-r from-blue-600 to-blue-700 text-white shadow-blue-600/40"
              : "border border-line/80 bg-panel/95 text-ink shadow-black/80 hover:bg-hover"
          }`}
        >
          {newCount > 0 ? (
            <>
              <span>{newCount} new message{newCount === 1 ? "" : "s"}</span>
              <ArrowDown size={14} />
            </>
          ) : (
            <>
              <span>Latest</span>
              <ArrowDown size={14} />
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
    <p className="flex items-center justify-end gap-1 px-6 pb-2 text-[10.5px] font-medium text-muted">
      <CheckCheck size={14} className="text-sky-400" /> Seen <TimeAgo iso={last.readAt ?? last.createdAt} />
    </p>
  );
}
