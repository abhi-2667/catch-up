import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import { remarkMentions } from "../lib/mentions.js";
import PollCard from "./PollCard.jsx";
// emoji-picker-react is ~200kB and only appears once someone opens a picker,
// so it's split out of the initial bundle and fetched on first open
const EmojiPicker = lazy(() => import("emoji-picker-react"));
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
  Copy,
  SmilePlus,
  Reply,
  Flag,
} from "lucide-react";
import { formatBytes } from "./MessageInput.jsx";
import { api } from "../api.js";
import { toast } from "../lib/toast.js";

export function formatTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch {
    return "";
  }
}

// Lazy-loaded reaction picker (see the EmojiPicker import above). Sharing one
// wrapper keeps the Suspense fallback and dark-mode theme detection in a
// single place for both reaction surfaces.
function LazyEmojiPicker(props) {
  const theme = document.documentElement.classList.contains("dark") ? "dark" : "light";
  return (
    <Suspense
      fallback={
        <div className="grid place-items-center" style={{ width: props.width, height: props.height }}>
          <span className="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-accent" />
        </div>
      }
    >
      <EmojiPicker theme={theme} {...props} />
    </Suspense>
  );
}

// Sidebar list stamp — time alone for today's messages, then "Yesterday",
// the weekday, and finally a date. Keeps an old message from looking fresh.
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

// Relative time: "just now", "5m", "2h", "3d"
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

// Self-updating relative timestamp. One shared 30s clock for every bubble —
// previously each TimeAgo mounted its own interval (dozens per conversation).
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
  if (!lastSeen) return "Offline";
  return `Active ${timeAgo(lastSeen)}`;
}

const QUICK = ["❤️", "👍", "😂", "😮", "😢", "🙏"];

// Distinct readable color per sender name in groups
const NAME_COLORS = [
  "text-teal-600 dark:text-teal-400",
  "text-emerald-600 dark:text-emerald-400",
  "text-amber-600 dark:text-amber-400",
  "text-pink-600 dark:text-pink-400",
  "text-sky-600 dark:text-sky-400",
  "text-purple-600 dark:text-purple-400",
  "text-orange-600 dark:text-orange-400",
];
function nameColor(name) {
  let h = 0;
  const s = (name || "?").toLowerCase();
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return NAME_COLORS[h % NAME_COLORS.length];
}

function groupReactions(reactions = [], meId) {
  const map = new Map();
  for (const r of reactions) {
    const g = map.get(r.emoji) ?? { emoji: r.emoji, count: 0, mine: false, users: [] };
    g.count += 1;
    g.users.push(r.user?.username ?? "someone");
    if (r.userId === meId || r.user?.id === meId) g.mine = true;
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

// Image bookkeeping: the list re-renders message objects constantly (acks,
// reactions, read receipts) and the bubble would otherwise re-measure every
// image and reflow. Natural sizes are captured once per URL so the media box
// stays stable for the whole session.
const imgMeta = new Map();
// Upper bounds for inline media — a phone shot must never dominate the
// conversation. ~360px wide on desktop, never taller than ~300px, and
// portrait shots shrink by width so the whole image stays visible (no crop).
const IMG_MAX_W = 360;
const IMG_MAX_H = 300;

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
  onReport,
  onVotePoll,
  onClosePoll,
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(msg.content);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [info, setInfo] = useState(null);
  const [infoLoading, setInfoLoading] = useState(false);
  const [reactInfoOpen, setReactInfoOpen] = useState(false); // who-reacted popup
  const reactInfoRef = useRef(null);
  // hover/focus toolbar placement — flipped under the bubble when the message
  // sits against the top of the viewport (the scroll area would clip it)
  const [toolBelow, setToolBelow] = useState(false);

  // `el` is the bubble row; the scroller is located by attribute so the list
  // doesn't have to prop-drill its ref through every row.
  function placeToolbar(el) {
    const scroller = el?.closest?.("[data-chat-scroll]");
    if (!el || !scroller) return;
    const gapTop = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    setToolBelow(gapTop < 56);
  }

  // remembered natural size for inline images: gives the bubble a stable,
  // ratio-exact box across the constant re-renders of a live conversation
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

  // reaction details popup: close on outside-click / Esc, and fold away
  // when the last reaction is removed (possibly from the popup itself)
  useEffect(() => {
    if (!reactInfoOpen) return;
    if (!msg.reactions?.length) {
      setReactInfoOpen(false);
      return;
    }
    function onDown(e) {
      if (reactInfoRef.current && !reactInfoRef.current.contains(e.target)) setReactInfoOpen(false);
    }
    function onKey(e) {
      if (e.key === "Escape") setReactInfoOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [reactInfoOpen, msg.reactions]);

  if (msg.isDeleted) {
    return (
      <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
        <div className="flex max-w-[78%] items-center gap-1.5 rounded-2xl border border-dashed border-line/70 bg-panel/40 px-3 py-1.5 text-[11.5px] italic text-muted">
          <Trash2 size={12} className="shrink-0 opacity-60" aria-hidden />
          This message was deleted.
        </div>
      </div>
    );
  }

  const groups = groupReactions(msg.reactions, meId);
  // the single corner chip shows MY reaction if I made one (instant feedback
  // when you react), otherwise the most popular one
  const topGroup = groups.find((g) => g.mine) ?? [...groups].sort((a, b) => b.count - a.count)[0];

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
  const senderName = msg.sender?.username ?? "Unknown";

  // inline aspect box once the real dimensions are known — sized by width,
  // never wider than the available column, and capped so tall shots stay
  // small enough to read the conversation around
  let imgBox;
  if (attIsImg && imgRatio) {
    const ar = imgRatio.w / imgRatio.h;
    // width = the smallest of (desktop cap, height cap for this ratio, the
    // image's natural width) so nothing is upscaled or cropped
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

  // hovering/keyboard focus governs the anchored action toolbar; touch opens
  // the same actions from the pill button below
  const canAct = !editing && !msg.pending && !msg.failed;
  // image-only messages render the media flush with the bubble edge
  // (iMessage style); any caption, name, reply, poll or pin keeps padding
  const imageOnly = attIsImg && !msg.poll && !(msg.content ?? "").trim();
  const bare = imageOnly && !editing && !msg.pinnedAt && !msg.replyTo && !(showSender && !grouped);

  return (
    <div
      className={`group flex ${mine ? "justify-end" : "justify-start"} animate-bubble-in`}
      onMouseEnter={(e) => placeToolbar(e.currentTarget)}
      onFocusCapture={(e) => placeToolbar(e.currentTarget)}
    >
      <div
        className={`relative min-w-0 max-w-[86%] rounded-[14px] ${bare ? "p-1" : "px-3 py-1.5"} text-[13px] leading-[1.5] sm:max-w-[70%] ${
          mine
            ? "rounded-br-[5px] bg-accent text-white shadow-[0_2px_10px_-3px_rgb(var(--accent)/0.42)]"
            : "rounded-bl-[5px] bg-panel text-ink ring-1 ring-line/70"
        } ${msg.pending ? "opacity-70" : ""} ${msg.failed ? "ring-red-400/60" : ""}`}
      >
        {!mine && showSender && !grouped && (
          <button
            type="button"
            onClick={() => onOpenProfile?.(msg.sender)}
            title={`View ${senderName}'s profile`}
            className={`mb-0.5 text-left text-xs font-semibold hover:underline ${nameColor(senderName)}`}
          >
            {senderName}
          </button>
        )}

        {msg.replyTo && (
          <button
            type="button"
            onClick={() => onJumpToMessage?.(msg.channelId, msg.replyTo.id)}
            title="Jump to the quoted message"
            className={`mb-1.5 flex w-full items-start gap-2 rounded-lg border-l-2 px-2.5 py-1.5 text-left text-[11px] transition ${
              mine
                ? "border-white/60 bg-white/[0.12] hover:bg-white/20"
                : "border-accent/60 bg-raised/60 hover:bg-raised"
            }`}
          >
            <span className="min-w-0 flex-1">
              <span className={`block font-semibold ${mine ? "text-white/90" : nameColor(msg.replyTo.sender?.username)}`}>
                {msg.replyTo.sender?.username ?? "Unknown"}
              </span>
              <span className={`block truncate ${mine ? "text-white/65" : "text-muted"}`}>
                {msg.replyTo.isDeleted ? "Message deleted" : msg.replyTo.content || "Attachment"}
              </span>
            </span>
          </button>
        )}

        {att && (
          <div className={bare ? "" : "mb-1.5"}>
            {attIsImg ? (
              <div
                className="relative overflow-hidden rounded-xl bg-raised/30"
                style={imgBox ?? undefined}
              >
                <button
                  type="button"
                  onClick={() => onOpenImage?.(att)}
                  title={`${att.name} — click to enlarge`}
                  className="block cursor-zoom-in"
                >
                  <img
                    src={api.assetUrl(att.url)}
                    alt={att.name}
                    loading="lazy"
                    decoding="async"
                    onLoad={onImgLoad}
                    className={`block transition hover:brightness-[0.97] ${
                      imgRatio ? "h-full w-full object-cover" : "max-h-[min(45vh,320px)] w-auto max-w-full"
                    }`}
                  />
                </button>
              </div>
            ) : (
              <a
                href={api.assetUrl(att.url)}
                download={att.name}
                target="_blank"
                rel="noreferrer"
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-left transition ${
                  mine ? "bg-white/[0.12] hover:bg-white/20" : "bg-raised/70 hover:bg-raised"
                }`}
              >
                <span
                  className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ${
                    mine ? "bg-white/20 text-white" : "bg-panel text-accent-text/80 ring-1 ring-line"
                  }`}
                >
                  <FileText size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-[12px] font-medium ${mine ? "text-white" : "text-ink"}`}>
                    {att.name}
                  </span>
                  <span className={`text-[10px] ${mine ? "text-white/60" : "text-muted"}`}>{formatBytes(att.size)}</span>
                </span>
              </a>
            )}
          </div>
        )}

        {editing ? (
          <div className="min-w-[220px]">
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
              className={`w-full resize-none rounded-lg border px-2.5 py-2 text-[12.5px] outline-none ${
                mine
                  ? "border-white/30 bg-white/[0.12] text-white placeholder:text-white/50 focus:border-white/50"
                  : "border-line bg-raised text-ink placeholder:text-muted/70 focus:border-accent/50"
              }`}
            />
            <div className="mt-1.5 flex justify-end gap-1.5">
              <button
                onClick={() => {
                  setEditing(false);
                  setDraft(msg.content);
                }}
                className={`rounded-md px-2.5 py-1 text-[10.5px] font-medium transition ${
                  mine ? "text-white/70 hover:bg-white/10 hover:text-white" : "text-muted hover:bg-hover hover:text-ink"
                }`}
              >
                Cancel
              </button>
              <button
                onClick={save}
                disabled={!draft.trim() && !msg.attachment}
                className={`rounded-md px-2.5 py-1 text-[10.5px] font-semibold text-white transition disabled:opacity-40 ${
                  mine ? "bg-white/20 hover:bg-white/30" : "bg-accent hover:bg-accent-hover"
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
              // defaultUrlTransform strips unknown protocols (mention: would
              // be dropped); keep its sanitization for everything else
              urlTransform={(url) => (url.startsWith("mention:") ? url : defaultUrlTransform(url))}
              components={{
                // @mention chips (mine highlighted) + normal external links
                a({ href, children }) {
                  const url = href ?? "";
                  if (url.startsWith("mention:")) {
                    const name = url.slice("mention:".length);
                    const isMe = name.toLowerCase() === (meUsername ?? "").toLowerCase();
                    return (
                      <span
                        title={isMe ? `You were mentioned by @${name}` : `@${name}`}
                        className={`mx-0.5 rounded px-1 py-0.5 text-[0.95em] font-semibold ${
                          isMe
                            ? mine
                              ? "bg-white/20 text-white"
                              : "bg-accent/15 text-accent-text"
                            : mine
                              ? "bg-white/[0.12] text-white/90"
                              : "bg-raised text-ink/80"
                        }`}
                      >
                        {children}
                      </span>
                    );
                  }
                  return (
                    <a href={url} target="_blank" rel="noreferrer noopener">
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

        {msg.poll && !editing && (
          <PollCard
            msg={msg}
            mine={mine}
            meId={meId}
            onVote={onVotePoll}
            onClosePoll={onClosePoll}
            // creator (me) or anyone who can moderate this room
            canClose={mine || canModerate}
          />
        )}

        {groups.length > 0 && !editing && (
          <div ref={reactInfoRef} className="contents" onClick={(e) => e.stopPropagation()}>
            {/* single reaction chip straddling the bubble's bottom edge —
                shows MY emoji if I reacted, else the most popular one */}
            <button
              type="button"
              onClick={() => setReactInfoOpen((v) => !v)}
              title={`Reactions — ${groups.map((g) => `${g.emoji} ${g.count}`).join(", ")}`}
              aria-label="Show who reacted"
              aria-expanded={reactInfoOpen}
              className={`absolute -bottom-2.5 z-20 flex items-center gap-1 rounded-full border border-line bg-panel px-1.5 py-0.5 shadow-sm transition hover:border-accent/40 hover:shadow-lift active:scale-95 ${
                mine ? "right-2" : "left-2"
              }`}
            >
              <span className="text-[12px] leading-none">{topGroup.emoji}</span>
              <span className="text-[10px] font-semibold tabular-nums text-muted">{topGroup.count}</span>
            </button>

            {reactInfoOpen && (
              <div
                role="menu"
                aria-label="Reactions"
                className={`menu absolute bottom-full z-30 mb-2 w-56 ${
                  mine ? "right-0" : "left-0"
                }`}
              >
                <p className="px-2 pb-1 pt-0.5 text-[9px] font-semibold uppercase tracking-[0.12em] text-muted">
                  Reactions
                </p>
                {groups.map((g) => (
                  <button
                    key={g.emoji}
                    type="button"
                    role="menuitem"
                    onClick={() => onToggleReaction?.(msg.id, g.emoji)}
                    title={g.users.join(", ")}
                    className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-hover ${
                      g.mine ? "text-accent-text" : "text-ink/85"
                    }`}
                  >
                    <span className="text-sm leading-none">{g.emoji}</span>
                    <span className="w-5 shrink-0 text-center text-[10px] font-semibold tabular-nums text-muted">
                      {g.count}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[10.5px] text-muted">{g.users.join(", ")}</span>
                    {g.mine && <Check size={12} className="shrink-0" />}
                  </button>
                ))}
                <p className="px-2 pb-1 pt-1 text-[9px] text-muted/80">Tap a reaction to add or remove yours</p>
              </div>
            )}
          </div>
        )}

        {msg.pinnedAt && (
          <div
            className={`mt-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-semibold ${
              mine ? "bg-white/15 text-white/85" : "bg-accent-surface/80 text-accent-text"
            }`}
            title="Pinned to this conversation"
          >
            <Pin size={9} /> Pinned
          </div>
        )}

        <div className={`flex items-center gap-1.5 text-[9.5px] ${bare ? "px-2.5" : ""} mt-1 ${mine ? "justify-end text-white/55" : "text-muted"}`}>
          <span className="tabular-nums">{formatTime(msg.createdAt)}</span>
          {msg.isEdited && <span className="italic opacity-80">edited</span>}
          {msg.pending && (
            <span className="inline-flex items-center gap-1 italic">
              <Loader2 size={11} className="animate-spin" /> sending
            </span>
          )}
          {mine &&
            !msg.pending &&
            (msg.isRead ? (
              <CheckCheck size={14} className="text-white/80" aria-label="Read" />
            ) : (
              <Check size={13} aria-label="Sent" />
            ))}
        </div>

        {msg.failed && (
          <div className="mt-1.5 flex items-center justify-end gap-2 border-t border-white/15 pt-1.5 text-[9.5px]">
            <span className={`font-medium ${mine ? "text-red-200" : "text-red-400"}`}>Not delivered</span>
            <button
              onClick={() => onRetry?.(msg)}
              className="inline-flex items-center gap-1 rounded-md bg-red-500 px-2 py-0.5 font-medium text-white transition hover:bg-red-600"
            >
              <RotateCcw size={11} /> Retry
            </button>
            <button
              onClick={() => onDiscard?.(msg.clientId)}
              className={`${mine ? "text-white/60 hover:text-white" : "text-muted hover:text-ink"}`}
            >
              Discard
            </button>
          </div>
        )}

        {/* desktop hover/focus toolbar — anchored to its message, flips below
            when the bubble is against the top of the viewport, and mobile
            never sees it (touch uses the pill's menu below) */}
        {canAct && (
          <div
            className={`absolute z-10 hidden items-center gap-0.5 rounded-[12px] border border-line/80 bg-panel/95 p-0.5 shadow-float backdrop-blur md:group-hover:flex md:group-focus-within:flex ${
              toolBelow ? "top-full mt-1.5" : "-top-9"
            } ${mine ? "right-0" : "left-0"}`}
            role="toolbar"
            aria-label="Message actions"
          >
            {QUICK.slice(0, 5).map((e) => (
              <button
                key={e}
                title={`React ${e}`}
                onClick={() => onToggleReaction?.(msg.id, e)}
                className="rounded-md px-1.5 py-0.5 text-[15px] transition hover:scale-110 hover:bg-hover"
              >
                {e}
              </button>
            ))}
            <button
              title="More reactions"
              aria-label="More reactions"
              aria-expanded={pickerOpen}
              onClick={() => setPickerOpen((o) => !o)}
              className={`grid h-7 w-7 place-items-center rounded-md transition ${
                pickerOpen ? "bg-hover text-ink" : "text-muted hover:bg-hover hover:text-ink"
              }`}
            >
              <SmilePlus size={15} />
            </button>
            {pickerOpen && (
              <>
                <div className="fixed inset-0 z-0" onClick={() => setPickerOpen(false)} />
                <div className="absolute left-0 top-full z-10 mt-1.5 overflow-hidden rounded-2xl shadow-float animate-pop-in">
                  <LazyEmojiPicker
                    width={300}
                    height={370}
                    lazyLoadEmojis
                    skinTonesDisabled
                    previewConfig={{ showPreview: false }}
                    onEmojiClick={(e) => {
                      onToggleReaction?.(msg.id, e.emoji);
                      setPickerOpen(false);
                    }}
                  />
                </div>
              </>
            )}
            <button
              title="Reply"
              aria-label="Reply"
              onClick={() => onQuote?.(msg)}
              className="grid h-7 w-7 place-items-center rounded-md text-muted transition hover:bg-hover hover:text-ink"
            >
              <Reply size={16} />
            </button>
            {msg.content && (
              <button
                title="Copy text"
                aria-label="Copy message text"
                onClick={() => copyText(msg.content)}
                className="grid h-7 w-7 place-items-center rounded-md text-muted transition hover:bg-hover hover:text-ink"
              >
                <Copy size={16} />
              </button>
            )}
            {canPin && (
              <button
                title={msg.pinnedAt ? "Unpin" : "Pin for everyone"}
                aria-label={msg.pinnedAt ? "Unpin message" : "Pin message"}
                onClick={() => onTogglePin?.(msg.id, !msg.pinnedAt)}
                className={`grid h-7 w-7 place-items-center rounded-md transition ${
                  msg.pinnedAt ? "bg-accent/15 text-accent-text" : "text-muted hover:bg-hover hover:text-ink"
                }`}
              >
                <Pin size={15} />
              </button>
            )}
            {!mine && onReport && (
              <button
                title="Report to moderators"
                aria-label="Report message"
                onClick={() => onReport(msg.id)}
                className="grid h-7 w-7 place-items-center rounded-md text-muted transition hover:bg-red-500/10 hover:text-red-400"
              >
                <Flag size={15} />
              </button>
            )}
            {mine && (
              <>
                <span className="mx-0.5 h-4 w-px bg-line" />
                <button
                  title="Message info"
                  aria-label="Message info"
                  onClick={openInfo}
                  className="grid h-7 w-7 place-items-center rounded-md text-muted transition hover:bg-hover hover:text-ink"
                >
                  <Info size={16} />
                </button>
                {/* a poll's content lives in its options — nothing to edit */}
                {!msg.poll && (
                  <button
                    title="Edit"
                    aria-label="Edit message"
                    onClick={() => {
                      setDraft(msg.content);
                      setEditing(true);
                    }}
                    className="grid h-7 w-7 place-items-center rounded-md text-muted transition hover:bg-hover hover:text-ink"
                  >
                    <Pencil size={16} />
                  </button>
                )}
              </>
            )}
            {(mine || canModerate) && (
              <button
                title={mine ? "Delete" : "Delete (moderator)"}
                aria-label="Delete message"
                onClick={() => onDelete?.(msg.id)}
                className="grid h-7 w-7 place-items-center rounded-md text-muted transition hover:bg-red-500/10 hover:text-red-400"
              >
                <Trash2 size={15} />
              </button>
            )}
          </div>
        )}

        {/* mobile tap actions — hover doesn't exist on touch. The pill is
            placed opposite the reaction chip (others chip left / mine right),
            so it never covers the chip or the timestamp row. */}
        {canAct && (
          <div className={`absolute -bottom-2.5 md:hidden ${mine ? "left-1.5" : "right-1.5"}`}>
            <button
              onClick={() => setActionsOpen((o) => !o)}
              aria-label="Message options"
              aria-expanded={actionsOpen}
              className="grid h-6 w-6 place-items-center rounded-full border border-line/60 bg-panel/90 text-muted/75 shadow-none backdrop-blur transition hover:text-ink active:scale-95"
            >
              <MoreHorizontal size={13} />
            </button>
            {actionsOpen && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setActionsOpen(false)} />
                <div className={`menu absolute bottom-7 z-30 w-44 animate-pop-in ${mine ? "left-0" : "right-0"}`}>
                  <div className="grid grid-cols-6 gap-0.5 px-1 py-1">
                    {QUICK.map((e) => (
                      <button
                        key={e}
                        onClick={() => {
                          onToggleReaction?.(msg.id, e);
                          setActionsOpen(false);
                        }}
                        className="rounded-md py-1 text-lg hover:bg-hover"
                      >
                        {e}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={() => setPickerOpen((o) => !o)}
                    className="menu-item"
                  >
                    <SmilePlus size={16} /> More reactions
                  </button>
                  {pickerOpen && (
                    <>
                      <div className="fixed inset-0 z-0" onClick={() => setPickerOpen(false)} />
                      <div className="absolute bottom-7 right-0 z-10 overflow-hidden rounded-2xl shadow-float animate-pop-in">
                        <LazyEmojiPicker
                          width={300}
                          height={370}
                          lazyLoadEmojis
                          skinTonesDisabled
                          previewConfig={{ showPreview: false }}
                          onEmojiClick={(e) => {
                            onToggleReaction?.(msg.id, e.emoji);
                            setPickerOpen(false);
                            setActionsOpen(false);
                          }}
                        />
                      </div>
                    </>
                  )}
                  <button
                    onClick={() => {
                      onQuote?.(msg);
                      setActionsOpen(false);
                    }}
                    className="menu-item py-2"
                  >
                    <Reply size={16} /> Reply
                  </button>
                  {msg.content && (
                    <button
                      onClick={() => {
                        copyText(msg.content);
                        setActionsOpen(false);
                      }}
                      className="menu-item py-2"
                    >
                      <Copy size={16} /> Copy
                    </button>
                  )}
                  {canPin && (
                    <button
                      onClick={() => {
                        onTogglePin?.(msg.id, !msg.pinnedAt);
                        setActionsOpen(false);
                      }}
                      className="menu-item py-2"
                    >
                      <Pin size={16} /> {msg.pinnedAt ? "Unpin" : "Pin"}
                    </button>
                  )}
                  {mine && (
                    <>
                      <div className="my-1 h-px bg-line/80" />
                      {!msg.poll && (
                        <button
                          onClick={() => {
                            setDraft(msg.content);
                            setEditing(true);
                            setActionsOpen(false);
                          }}
                          className="menu-item py-2"
                        >
                          <Pencil size={16} /> Edit
                        </button>
                      )}
                      <button
                        onClick={() => {
                          openInfo();
                        }}
                        className="menu-item py-2"
                      >
                        <Info size={16} /> Info
                      </button>
                    </>
                  )}
                  {(mine || canModerate) && (
                    <button
                      onClick={() => {
                        onDelete?.(msg.id);
                        setActionsOpen(false);
                      }}
                      className="menu-item text-red-400 hover:bg-red-500/10 hover:text-red-300"
                    >
                      <Trash2 size={16} /> {mine ? "Delete" : "Delete (moderator)"}
                    </button>
                  )}
                  {!mine && (
                    <>
                      {onReport && (
                        <button
                          onClick={() => {
                            onReport(msg.id);
                            setActionsOpen(false);
                          }}
                          className="menu-item py-2"
                        >
                          <Flag size={16} /> Report
                        </button>
                      )}
                      <button
                        onClick={() => setActionsOpen(false)}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[11px] text-muted transition hover:bg-hover hover:text-ink"
                      >
                        <X size={16} /> Close
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {infoOpen && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-[2px] animate-fade-in"
          onClick={() => setInfoOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Message info"
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-line bg-shell p-5 shadow-float animate-pop-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[13.5px] font-semibold tracking-tight text-ink">Message info</h3>
              <button type="button" onClick={() => setInfoOpen(false)} className="icon-btn-sm" aria-label="Close">
                <X size={17} />
              </button>
            </div>
            {infoLoading ? (
              <div className="space-y-2 py-4">
                <div className="skeleton h-3 w-2/3 rounded-full" />
                <div className="skeleton h-3 w-1/2 rounded-full" />
                <div className="skeleton h-3 w-3/5 rounded-full" />
              </div>
            ) : !info ? (
              <p className="py-6 text-center text-[11.5px] text-muted">Couldn't load info.</p>
            ) : (
              <div className="mt-3 space-y-4">
                <div>
                  <p className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-ok">
                    Read by · {info.readBy.length}
                  </p>
                  {info.readBy.length === 0 ? (
                    <p className="mt-1 text-[11.5px] text-muted">No one yet.</p>
                  ) : (
                    <ul className="mt-1.5 space-y-1.5">
                      {info.readBy.map((r) => (
                        <li key={r.userId} className="flex items-baseline justify-between gap-2 text-[11.5px]">
                          <span className="font-medium text-ink">{r.username}</span>
                          <span className="text-[9.5px] tabular-nums text-muted">
                            {formatTime(r.readAt)} · <TimeAgo iso={r.readAt} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <p className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-muted">
                    Delivered to · {info.deliveredTo.length}
                  </p>
                  {info.deliveredTo.length === 0 ? (
                    <p className="mt-1 text-[11.5px] text-muted">Everyone has read it.</p>
                  ) : (
                    <ul className="mt-1.5 space-y-1.5">
                      {info.deliveredTo.map((u) => (
                        <li key={u.userId} className="text-[11.5px] font-medium text-ink">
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
