import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import EmojiPicker from "emoji-picker-react";
import { SendHorizonal, SmilePlus, Paperclip, X, Loader2, FileText } from "lucide-react";
import { emitAck, makeClientId } from "../emitAck.js";
import { api } from "../api.js";
import Avatar from "./Avatar.jsx";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_MESSAGE_CHARS = 2000;
const ACCEPTED = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "application/pdf",
  "text/plain",
  "text/markdown",
  "application/zip",
];
const ACCEPT_ATTR = [...ACCEPTED, ".txt", ".md"].join(",");

export function formatBytes(n) {
  if (!Number.isFinite(n)) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export default forwardRef(function MessageInput(
  { socket, channelId, meId, members = [], onSent, onPending, onAcked, onFailed, disabled, replyTo = null, onClearReply },
  ref
) {
  const [value, setValue] = useState("");
  const [showEmoji, setShowEmoji] = useState(false);
  const [mention, setMention] = useState(null); // active "@prefix" before the caret
  const [mentionIdx, setMentionIdx] = useState(0);
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [fileError, setFileError] = useState("");
  const [uploading, setUploading] = useState(false);
  const typingTimer = useRef(null);
  const typingOn = useRef(false);
  const wrapRef = useRef(null);
  const fileRef = useRef(null);
  const taRef = useRef(null);

  useEffect(() => {
    function onDoc(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setShowEmoji(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  useEffect(() => {
    setValue("");
    setShowEmoji(false);
    setMention(null);
    clearStaged();
    typingOn.current = false;
    requestAnimationFrame(() => {
      if (taRef.current) {
        taRef.current.style.height = "auto";
        taRef.current.focus?.();
      }
    });
    return () => {
      if (socket && channelId && typingOn.current) socket.emit("typing_stop", { channelId });
    };
  }, [channelId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl]
  );

  function clearStaged() {
    setFile(null);
    setFileError("");
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl("");
    if (fileRef.current) fileRef.current.value = "";
  }

  function autoresize(el) {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 140) + "px";
  }

  function stageFile(f) {
    if (!f) return;
    if (!ACCEPTED.includes(f.type)) {
      setFileError("That file type isn't supported (images, PDF, txt, md, zip).");
      return;
    }
    if (f.size > MAX_FILE_BYTES) {
      setFileError("File is too big (max 10 MB).");
      return;
    }
    setFileError("");
    setFile(f);
    setPreviewUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return f.type.startsWith("image/") ? URL.createObjectURL(f) : "";
    });
  }

  // ChatView's drop-zone talks to the staged attachment through here
  useImperativeHandle(ref, () => ({ stageFile }), []);

  function onPickFile(e) {
    const f = e.target.files?.[0];
    if (fileRef.current) fileRef.current.value = "";
    stageFile(f);
  }

  // Ctrl/Cmd+V a screenshot straight into the conversation
  function onPaste(e) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const it of items) {
      if (it.type?.startsWith("image/")) {
        const f = it.getAsFile();
        if (f) {
          e.preventDefault();
          stageFile(f);
        }
        return;
      }
    }
  }

  function emitTyping(next) {
    if (!socket || !channelId) return;
    const text = next;
    if (text.trim() && !typingOn.current) {
      typingOn.current = true;
      socket.emit("typing_start", { channelId });
    }
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => {
      if (typingOn.current) {
        typingOn.current = false;
        socket.emit("typing_stop", { channelId });
      }
    }, 1400);
    if (!text.trim() && typingOn.current) {
      typingOn.current = false;
      socket.emit("typing_stop", { channelId });
    }
  }

  // ---- @mention typeahead --------------------------------------------------
  // while an "@word" sits right before the caret, offer matching members;
  // Enter/Tab insert, arrows navigate, Esc dismisses (Enter still sends when
  // nothing matches)
  function detectMention(text, caret) {
    const m = text.slice(0, caret).match(/(^|[\s(])@([A-Za-z0-9_.-]{0,32})$/);
    return m ? { query: m[2], start: caret - m[2].length - 1 } : null; // start = index of the '@'
  }

  const mentionMatches = mention
    ? members
        .filter((m) => m.id !== meId && m.username.toLowerCase().startsWith(mention.query.toLowerCase()))
        .slice(0, 6)
    : [];

  function pickMention(u) {
    if (!u || !mention) return;
    const el = taRef.current;
    const caret = el?.selectionStart ?? value.length;
    const before = value.slice(0, mention.start);
    const after = value.slice(caret);
    const next = `${before}@${u.username} ${after}`;
    setValue(next);
    emitTyping(next);
    setMention(null);
    setMentionIdx(0);
    requestAnimationFrame(() => {
      if (!el) return;
      const pos = (before + "@" + u.username + " ").length;
      el.focus();
      el.setSelectionRange(pos, pos);
      autoresize(el);
    });
  }

  async function send() {
    const text = value.trim();
    if ((!text && !file) || !socket || !channelId || disabled || uploading) return;
    let att = null;
    if (file) {
      setUploading(true);
      setFileError("");
      try {
        ({ attachment: att } = await api.upload(file));
      } catch (e) {
        setUploading(false);
        setFileError(e.message || "Upload failed.");
        return;
      }
      setUploading(false);
    }
    const clientId = makeClientId();
    const now = new Date().toISOString();
    onPending?.({
      id: `temp:${clientId}`,
      clientId,
      channelId,
      senderId: meId,
      sender: { id: meId, username: "" },
      content: text,
      isRead: false,
      isEdited: false,
      isDeleted: false,
      reactions: [],
      attachment: att ?? undefined,
      replyTo: replyTo
        ? { id: replyTo.id, content: replyTo.content, senderId: replyTo.sender?.id, sender: replyTo.sender, isDeleted: false }
        : undefined,
      pending: true,
      createdAt: now,
      updatedAt: now,
    });
    if (typingOn.current) {
      typingOn.current = false;
      socket.emit("typing_stop", { channelId });
    }
    clearTimeout(typingTimer.current);
    setValue("");
    setShowEmoji(false);
    setMention(null);
    clearStaged();
    onClearReply?.();
    if (taRef.current) taRef.current.style.height = "auto";
    onSent?.();
    emitAck(socket, "send_message", {
      channelId,
      content: text,
      clientId,
      ...(att ? { attachment: att } : {}),
      ...(replyTo?.id ? { replyToId: replyTo.id } : {}),
    })
      .then((real) => {
        if (real?.id) onAcked?.(clientId, real);
        else if (real === undefined) onFailed?.(clientId); // socket down — never attempted
        else onFailed?.(clientId, real?.error); // server rejected it — instant fail
      })
      .catch(() => onFailed?.(clientId));
  }

  const canSend = (value.trim() || file) && !disabled && !uploading;
  const remaining = MAX_MESSAGE_CHARS - value.length;

  return (
    <div ref={wrapRef} className="relative border-t border-zinc-200 bg-white px-3 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] dark:border-zinc-800 dark:bg-zinc-900 sm:px-4">
      {showEmoji && (
        <div className="absolute bottom-[68px] right-3 z-30 overflow-hidden rounded-2xl border border-zinc-200 shadow-pop animate-pop-in dark:border-zinc-700">
          <EmojiPicker
            onEmojiClick={(d) => {
              setValue((v) => {
                const next = v + d.emoji;
                emitTyping(next);
                return next;
              });
              requestAnimationFrame(() => taRef.current && autoresize(taRef.current));
            }}
            height={360}
            width={320}
            previewConfig={{ showPreview: false }}
          />
        </div>
      )}

      {mention && mentionMatches.length > 0 && (
        <div
          className="absolute bottom-[68px] left-3 z-30 w-64 overflow-hidden rounded-2xl border border-zinc-200 bg-white py-1 shadow-pop animate-pop-in dark:border-zinc-700 dark:bg-zinc-800"
          role="listbox"
          aria-label="Mention someone"
        >
          <p className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Mention someone
          </p>
          {mentionMatches.map((u, i) => (
            <button
              key={u.id}
              type="button"
              role="option"
              aria-selected={i === mentionIdx}
              onMouseDown={(e) => {
                e.preventDefault(); // keep the textarea focused
                pickMention(u);
              }}
              onMouseEnter={() => setMentionIdx(i)}
              className={`flex w-full items-center gap-2.5 px-3 py-2 text-left transition ${
                i === mentionIdx ? "bg-indigo-50 dark:bg-indigo-500/15" : "hover:bg-zinc-50 dark:hover:bg-zinc-700/50"
              }`}
            >
              <Avatar user={u} size={22} />
              <span className="truncate text-sm font-medium text-zinc-800 dark:text-zinc-100">{u.username}</span>
            </button>
          ))}
          <p className="border-t border-zinc-100 px-3 py-1.5 text-[10px] text-zinc-400 dark:border-zinc-700">
            ↑↓ to navigate · Enter to insert · Esc to dismiss
          </p>
        </div>
      )}

      {replyTo && (
        <div className="mb-2 flex items-center gap-2 rounded-xl border-l-4 border-indigo-400 bg-indigo-50/80 px-2.5 py-1.5 animate-fade-in dark:border-indigo-500 dark:bg-indigo-500/15">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-300">
              Replying to {replyTo.sender?.username ?? "someone"}
            </p>
            <p className="truncate text-xs text-zinc-600 dark:text-zinc-300">
              {replyTo.isDeleted ? "Message deleted" : replyTo.content || "📎 Attachment"}
            </p>
          </div>
          <button
            onClick={onClearReply}
            title="Cancel reply"
            aria-label="Cancel reply"
            className="shrink-0 rounded-lg p-1.5 text-zinc-500 hover:bg-indigo-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-indigo-500/25"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {(file || fileError) && (
        <div className="mb-2">
          {file && (
            <div className="flex items-center gap-2.5 rounded-2xl border border-zinc-200 bg-zinc-50 px-2.5 py-2 animate-fade-in dark:border-zinc-700 dark:bg-zinc-800">
              {previewUrl ? (
                <img src={previewUrl} alt={file.name} className="h-10 w-10 rounded-xl object-cover" />
              ) : (
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-white text-zinc-500 ring-1 ring-zinc-200 dark:bg-zinc-700 dark:text-zinc-300 dark:ring-zinc-600">
                  <FileText size={20} />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-zinc-800 dark:text-zinc-100">{file.name}</span>
                <span className="text-[11px] tabular-nums text-zinc-400">
                  {uploading ? "Uploading…" : formatBytes(file.size)}
                </span>
              </span>
              {uploading ? (
                <Loader2 size={18} className="animate-spin text-zinc-400" />
              ) : (
                <button
                  onClick={clearStaged}
                  title="Remove file"
                  aria-label="Remove file"
                  className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-700"
                >
                  <X size={17} />
                </button>
              )}
            </div>
          )}
          {fileError && (
            <p className="mt-1.5 rounded-xl bg-red-50 px-3 py-1.5 text-xs text-red-600 dark:bg-red-500/10 dark:text-red-300">{fileError}</p>
          )}
        </div>
      )}

      <div
        className={`flex items-end gap-1 rounded-[22px] border py-1.5 pl-1.5 pr-1.5 transition ${
          disabled
            ? "border-zinc-200 bg-zinc-50 opacity-60 dark:border-zinc-700 dark:bg-zinc-800"
            : "border-zinc-200 bg-zinc-50 focus-within:border-indigo-300 focus-within:bg-white focus-within:ring-4 focus-within:ring-indigo-100 dark:border-zinc-700 dark:bg-zinc-800 dark:focus-within:border-indigo-500 dark:focus-within:bg-zinc-800 dark:focus-within:ring-indigo-500/20"
        }`}
      >
        <input ref={fileRef} type="file" accept={ACCEPT_ATTR} className="hidden" onChange={onPickFile} />
        <button
          onClick={() => fileRef.current?.click()}
          title="Attach a file (images, PDF, txt, md, zip · 10 MB)"
          aria-label="Attach a file"
          disabled={disabled}
          className="shrink-0 rounded-full p-3 text-zinc-500 transition hover:bg-zinc-200/60 hover:text-zinc-800 active:scale-95 disabled:opacity-40 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
        >
          <Paperclip size={21} />
        </button>
        <textarea
          ref={taRef}
          rows={1}
          value={value}
          disabled={disabled}
          maxLength={MAX_MESSAGE_CHARS}
          onChange={(e) => {
            setValue(e.target.value);
            emitTyping(e.target.value);
            autoresize(e.target);
            setMention(detectMention(e.target.value, e.target.selectionStart ?? e.target.value.length));
            setMentionIdx(0);
          }}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (mention && mentionMatches.length > 0) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setMentionIdx((i) => (i + 1) % mentionMatches.length);
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setMentionIdx((i) => (i - 1 + mentionMatches.length) % mentionMatches.length);
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                pickMention(mentionMatches[mentionIdx]);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setMention(null);
                return;
              }
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          placeholder={disabled ? "Reconnecting…" : "Message…  (Enter to send, Shift+Enter for a new line)"}
          aria-label="Write a message"
          className="max-h-[140px] min-h-[40px] flex-1 resize-none bg-transparent px-1 py-2 text-sm leading-6 text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500"
        />
        {remaining <= 200 && (
          <span
            title={`${remaining} characters left`}
            aria-live="polite"
            className={`shrink-0 pb-2.5 pr-0.5 text-[11px] tabular-nums ${
              remaining <= 20 ? "font-semibold text-red-500" : remaining <= 100 ? "text-amber-500" : "text-zinc-400"
            }`}
          >
            {remaining}
          </span>
        )}
        <button
          onClick={() => setShowEmoji((s) => !s)}
          title="Add emoji"
          aria-label="Add emoji"
          aria-expanded={showEmoji}
          disabled={disabled}
          className={`shrink-0 rounded-full p-3 transition active:scale-95 disabled:opacity-40 ${
            showEmoji
              ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300"
              : "text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
          }`}
        >
          <SmilePlus size={21} />
        </button>
        <button
          onClick={send}
          disabled={!canSend}
          title="Send"
          aria-label="Send message"
          className={`grid h-11 w-11 shrink-0 place-items-center rounded-full transition active:scale-95 ${
            canSend
              ? "bg-indigo-600 text-white shadow-sm hover:bg-indigo-500"
              : "cursor-not-allowed bg-zinc-200/70 text-zinc-400 dark:bg-zinc-700 dark:text-zinc-500"
          }`}
        >
          {uploading ? <Loader2 size={20} className="animate-spin" /> : <SendHorizonal size={20} />}
        </button>
      </div>
    </div>
  );
});
