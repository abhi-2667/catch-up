import { useEffect, useRef, useState } from "react";
import { Hash, CheckCheck, ArrowDown, ArrowUp } from "lucide-react";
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
  const [stuck, setStuck] = useState(false); // user scrolled up
  const [farFromBottom, setFarFromBottom] = useState(false);
  const stuckRef = useRef(false);
  stuckRef.current = stuck;
  // "N new messages" pill — arrivals while scrolled up don't auto-scroll,
  // so they're counted here and shown on the bottom button
  const [newCount, setNewCount] = useState(0);
  const prevAppendIdRef = useRef(null); // last message id, for append detection
  const jumpAtRef = useRef(0); // ignore merges that follow a jump/search scroll
  useEffect(() => {
    if (highlightId) jumpAtRef.current = Date.now();
  }, [highlightId]);
  useEffect(() => {
    const last = messages[messages.length - 1];
    const prevId = prevAppendIdRef.current;
    prevAppendIdRef.current = last?.id ?? null;
    if (!prevId || !last || last.id === prevId) return; // nothing appended
    const idx = messages.findIndex((m) => m.id === prevId);
    if (idx === -1) return; // list replaced (jump / first load), not an append
    if (loadingNewer) return; // the user asked for these (forward paging)
    if (Date.now() - jumpAtRef.current < 600) return; // window merged around a jump
    // own sends pull the view down (and pending/failed rows are ours) — only
    // other people's arrivals deserve the pill
    const added = messages.slice(idx + 1).filter((m) => m.senderId !== meId).length;
    if (added > 0 && stuckRef.current) setNewCount((c) => c + added);
  }, [messages, loadingNewer, meId]);
  const matchSet = new Set(matchIds);
  const prevFirstIdRef = useRef(null); // detect prepends (older-history pages)
  const prevHeightRef = useRef(0);
  // "↑ N unread" banner — on until the user jumps (or they leave the chat)
  const [bannerOn, setBannerOn] = useState(false);
  useEffect(() => {
    setBannerOn(!!unreadAnchor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unreadAnchor?.messageId]);

  function onScroll() {
    const el = scrollRef.current;
    const distance = el ? el.scrollHeight - el.scrollTop - el.clientHeight : 0;
    const atBottom = distance < 120;
    setStuck(!atBottom);
    if (atBottom) setNewCount(0); // seen them — the pill retires
    // the "latest" pill is for getting back from far away or to unseen mail —
    // near-bottom reading keeps the last messages unobstructed
    setFarFromBottom(distance > 480);
    // reached the top of the loaded history → pull the next page
    if (el && el.scrollTop < 60 && hasMoreBefore && !loadingOlder) onLoadOlder?.();
  }

  function jumpToBottom(smooth = true) {
    bottomRef.current?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "end" });
  }

  // land where reading should start: first unread message if we have one,
  // otherwise the bottom (standard chat behavior)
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

  // channel switch: forget paging bookkeeping and land on the start
  // (must be declared before the prepend-compensation effect below)
  useEffect(() => {
    prevFirstIdRef.current = null;
    prevHeightRef.current = 0;
    prevAppendIdRef.current = null;
    setNewCount(0);
    scrollToStart(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId]);

  // keep the viewport visually fixed when older messages are prepended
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

  // smart autoscroll: follow live messages only if already near bottom;
  // always follow our own sends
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
    // fires when the first page lands (and on a cache hit it mirrors the
    // channel-switch effect above) — prefer the first-unread anchor
    scrollToStart(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length === 0]);

  useEffect(() => {
    if (typingUsers.length && !stuckRef.current) jumpToBottom(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typingUsers.join(",")]);

  // jump to the active in-chat search match
  useEffect(() => {
    if (!activeMatchId) return;
    document
      .getElementById(`msg-${activeMatchId}`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [activeMatchId]);

  // scroll to a jump target from a search result (sidebar or in-chat)
  useEffect(() => {
    if (!highlightId) return;
    document
      .getElementById(`msg-${highlightId}`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [highlightId]);

  if (!messages.length) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <span className="grid h-10 w-10 place-items-center rounded-[12px] bg-panel text-accent-text/70 ring-1 ring-line/70">
          <Hash size={18} />
        </span>
        <p className="mt-1 text-[12.5px] font-semibold text-ink">No messages yet</p>
        <p className="max-w-[260px] text-[11px] leading-relaxed text-muted">
          Say hello — it appears instantly for everyone here. Markdown and emoji work too.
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
        className="slim-scroll h-full overflow-y-auto px-3 py-3 sm:px-5"
      >
        {/* NO space-y here — every child manages its own spacing so grouped
            messages sit tighter than new threads and day dividers */}
        <div className="mx-auto w-full max-w-[800px]">
          {hasMoreBefore && (
            <div className="flex justify-center pb-2 pt-1">
              {loadingOlder ? (
                <span className="flex items-center gap-2 rounded-full bg-panel/80 px-3 py-1 text-[10px] font-medium text-muted ring-1 ring-line/80">
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-line border-t-accent" />
                  Loading earlier messages…
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onLoadOlder?.()}
                  className="rounded-full border border-line/70 bg-panel/70 px-3 py-1 text-[10px] font-medium text-muted transition hover:bg-hover hover:text-ink"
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
              className="mb-1.5 flex w-full items-center justify-center gap-1.5 rounded-[11px] border border-accent/20 bg-accent-surface py-1.5 text-[10px] font-bold uppercase tracking-[0.1em] text-accent-text transition hover:border-accent/40"
            >
              <ArrowUp size={12} /> {unreadAnchor.count} unread message{unreadAnchor.count === 1 ? "" : "s"}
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
                className={`${grouped ? "mt-0.5" : "mt-2"} first:mt-0 scroll-mt-12 rounded-2xl transition ${
                  isActiveMatch
                    ? "ring-2 ring-accent ring-offset-2 ring-offset-app"
                    : isMatch
                      ? "ring-1 ring-accent/40"
                      : ""
                }`}
              >
                {m.id === unreadAnchor?.messageId && (
                  <div className="mb-2 flex items-center gap-2.5">
                    <span className="h-px flex-1 bg-accent/25" />
                    <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-accent-text">New messages</span>
                    <span className="h-px flex-1 bg-accent/25" />
                  </div>
                )}
                {showDivider && (
                  <div className="mb-2 mt-0.5 flex items-center gap-3">
                    <span className="h-px flex-1 bg-line/40" />
                    <span className="rounded-full border border-line/50 bg-panel/40 px-2.5 py-0.5 text-[9px] font-medium uppercase tracking-[0.12em] text-muted/90">
                      {dateLabel(m.createdAt)}
                    </span>
                    <span className="h-px flex-1 bg-line/40" />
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
          {typingUsers.length > 0 && (
            <div className="mt-2 flex justify-start animate-fade-in">
              <div className="flex items-center gap-2 rounded-2xl rounded-bl-md border border-line/60 bg-panel px-3 py-2 shadow-bubble dark:shadow-none">
                <span className="flex gap-1">
                  {[0, 1, 2].map((i) => (
                    <span
                      key={i}
                      className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted/70"
                      style={{ animationDelay: `${i * 130}ms` }}
                    />
                  ))}
                </span>
                <span className="text-[10.5px] text-muted">
                  {typingUsers.length <= 2 ? typingUsers.join(" and ") : `${typingUsers.length} people`} typing…
                </span>
              </div>
            </div>
          )}
          {hasMoreAfter && (
            <div className="flex justify-center pb-1 pt-1">
              {loadingNewer ? (
                <span className="flex items-center gap-2 rounded-full bg-panel/80 px-3 py-1 text-[10px] font-medium text-muted ring-1 ring-line/80">
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-line border-t-accent" />
                  Loading newer messages…
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onLoadNewer?.()}
                  className="rounded-full border border-line/70 bg-panel/70 px-3 py-1 text-[10px] font-medium text-muted transition hover:bg-hover hover:text-ink"
                >
                  Load newer messages
                </button>
              )}
            </div>
          )}
          <div ref={bottomRef} className="h-1" />
        </div>
      </div>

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
          className={`absolute bottom-3 left-1/2 flex -translate-x-1/2 animate-pop-in items-center gap-1.5 rounded-full py-2 pl-3.5 pr-3 text-[11px] font-medium shadow-float transition ${
            newCount > 0
              ? "bg-accent text-white hover:bg-accent-hover"
              : "bg-panel text-ink ring-1 ring-line hover:bg-hover"
          }`}
        >
          {newCount > 0 ? (
            <>
              {newCount} new message{newCount === 1 ? "" : "s"} <ArrowDown size={13} />
            </>
          ) : (
            <>
              Latest <ArrowDown size={13} />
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
    <p className="flex items-center justify-end gap-1 px-5 pb-1.5 text-[10px] text-muted">
      <CheckCheck size={13} className="text-accent-text/80" /> Seen <TimeAgo iso={last.readAt ?? last.createdAt} />
    </p>
  );
}
