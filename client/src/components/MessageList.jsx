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
}) {
  const bottomRef = useRef(null);
  const scrollRef = useRef(null);
  const [stuck, setStuck] = useState(false); // user scrolled up
  const stuckRef = useRef(false);
  stuckRef.current = stuck;
  const matchSet = new Set(matchIds);
  const prevFirstIdRef = useRef(null); // detect prepends (older-history pages)
  const prevHeightRef = useRef(0);
  // "↑ N unread" banner — on until the user jumps (or they leave the chat)
  const [bannerOn, setBannerOn] = useState(false);
  useEffect(() => {
    setBannerOn(!!unreadAnchor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unreadAnchor?.messageId]);

  function nearBottom() {
    const el = scrollRef.current;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  }

  function onScroll() {
    setStuck(!nearBottom());
    // reached the top of the loaded history → pull the next page
    if (scrollRef.current && scrollRef.current.scrollTop < 60 && hasMoreBefore && !loadingOlder) onLoadOlder?.();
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
        <span className="grid h-14 w-14 place-items-center rounded-2xl bg-white text-zinc-300 shadow-bubble ring-1 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-600 dark:ring-zinc-800">
          <Hash size={26} />
        </span>
        <p className="text-[15px] font-semibold text-zinc-800 dark:text-zinc-100">No messages yet</p>
        <p className="max-w-xs text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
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
      <div ref={scrollRef} onScroll={onScroll} className="slim-scroll h-full space-y-1 overflow-y-auto px-3 py-4 sm:px-5">
        {hasMoreBefore && (
          <div className="flex justify-center pb-2 pt-1">
            {loadingOlder ? (
              <span className="flex items-center gap-2 rounded-full bg-white px-3 py-1 text-[11px] font-medium text-zinc-500 shadow-bubble ring-1 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-400 dark:ring-zinc-700">
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-zinc-300 border-t-indigo-600" />
                Loading earlier messages…
              </span>
            ) : (
              <button
                onClick={() => onLoadOlder?.()}
                className="rounded-full bg-white px-3 py-1 text-[11px] font-medium text-zinc-500 shadow-bubble ring-1 ring-zinc-200 transition hover:text-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:ring-zinc-700 dark:hover:text-zinc-200"
              >
                Load earlier messages
              </button>
            )}
          </div>
        )}
        {bannerOn && unreadAnchor && (
          <button
            onClick={jumpToUnread}
            className="mb-1.5 flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-50 py-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-600 shadow-sm transition hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300 dark:hover:bg-indigo-500/25"
          >
            <ArrowUp size={13} /> {unreadAnchor.count} unread message{unreadAnchor.count === 1 ? "" : "s"}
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
              className={`${grouped ? "mt-0.5" : "mt-3 first:mt-0"} scroll-mt-16 rounded-2xl transition ${
                isActiveMatch
                  ? "ring-2 ring-indigo-500 ring-offset-2 ring-offset-transparent"
                  : isMatch
                    ? "ring-1 ring-amber-400/70"
                    : ""
              }`}
            >
              {m.id === unreadAnchor?.messageId && (
                <div className="mb-2.5 flex items-center gap-2.5">
                  <span className="h-px flex-1 bg-indigo-300/80 dark:bg-indigo-500/40" />
                  <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-indigo-500 dark:text-indigo-300">
                    New messages
                  </span>
                  <span className="h-px flex-1 bg-indigo-300/80 dark:bg-indigo-500/40" />
                </div>
              )}
              {showDivider && (
                <div className="mb-3 flex items-center justify-center pt-1">
                  <span className="rounded-full bg-white px-3 py-1 text-[11px] font-medium text-zinc-500 shadow-bubble ring-1 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-400 dark:ring-zinc-700">
                    {dateLabel(m.createdAt)}
                  </span>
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
              />
            </div>
          );
        })}
        {typingUsers.length > 0 && (
          <div className="flex justify-start pt-1 animate-fade-in">
            <div className="flex items-center gap-2 rounded-2xl rounded-bl-md border border-zinc-200 bg-white px-3.5 py-2.5 shadow-bubble dark:border-zinc-700 dark:bg-zinc-900">
              <span className="flex gap-1">
                {[0, 1, 2].map((i) => (
                  <span
                    key={i}
                    className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-400"
                    style={{ animationDelay: `${i * 130}ms` }}
                  />
                ))}
              </span>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                {typingUsers.length <= 2 ? typingUsers.join(" and ") : `${typingUsers.length} people`} typing…
              </span>
            </div>
          </div>
        )}
        <div ref={bottomRef} className="h-1" />
      </div>

      {stuck && (
        <button
          onClick={() => jumpToBottom(true)}
          aria-label="Scroll to latest messages"
          className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-zinc-900 py-2 pl-4 pr-3 text-[13px] font-medium text-white shadow-pop transition hover:bg-zinc-700 animate-pop-in dark:bg-white dark:text-zinc-900"
        >
          Latest <ArrowDown size={16} />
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
    <p className="flex items-center justify-end gap-1 px-5 pb-1.5 text-xs text-zinc-500 dark:text-zinc-400">
      <CheckCheck size={15} className="text-sky-500" /> Seen <TimeAgo iso={last.readAt ?? last.createdAt} />
    </p>
  );
}
