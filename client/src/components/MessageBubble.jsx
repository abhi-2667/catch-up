import { useEffect, useState } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import { remarkMentions } from "../lib/mentions.js";
import EmojiPicker from "emoji-picker-react";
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

// Self-updating relative timestamp (re-renders every 30s)
export function TimeAgo({ iso }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 30000);
    return () => clearInterval(t);
  }, []);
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
  "text-indigo-600",
  "text-emerald-600",
  "text-amber-600",
  "text-pink-600",
  "text-sky-600",
  "text-purple-600",
  "text-orange-600",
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
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(msg.content);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [info, setInfo] = useState(null);
  const [infoLoading, setInfoLoading] = useState(false);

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
      <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
        <div className="max-w-[78%] rounded-2xl border border-dashed border-zinc-200 bg-zinc-50 px-3.5 py-2 text-[13px] italic text-zinc-400 dark:border-zinc-700 dark:bg-zinc-800/50 dark:text-zinc-500">
          This message was deleted.
        </div>
      </div>
    );
  }

  const groups = groupReactions(msg.reactions, meId);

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

  return (
    <div className={`group flex ${mine ? "justify-end" : "justify-start"} animate-bubble-in`}>
      <div
        className={`relative max-w-[82%] sm:max-w-[72%] rounded-2xl px-3.5 py-2 text-[14px] leading-relaxed shadow-bubble transition dark:shadow-none ${
          mine
            ? "rounded-br-md bg-indigo-600 text-white"
            : "rounded-bl-md border border-zinc-200/90 bg-white text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
        } ${msg.pending ? "opacity-75" : ""} ${msg.failed ? "border-red-300" : ""}`}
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
            onClick={() => onJumpToMessage?.(msg.replyTo.id)}
            title="Jump to the quoted message"
            className={`mb-1.5 flex w-full items-start gap-2 rounded-xl border-l-[3px] px-2.5 py-1.5 text-left text-xs transition ${
              mine
                ? "border-white/70 bg-white/15 hover:bg-white/25"
                : "border-indigo-400 bg-zinc-100 hover:bg-zinc-200/70 dark:border-indigo-500 dark:bg-zinc-700/60 dark:hover:bg-zinc-700"
            }`}
          >
            <span className="min-w-0 flex-1">
              <span className={`block font-semibold ${mine ? "text-indigo-100" : nameColor(msg.replyTo.sender?.username)}`}>
                {msg.replyTo.sender?.username ?? "Unknown"}
              </span>
              <span className={`block truncate ${mine ? "text-white/80" : "text-zinc-500 dark:text-zinc-300"}`}>
                {msg.replyTo.isDeleted ? "Message deleted" : msg.replyTo.content || "📎 Attachment"}
              </span>
            </span>
          </button>
        )}

        {att && (
          <div className="mb-1.5 overflow-hidden rounded-xl">
            {attIsImg ? (
              <button
                type="button"
                onClick={() => onOpenImage?.(att)}
                title={`${att.name} — click to enlarge`}
                className="block w-full cursor-zoom-in"
              >
                <img
                  src={api.assetUrl(att.url)}
                  alt={att.name}
                  loading="lazy"
                  className="mx-auto max-h-72 w-auto max-w-full object-cover transition hover:brightness-[0.97]"
                />
              </button>
            ) : (
              <a
                href={api.assetUrl(att.url)}
                download={att.name}
                target="_blank"
                rel="noreferrer"
                className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition ${
                  mine ? "bg-white/15 hover:bg-white/25" : "bg-zinc-100 hover:bg-zinc-200/70 dark:bg-zinc-700/60 dark:hover:bg-zinc-700"
                }`}
              >
                <span
                  className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${
                    mine ? "bg-white/20 text-white" : "border border-zinc-200 bg-white text-zinc-500 dark:border-zinc-600 dark:bg-zinc-700 dark:text-zinc-300"
                  }`}
                >
                  <FileText size={19} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-[13px] font-medium ${mine ? "text-white" : "text-zinc-800 dark:text-zinc-100"}`}>
                    {att.name}
                  </span>
                  <span className={`text-[11px] ${mine ? "text-indigo-100" : "text-zinc-400"}`}>
                    {formatBytes(att.size)}
                  </span>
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
              className={`w-full resize-none rounded-xl border px-2.5 py-2 text-sm outline-none ${
                mine
                  ? "border-white/30 bg-white/15 text-white placeholder:text-indigo-100"
                  : "border-zinc-300 bg-zinc-50 text-zinc-900 dark:border-zinc-600 dark:bg-zinc-700 dark:text-zinc-100"
              }`}
            />
            <div className="mt-1.5 flex justify-end gap-1.5">
              <button
                onClick={() => {
                  setEditing(false);
                  setDraft(msg.content);
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                  mine ? "text-indigo-100 hover:bg-white/10" : "text-zinc-500 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-700"
                }`}
              >
                Cancel
              </button>
              <button
                onClick={save}
                disabled={!draft.trim() && !msg.attachment}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-40 ${
                  mine ? "bg-white/25 hover:bg-white/35" : "bg-indigo-600 hover:bg-indigo-500"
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
                        className={`mx-0.5 rounded-md px-1 py-0.5 text-[0.95em] font-semibold ${
                          isMe
                            ? "bg-amber-100 text-amber-900 dark:bg-amber-400/20 dark:text-amber-200"
                            : "bg-zinc-100 text-zinc-700 dark:bg-zinc-700/60 dark:text-zinc-200"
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

        {groups.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {groups.map((g) => (
              <button
                key={g.emoji}
                title={g.users.join(", ")}
                onClick={() => onToggleReaction?.(msg.id, g.emoji)}
                aria-label={`Toggle ${g.emoji} reaction`}
                className={`flex items-center gap-1 rounded-full border px-1.5 py-px text-xs transition active:scale-95 ${
                  g.mine
                    ? mine
                      ? "border-white/60 bg-white/20 text-white"
                      : "border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-300"
                    : mine
                      ? "border-white/25 bg-white/10 text-white hover:bg-white/20"
                      : "border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-600 dark:bg-zinc-700/60 dark:text-zinc-200 dark:hover:bg-zinc-700"
                }`}
              >
                <span>{g.emoji}</span>
                <span className="font-semibold tabular-nums">{g.count}</span>
              </button>
            ))}
          </div>
        )}

        {msg.pinnedAt && (
          <div
            className={`mt-1 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
              mine
                ? "bg-white/20 text-white"
                : "bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300"
            }`}
            title="Pinned to this conversation"
          >
            <Pin size={10} /> Pinned
          </div>
        )}

        <div className={`mt-1 flex items-center gap-1.5 text-[11px] ${mine ? "justify-end text-indigo-100" : "text-zinc-400"}`}>
          <span className="tabular-nums">{formatTime(msg.createdAt)}</span>
          {msg.isEdited && <span className="italic opacity-80">edited</span>}
          {msg.pending && (
            <span className="inline-flex items-center gap-1 italic">
              <Loader2 size={14} className="animate-spin" /> sending
            </span>
          )}
          {mine &&
            !msg.pending &&
            (msg.isRead ? (
              <CheckCheck size={17} className="text-sky-300" aria-label="Read" />
            ) : (
              <Check size={16} aria-label="Sent" />
            ))}
        </div>

        {msg.failed && (
          <div className="mt-1.5 flex items-center justify-end gap-2 border-t border-white/20 pt-1.5 text-[11px]">
            <span className={`font-medium ${mine ? "text-red-200" : "text-red-600"}`}>Not delivered</span>
            <button
              onClick={() => onRetry?.(msg)}
              className="inline-flex items-center gap-1 rounded-lg bg-red-500 px-2 py-0.5 font-medium text-white transition hover:bg-red-600"
            >
              <RotateCcw size={14} /> Retry
            </button>
            <button
              onClick={() => onDiscard?.(msg.clientId)}
              className={`${mine ? "text-indigo-100 hover:text-white" : "text-zinc-400 hover:text-zinc-700"}`}
            >
              Discard
            </button>
          </div>
        )}

        {/* desktop hover toolbar */}
        {!editing && !msg.pending && !msg.failed && (
          <div
            className={`absolute -top-9 z-10 hidden items-center gap-0.5 rounded-2xl border border-zinc-200 bg-white p-1 shadow-pop group-hover:flex group-focus-within:flex dark:border-zinc-700 dark:bg-zinc-900 ${
              mine ? "right-0" : "left-0"
            }`}
            role="toolbar"
            aria-label="Message actions"
          >
            {QUICK.slice(0, 5).map((e) => (
              <button
                key={e}
                title={`React ${e}`}
                onClick={() => onToggleReaction?.(msg.id, e)}
                className="rounded-xl px-2 py-1 text-[17px] transition hover:scale-125 hover:bg-zinc-100 dark:hover:bg-zinc-700"
              >
                {e}
              </button>
            ))}
            <button
              title="More reactions"
              aria-label="More reactions"
              aria-expanded={pickerOpen}
              onClick={() => setPickerOpen((o) => !o)}
              className={`rounded-lg p-2 transition ${
                pickerOpen
                  ? "bg-zinc-100 text-zinc-800 dark:bg-zinc-700 dark:text-zinc-100"
                  : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
              }`}
            >
              <SmilePlus size={16} />
            </button>
            {pickerOpen && (
              <>
                <div className="fixed inset-0 z-0" onClick={() => setPickerOpen(false)} />
                <div className="absolute left-0 top-full z-10 mt-1.5 overflow-hidden rounded-2xl shadow-pop animate-pop-in">
                  <EmojiPicker
                    theme={document.documentElement.classList.contains("dark") ? "dark" : "light"}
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
              className="rounded-lg p-2 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
            >
              <Reply size={16} />
            </button>
            {msg.content && (
              <button
                title="Copy text"
                aria-label="Copy message text"
                onClick={() => copyText(msg.content)}
                className="rounded-lg p-2 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
              >
                <Copy size={16} />
              </button>
            )}
            {canPin && (
              <button
                title={msg.pinnedAt ? "Unpin" : "Pin for everyone"}
                aria-label={msg.pinnedAt ? "Unpin message" : "Pin message"}
                onClick={() => onTogglePin?.(msg.id, !msg.pinnedAt)}
                className={`rounded-lg p-2 transition ${
                  msg.pinnedAt
                    ? "bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300"
                    : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                }`}
              >
                <Pin size={16} />
              </button>
            )}
            {!mine && onReport && (
              <button
                title="Report to moderators"
                aria-label="Report message"
                onClick={() => onReport(msg.id)}
                className="rounded-lg p-2 text-zinc-600 hover:bg-red-50 hover:text-red-600 dark:text-zinc-300 dark:hover:bg-red-500/10"
              >
                <Flag size={16} />
              </button>
            )}
            {mine && (
              <>
                <span className="mx-0.5 h-4 w-px bg-zinc-200 dark:bg-zinc-700" />
                <button
                  title="Message info"
                  aria-label="Message info"
                  onClick={openInfo}
                  className="rounded-lg p-2 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                >
                  <Info size={16} />
                </button>
                <button
                  title="Edit"
                  aria-label="Edit message"
                  onClick={() => {
                    setDraft(msg.content);
                    setEditing(true);
                  }}
                  className="rounded-lg p-2 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                >
                  <Pencil size={16} />
                </button>
              </>
            )}
            {(mine || canModerate) && (
              <button
                title={mine ? "Delete" : "Delete (moderator)"}
                aria-label="Delete message"
                onClick={() => onDelete?.(msg.id)}
                className="rounded-lg p-2 text-zinc-600 hover:bg-red-50 hover:text-red-600 dark:text-zinc-300 dark:hover:bg-red-500/10"
              >
                <Trash2 size={16} />
              </button>
            )}
          </div>
        )}

        {/* mobile tap actions — hover doesn't exist on touch */}
        {!editing && !msg.pending && !msg.failed && (
          <div className="absolute -bottom-3 right-2 md:hidden">
            <button
              onClick={() => setActionsOpen((o) => !o)}
              aria-label="Message options"
              aria-expanded={actionsOpen}
              className="grid h-7 w-7 place-items-center rounded-full border border-zinc-200 bg-white text-zinc-500 shadow-bubble dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
            >
              <MoreHorizontal size={16} />
            </button>
            {actionsOpen && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setActionsOpen(false)} />
                <div className="absolute bottom-7 right-0 z-30 w-44 rounded-2xl border border-zinc-200 bg-white p-1.5 shadow-pop animate-pop-in dark:border-zinc-700 dark:bg-zinc-900">
                  <div className="grid grid-cols-6 gap-0.5 px-1 py-1">
                    {QUICK.map((e) => (
                      <button
                        key={e}
                        onClick={() => {
                          onToggleReaction?.(msg.id, e);
                          setActionsOpen(false);
                        }}
                        className="rounded-lg py-1 text-lg hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      >
                        {e}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={() => setPickerOpen((o) => !o)}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <SmilePlus size={16} /> More reactions
                  </button>
                  {pickerOpen && (
                    <>
                      <div className="fixed inset-0 z-0" onClick={() => setPickerOpen(false)} />
                      <div className="absolute bottom-7 right-0 z-10 overflow-hidden rounded-2xl shadow-pop animate-pop-in">
                        <EmojiPicker
                          theme={document.documentElement.classList.contains("dark") ? "dark" : "light"}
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
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-sm text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <Reply size={16} /> Reply
                  </button>
                  {msg.content && (
                    <button
                      onClick={() => {
                        copyText(msg.content);
                        setActionsOpen(false);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-sm text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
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
                      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-sm text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    >
                      <Pin size={16} /> {msg.pinnedAt ? "Unpin" : "Pin"}
                    </button>
                  )}
                  {mine && (
                    <>
                      <div className="my-1 h-px bg-zinc-100 dark:bg-zinc-800" />
                      <button
                        onClick={() => {
                          setDraft(msg.content);
                          setEditing(true);
                          setActionsOpen(false);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-sm text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                      >
                        <Pencil size={16} /> Edit
                      </button>
                      <button
                        onClick={() => {
                          openInfo();
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-sm text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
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
                      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10"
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
                          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-sm text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                        >
                          <Flag size={16} /> Report
                        </button>
                      )}
                      <button
                        onClick={() => setActionsOpen(false)}
                        className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-[13px] text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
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
          className="fixed inset-0 z-50 grid place-items-center bg-zinc-950/40 p-4 backdrop-blur-[2px] animate-fade-in"
          onClick={() => setInfoOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Message info"
        >
          <div
            className="w-full max-w-sm rounded-3xl border border-zinc-200 bg-white p-5 shadow-pop animate-pop-in dark:border-zinc-700 dark:bg-zinc-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">Message info</h3>
              <button
                onClick={() => setInfoOpen(false)}
                className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                aria-label="Close"
              >
                <X size={19} />
              </button>
            </div>
            {infoLoading ? (
              <div className="space-y-2 py-4">
                <div className="skeleton h-3 w-2/3 rounded-full" />
                <div className="skeleton h-3 w-1/2 rounded-full" />
                <div className="skeleton h-3 w-3/5 rounded-full" />
              </div>
            ) : !info ? (
              <p className="py-6 text-center text-[13px] text-zinc-500">Couldn't load info.</p>
            ) : (
              <div className="mt-3 space-y-4">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                    Read by · {info.readBy.length}
                  </p>
                  {info.readBy.length === 0 ? (
                    <p className="mt-1 text-[13px] text-zinc-500">No one yet.</p>
                  ) : (
                    <ul className="mt-1.5 space-y-1.5">
                      {info.readBy.map((r) => (
                        <li key={r.userId} className="flex items-baseline justify-between gap-2 text-[13px]">
                          <span className="font-medium text-zinc-800 dark:text-zinc-100">{r.username}</span>
                          <span className="text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                            {formatTime(r.readAt)} · <TimeAgo iso={r.readAt} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Delivered to · {info.deliveredTo.length}
                  </p>
                  {info.deliveredTo.length === 0 ? (
                    <p className="mt-1 text-[13px] text-zinc-500">Everyone has read it.</p>
                  ) : (
                    <ul className="mt-1.5 space-y-1.5">
                      {info.deliveredTo.map((u) => (
                        <li key={u.userId} className="text-[13px] font-medium text-zinc-800 dark:text-zinc-100">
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
