import { forwardRef, lazy, Suspense, useEffect, useImperativeHandle, useRef, useState } from "react";
// emoji-picker-react is ~200kB and only appears once someone opens the
// picker, so it's split out of the initial bundle and fetched on first open
const EmojiPicker = lazy(() => import("emoji-picker-react"));
import { SendHorizonal, SmilePlus, Paperclip, X, Loader2, FileText, BarChart3, Plus } from "lucide-react";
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

// Per-conversation composer drafts, keyed by channelId. Module-level so a
// draft survives switching chats (and even a remount of the composer).
// Cleared automatically when its message is sent.
const drafts = new Map();

// The sidebar reads this to flag conversations with unsent text ("Draft").
// Only stashed drafts are visible here — the text in the chat you're
// currently typing in is already on screen, no badge needed.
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
  const [mention, setMention] = useState(null); // active "@prefix" before the caret
  const [mentionIdx, setMentionIdx] = useState(0);
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [fileError, setFileError] = useState("");
  const [uploading, setUploading] = useState(false);
  // poll composer: null = closed. options always keeps ≥2 slots (max 6).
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

  // keep the latest text reachable from the effect cleanup below
  const valueRef = useRef("");
  valueRef.current = value;

  useEffect(() => {
    // restore this conversation's saved draft (if any), else start blank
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
      // stash the draft for the conversation we're leaving (this cleanup
      // also fires on unmount, so the draft survives a full remount too)
      if (valueRef.current.trim()) drafts.set(channelId, valueRef.current);
      else drafts.delete(channelId);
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

  async function send(poll = null) {
    const text = value.trim();
    if ((!text && !file && !poll) || !socket || !channelId || uploading) return;
    // offline: keep everything on screen (the draft survives), just say why
    // it isn't leaving instead of failing silently on Enter
    if (disabled) {
      toast("You're offline — this sends the moment you reconnect.", "info");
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
      // provisional poll: option ids are temp until the ack brings the real
      // row back (reconcileList swaps the whole message object)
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
    drafts.delete(channelId); // sent — no longer a pending draft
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
        else if (real === undefined) onFailed?.(clientId); // socket down — never attempted
        else onFailed?.(clientId, real?.error); // server rejected it — instant fail
      })
      .catch(() => onFailed?.(clientId));
  }

  const canSend = (value.trim() || file) && !disabled && !uploading;
  const remaining = MAX_MESSAGE_CHARS - value.length;

  // ---- poll composer helpers ----------------------------------------------
  const pollOpts = pollDraft?.options ?? [];
  const pollQuestion = pollDraft?.question ?? "";
  const filledOpts = pollOpts.map((o) => o.trim()).filter(Boolean);
  const pollValid =
    !!pollDraft && pollQuestion.trim().length > 0 && filledOpts.length >= 2;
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
    <div ref={wrapRef} className="relative shrink-0 border-t border-line/60 bg-app/90 px-3 pb-[max(0.65rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur-md sm:px-5 sm:pt-2.5">
      <div className="mx-auto w-full max-w-[800px]">
      {showEmoji && (
        <div className="absolute bottom-[64px] right-3 z-30 overflow-hidden rounded-2xl border border-line bg-panel shadow-float animate-pop-in sm:bottom-[84px]">
          <Suspense
            fallback={
              <div className="grid h-[360px] w-[320px] place-items-center">
                <span className="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-accent" />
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

      {mention && mentionMatches.length > 0 && (
        <div
          className="absolute bottom-[64px] left-3 z-30 w-64 overflow-hidden rounded-xl border border-line bg-panel py-1 shadow-float animate-pop-in sm:bottom-[84px]"
          role="listbox"
          aria-label="Mention someone"
        >
          <p className="px-3 py-1.5 text-[9.5px] font-semibold uppercase tracking-[0.12em] text-muted">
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
                i === mentionIdx ? "bg-accent/15" : "hover:bg-hover"
              }`}
            >
              <Avatar user={u} size={22} />
              <span className="truncate text-[12px] font-medium text-ink">{u.username}</span>
            </button>
          ))}
          <p className="border-t border-line/70 px-3 py-1.5 text-[9px] text-muted">
            ↑↓ to navigate · Enter to insert · Esc to dismiss
          </p>
        </div>
      )}

      {replyTo && (
        <div className="mb-2 flex items-center gap-2 rounded-lg border-l-2 border-accent/60 bg-accent-surface/70 px-2.5 py-1.5 animate-fade-in">
          <div className="min-w-0 flex-1">
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-accent-text">
              Replying to {replyTo.sender?.username ?? "someone"}
            </p>
            <p className="truncate text-[10.5px] text-muted">
              {replyTo.isDeleted ? "Message deleted" : replyTo.content || "Attachment"}
            </p>
          </div>
          <button
            onClick={onClearReply}
            title="Cancel reply"
            aria-label="Cancel reply"
            className="icon-btn-sm shrink-0"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {(file || fileError) && (
        <div className="mb-2">
          {file && (
            <div className="flex items-center gap-2.5 rounded-xl border border-line/70 bg-panel px-2.5 py-2 animate-fade-in">
              {previewUrl ? (
                <img src={previewUrl} alt={file.name} className="h-10 w-10 rounded-lg object-cover" />
              ) : (
                <span className="grid h-10 w-10 place-items-center rounded-lg bg-raised text-muted ring-1 ring-line/70">
                  <FileText size={18} />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12px] font-medium text-ink">{file.name}</span>
                <span className="text-[10px] tabular-nums text-muted">
                  {uploading ? "Uploading…" : formatBytes(file.size)}
                </span>
              </span>
              {uploading ? (
                <Loader2 size={16} className="animate-spin text-muted" />
              ) : (
                <button
                  onClick={clearStaged}
                  title="Remove file"
                  aria-label="Remove file"
                  className="icon-btn-sm"
                >
                  <X size={15} />
                </button>
              )}
            </div>
          )}
          {fileError && (
            <p className="mt-1.5 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-1.5 text-[11px] text-red-300">{fileError}</p>
          )}
        </div>
      )}

      {pollDraft && (
        <div className="mb-2 rounded-[12px] border border-accent/25 bg-accent-surface/50 p-3">
          <div className="flex items-center justify-between">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold text-accent-text">
              <BarChart3 size={14} /> New poll
            </p>
            <button
              onClick={() => setPollDraft(null)}
              title="Cancel poll"
              aria-label="Cancel poll"
              className="icon-btn-sm"
            >
              <X size={15} />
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
            placeholder="Ask something…"
            aria-label="Poll question"
            className="field mt-2"
          />
          <div className="mt-2 space-y-1.5">
            {pollOpts.map((o, i) => (
              <div key={i} className="flex items-center gap-1.5">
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
                  className="field py-1.5"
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
          <div className="mt-2 flex items-center gap-2">
            {pollOpts.length < 6 && (
              <button
                onClick={() => setPollDraft((d) => ({ ...d, options: [...d.options, ""] }))}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[10.5px] font-medium text-accent-text transition hover:bg-accent/10"
              >
                <Plus size={13} /> Add option
              </button>
            )}
            <span className="ml-auto flex items-center gap-2">
              {pollError && <span className="text-[10px] font-medium text-red-400">{pollError}</span>}
              <button
                onClick={startPoll}
                disabled={!pollValid}
                className="btn-primary px-3 py-1.5 text-[11px]"
              >
                <BarChart3 size={13} /> Start poll
              </button>
            </span>
          </div>
        </div>
      )}

      <div
        className={`flex items-end gap-1 rounded-[14px] border bg-panel/95 p-1.5 shadow-[0_8px_26px_-18px_rgb(15_23_42/0.7)] transition sm:p-1.5 ${
          disabled
            ? "border-amber-500/30"
            : "border-line/70 focus-within:border-accent/40 focus-within:ring-2 focus-within:ring-accent/15"
        }`}
      >
        <input ref={fileRef} type="file" accept={ACCEPT_ATTR} className="hidden" onChange={onPickFile} />
        <button
          onClick={() => fileRef.current?.click()}
          title="Attach a file (images, PDF, txt, md, zip · 10 MB)"
          aria-label="Attach a file"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-muted transition hover:bg-hover hover:text-accent-text active:scale-95 disabled:opacity-40 sm:h-8 sm:w-8"
        >
          <Paperclip size={18} />
        </button>
        <button
          onClick={() => setPollDraft((d) => (d ? null : { question: "", options: ["", ""] }))}
          title="Create a poll"
          aria-label="Create a poll"
          aria-expanded={!!pollDraft}
          className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl transition active:scale-95 disabled:opacity-40 sm:h-8 sm:w-8 ${
            pollDraft ? "bg-accent/15 text-accent-text" : "text-muted hover:bg-hover hover:text-ink"
          }`}
        >
          <BarChart3 size={18} />
        </button>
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
          placeholder={disabled ? "You're offline — messages send once you're back…" : "Write a message…"}
          aria-disabled={disabled}
          title="Enter to send · Shift+Enter for a new line"
          aria-label="Write a message"
          className="max-h-[132px] min-h-[33px] min-w-0 flex-1 resize-none bg-transparent px-1.5 py-2 text-[16px] leading-5 text-ink outline-none placeholder:text-muted/70 focus-visible:outline-none sm:px-2 sm:text-[14px]"
        />
        {remaining <= 200 && (
          <span
            title={`${remaining} characters left`}
            aria-live="polite"
            className={`shrink-0 pb-2 pr-0.5 text-[9.5px] tabular-nums ${
              remaining <= 20 ? "font-semibold text-red-400" : remaining <= 100 ? "text-amber-400" : "text-muted/80"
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
          className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl transition active:scale-95 disabled:opacity-40 sm:h-8 sm:w-8 ${
            showEmoji ? "bg-accent/15 text-accent-text" : "text-muted hover:bg-hover hover:text-ink"
          }`}
        >
          <SmilePlus size={18} />
        </button>
        <button
          onClick={() => send()}
          disabled={!canSend}
          title={disabled && (value.trim() || file) ? "You're offline — reconnecting to send" : "Send"}
          aria-label={disabled && (value.trim() || file) ? "Send message when back online" : "Send message"}
          className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl transition active:scale-95 sm:h-9 sm:w-9 ${
            canSend
              ? "message-bubble--mine text-white shadow-md shadow-accent/20 hover:brightness-110"
              : "cursor-not-allowed bg-ink/[0.055] text-muted"
          }`}
        >
          {uploading ? <Loader2 size={18} className="animate-spin" /> : <SendHorizonal size={18} />}
        </button>
      </div>
      </div>
    </div>
  );
});
