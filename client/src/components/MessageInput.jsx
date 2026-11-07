import { forwardRef, lazy, Suspense, useEffect, useImperativeHandle, useRef, useState } from "react";
const EmojiPicker = lazy(() => import("emoji-picker-react"));
import { SendHorizonal, SmilePlus, Paperclip, X, Loader2, FileText, BarChart3, Plus, Sparkles } from "lucide-react";
import { emitAck, makeClientId } from "../emitAck.js";
import { api } from "../api.js";
import { toast } from "../lib/toast.js";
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

const drafts = new Map();

export function getDraft(channelId) {
  const t = drafts.get(channelId);
  return typeof t === "string" && t.trim() ? t : "";
}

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
  const [mention, setMention] = useState(null);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [fileError, setFileError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [pollDraft, setPollDraft] = useState(null);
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

  const valueRef = useRef("");
  valueRef.current = value;

  useEffect(() => {
    setValue(drafts.get(channelId) ?? "");
    setShowEmoji(false);
    setMention(null);
    clearStaged();
    typingOn.current = false;
    requestAnimationFrame(() => {
      if (taRef.current) {
        autoresize(taRef.current);
        taRef.current.focus?.();
      }
    });
    return () => {
      if (socket && channelId && typingOn.current) socket.emit("typing_stop", { channelId });
      if (valueRef.current.trim()) drafts.set(channelId, valueRef.current);
      else drafts.delete(channelId);
    };
  }, [channelId]);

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
      setFileError("File type unsupported (images, PDF, txt, md, zip).");
      return;
    }
    if (f.size > MAX_FILE_BYTES) {
      setFileError("File exceeds 10 MB limit.");
      return;
    }
    setFileError("");
    setFile(f);
    setPreviewUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return f.type.startsWith("image/") ? URL.createObjectURL(f) : "";
    });
  }

  useImperativeHandle(ref, () => ({ stageFile }), []);

  function onPickFile(e) {
    const f = e.target.files?.[0];
    if (fileRef.current) fileRef.current.value = "";
    stageFile(f);
  }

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

  function detectMention(text, caret) {
    const m = text.slice(0, caret).match(/(^|[\s(])@([A-Za-z0-9_.-]{0,32})$/);
    return m ? { query: m[2], start: caret - m[2].length - 1 } : null;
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

  async function send(poll = null) {
    const text = value.trim();
    if ((!text && !file && !poll) || !socket || !channelId || uploading) return;
    if (disabled) {
      toast("You're offline — message will send when connected.", "info");
      return;
    }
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
      ...(poll
        ? {
            poll: {
              id: `temp:${clientId}`,
              question: poll.question,
              creatorId: meId,
              closedAt: null,
              options: poll.options.map((text, i) => ({ id: `temp:${i}`, text, order: i })),
              votes: [],
            },
          }
        : {}),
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
    drafts.delete(channelId);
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
      ...(poll ? { poll } : {}),
    })
      .then((real) => {
        if (real?.id) onAcked?.(clientId, real);
        else if (real === undefined) onFailed?.(clientId);
        else onFailed?.(clientId, real?.error);
      })
      .catch(() => onFailed?.(clientId));
  }

  const canSend = (value.trim() || file) && !disabled && !uploading;
  const remaining = MAX_MESSAGE_CHARS - value.length;

  const pollOpts = pollDraft?.options ?? [];
  const pollQuestion = pollDraft?.question ?? "";
  const filledOpts = pollOpts.map((o) => o.trim()).filter(Boolean);
  const pollValid = !!pollDraft && pollQuestion.trim().length > 0 && filledOpts.length >= 2;
  const pollError =
    pollDraft &&
    (pollQuestion.trim()
      ? filledOpts.length < 2
        ? "Add at least 2 options"
        : new Set(filledOpts.map((o) => o.toLowerCase())).size !== filledOpts.length
          ? "Options must be different"
          : ""
      : "Poll needs a question");

  function startPoll() {
    if (!pollValid) return;
    const poll = { question: pollQuestion.trim().slice(0, 200), options: filledOpts.map((o) => o.slice(0, 100)) };
    setPollDraft(null);
    send(poll);
  }

  function setPollOpt(i, v) {
    setPollDraft((d) => ({ ...d, options: d.options.map((o, idx) => (idx === i ? v : o)) }));
  }

  return (
    <div
      ref={wrapRef}
      className="relative shrink-0 border-t border-line/70 bg-shell/90 px-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 backdrop-blur-md sm:px-6 sm:pt-3"
    >
      <div className="mx-auto w-full max-w-[820px]">
        {/* Emoji picker flyout */}
        {showEmoji && (
          <div className="absolute bottom-[72px] right-4 z-40 overflow-hidden rounded-2xl border border-blue-500/25 bg-panel shadow-2xl animate-pop-in sm:bottom-[88px] sm:right-6">
            <Suspense
              fallback={
                <div className="grid h-[360px] w-[320px] place-items-center">
                  <span className="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-blue-500" />
                </div>
              }
            >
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
            </Suspense>
          </div>
        )}

        {/* Mention autocomplete dropdown */}
        {mention && mentionMatches.length > 0 && (
          <div
            className="absolute bottom-[72px] left-4 z-40 w-72 overflow-hidden rounded-2xl border border-blue-500/25 bg-panel py-1.5 shadow-2xl animate-pop-in sm:bottom-[88px]"
            role="listbox"
            aria-label="Mention someone"
          >
            <p className="px-3.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-blue-400">
              Mention Member
            </p>
            {mentionMatches.map((u, i) => (
              <button
                key={u.id}
                type="button"
                role="option"
                aria-selected={i === mentionIdx}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pickMention(u);
                }}
                onMouseEnter={() => setMentionIdx(i)}
                className={`flex w-full items-center gap-2.5 px-3.5 py-2 text-left transition ${
                  i === mentionIdx ? "bg-blue-600/25 text-white" : "hover:bg-hover text-ink"
                }`}
              >
                <Avatar user={u} size={24} />
                <span className="truncate text-[12.5px] font-semibold">{u.username}</span>
              </button>
            ))}
          </div>
        )}

        {/* Replying banner */}
        {replyTo && (
          <div className="mb-2 flex items-center gap-3 rounded-xl border border-blue-500/30 bg-blue-950/40 px-3.5 py-2 animate-fade-in">
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-blue-300">
                Replying to {replyTo.sender?.username ?? "someone"}
              </p>
              <p className="truncate text-[11.5px] text-muted">
                {replyTo.isDeleted ? "Deleted message" : replyTo.content || "Attachment"}
              </p>
            </div>
            <button
              onClick={onClearReply}
              title="Cancel reply"
              aria-label="Cancel reply"
              className="icon-btn-sm"
            >
              <X size={15} />
            </button>
          </div>
        )}

        {/* Attached file preview */}
        {(file || fileError) && (
          <div className="mb-2">
            {file && (
              <div className="flex items-center gap-3 rounded-2xl border border-blue-500/30 bg-panel px-3.5 py-2.5 animate-fade-in shadow-md">
                {previewUrl ? (
                  <img src={previewUrl} alt={file.name} className="h-11 w-11 rounded-xl object-cover ring-1 ring-blue-500/30" />
                ) : (
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-blue-600/15 text-blue-400">
                    <FileText size={20} />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-bold text-white">{file.name}</span>
                  <span className="text-[10.5px] font-medium text-muted">
                    {uploading ? "Uploading attachment…" : formatBytes(file.size)}
                  </span>
                </div>
                {uploading ? (
                  <Loader2 size={18} className="animate-spin text-blue-400" />
                ) : (
                  <button
                    onClick={clearStaged}
                    title="Remove file"
                    aria-label="Remove file"
                    className="icon-btn-sm"
                  >
                    <X size={16} />
                  </button>
                )}
              </div>
            )}
            {fileError && (
              <p className="mt-1.5 rounded-xl border border-red-500/30 bg-red-950/40 px-3 py-1.5 text-[11.5px] text-red-300 font-medium">
                {fileError}
              </p>
            )}
          </div>
        )}

        {/* Poll composer popout */}
        {pollDraft && (
          <div className="mb-2.5 rounded-2xl border border-blue-500/30 bg-panel p-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-line/60 pb-2">
              <p className="flex items-center gap-2 text-[12px] font-bold text-blue-400">
                <BarChart3 size={15} /> Create a Live Poll
              </p>
              <button
                onClick={() => setPollDraft(null)}
                title="Cancel poll"
                aria-label="Cancel poll"
                className="icon-btn-sm"
              >
                <X size={16} />
              </button>
            </div>
            <input
              value={pollQuestion}
              onChange={(e) => setPollDraft((d) => ({ ...d, question: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && pollValid) {
                  e.preventDefault();
                  startPoll();
                }
                if (e.key === "Escape") setPollDraft(null);
              }}
              maxLength={200}
              autoFocus
              placeholder="What would you like to ask?"
              aria-label="Poll question"
              className="field mt-3 text-[13px]"
            />
            <div className="mt-3 space-y-2">
              {pollOpts.map((o, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    value={o}
                    onChange={(e) => setPollOpt(i, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && pollValid) {
                        e.preventDefault();
                        startPoll();
                      }
                      if (e.key === "Escape") setPollDraft(null);
                    }}
                    maxLength={100}
                    placeholder={`Option ${i + 1}`}
                    aria-label={`Poll option ${i + 1}`}
                    className="field py-1.5 text-[12px]"
                  />
                  {pollOpts.length > 2 && (
                    <button
                      onClick={() => setPollDraft((d) => ({ ...d, options: d.options.filter((_, idx) => idx !== i) }))}
                      title="Remove option"
                      aria-label={`Remove option ${i + 1}`}
                      className="icon-btn-sm shrink-0"
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div className="mt-3 flex items-center justify-between gap-2">
              {pollOpts.length < 6 && (
                <button
                  onClick={() => setPollDraft((d) => ({ ...d, options: [...d.options, ""] }))}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-blue-500/30 bg-blue-600/10 px-3 py-1.5 text-[11px] font-bold text-blue-300 transition hover:bg-blue-600/20"
                >
                  <Plus size={14} /> Add option
                </button>
              )}
              <div className="ml-auto flex items-center gap-3">
                {pollError && <span className="text-[11px] font-semibold text-red-400">{pollError}</span>}
                <button
                  onClick={startPoll}
                  disabled={!pollValid}
                  className="btn-primary px-4 py-1.5 text-[11.5px] font-bold"
                >
                  <BarChart3 size={14} /> Publish poll
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Floating Studio Composer Box */}
        <div
          className={`flex items-end gap-1.5 rounded-2xl border bg-panel/95 p-2 shadow-2xl backdrop-blur-xl transition-all duration-200 ${
            disabled
              ? "border-amber-500/40 bg-raised/50"
              : "border-line/80 focus-within:border-blue-500/70 focus-within:ring-4 focus-within:ring-blue-500/15 focus-within:shadow-[0_0_25px_-4px_rgba(59,130,246,0.35)]"
          }`}
        >
          <input ref={fileRef} type="file" accept={ACCEPT_ATTR} className="hidden" onChange={onPickFile} />

          {/* Attach file button */}
          <button
            onClick={() => fileRef.current?.click()}
            title="Attach a file (images, PDF, txt, md, zip)"
            aria-label="Attach a file"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-muted transition hover:bg-hover hover:text-blue-400 active:scale-95"
          >
            <Paperclip size={18} strokeWidth={2} />
          </button>

          {/* Poll button */}
          <button
            onClick={() => setPollDraft((d) => (d ? null : { question: "", options: ["", ""] }))}
            title="Create live poll"
            aria-label="Create a poll"
            aria-expanded={!!pollDraft}
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl transition active:scale-95 ${
              pollDraft ? "bg-blue-600/20 text-blue-400" : "text-muted hover:bg-hover hover:text-blue-400"
            }`}
          >
            <BarChart3 size={18} strokeWidth={2} />
          </button>

          {/* Text input area */}
          <textarea
            ref={taRef}
            rows={1}
            value={value}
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
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            placeholder={disabled ? "Reconnecting to network…" : "Type a message… (Enter to send, Shift+Enter for new line)"}
            aria-disabled={disabled}
            aria-label="Write a message"
            className="max-h-[140px] min-h-[36px] min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-[14px] leading-5 text-ink outline-none placeholder:text-muted/60"
          />

          {/* Remaining character counter */}
          {remaining <= 200 && (
            <span
              title={`${remaining} characters left`}
              aria-live="polite"
              className={`shrink-0 pb-2 pr-1 text-[10px] font-bold tabular-nums ${
                remaining <= 20 ? "text-red-400" : remaining <= 100 ? "text-amber-400" : "text-blue-400"
              }`}
            >
              {remaining}
            </span>
          )}

          {/* Emoji button */}
          <button
            onClick={() => setShowEmoji((s) => !s)}
            title="Insert emoji"
            aria-label="Add emoji"
            aria-expanded={showEmoji}
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl transition active:scale-95 ${
              showEmoji ? "bg-blue-600/20 text-blue-400" : "text-muted hover:bg-hover hover:text-blue-400"
            }`}
          >
            <SmilePlus size={18} strokeWidth={2} />
          </button>

          {/* Send button */}
          <button
            onClick={() => send()}
            disabled={!canSend}
            title={disabled ? "Reconnecting to send..." : "Send message"}
            aria-label="Send message"
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl transition-all duration-200 active:scale-95 ${
              canSend
                ? "bg-gradient-to-r from-blue-600 to-blue-700 text-white shadow-lg shadow-blue-500/40 hover:scale-105 hover:from-blue-500 hover:to-blue-600"
                : "cursor-not-allowed bg-raised text-muted/40"
            }`}
          >
            {uploading ? <Loader2 size={18} className="animate-spin" /> : <SendHorizonal size={18} strokeWidth={2.2} />}
          </button>
        </div>
      </div>
    </div>
  );
});
