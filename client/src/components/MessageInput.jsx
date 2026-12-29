import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { SendHorizontal, Paperclip, X, Loader2, FileText, BarChart3, Plus, Trash2 } from "lucide-react";
import { makeClientId } from "../emitAck.js";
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
const draftListeners = new Set();

function subscribeDrafts(listener) {
  draftListeners.add(listener);
  return () => draftListeners.delete(listener);
}

function updateDraft(key, text) {
  if (text) drafts.set(key, { text });
  else drafts.delete(key);
  for (const listener of draftListeners) listener();
}

export function getDraft(channelId, userId) {
  const t = drafts.get(JSON.stringify([userId, channelId]))?.text;
  return typeof t === "string" && t.trim() ? t : "";
}

export function formatBytes(n) {
  if (!Number.isFinite(n)) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export default forwardRef(function MessageInput(
  { socket, channelId, meId, members = [], placeholder = "Write a message…", onSent, onQueue, offline, replyTo = null, onClearReply },
  ref
) {
  const draftKey = JSON.stringify([meId, channelId]);
  const value = useSyncExternalStore(subscribeDrafts, () => drafts.get(draftKey)?.text ?? "");
  const [mention, setMention] = useState(null);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [fileError, setFileError] = useState("");
  const [saving, setSaving] = useState(false);
  const [pollOpen, setPollOpen] = useState(false);
  const [pollQuestion, setPollQuestion] = useState("");
  const [pollOptions, setPollOptions] = useState(["", ""]);
  const queueRequest = useRef(null);
  const typingTimer = useRef(null);
  const typingOn = useRef(false);
  const fileRef = useRef(null);
  const taRef = useRef(null);
  const pollQuestionRef = useRef(null);

  useLayoutEffect(() => {
    return () => {
      queueRequest.current = null;
    };
  }, [draftKey]);

  useEffect(() => {
    requestAnimationFrame(() => {
      if (taRef.current) {
        autoresize(taRef.current);
        if (window.matchMedia("(pointer: fine)").matches) taRef.current.focus();
      }
    });
    return () => {
      if (socket && channelId && typingOn.current) socket.emit("typing_stop", { channelId });
      clearTimeout(typingTimer.current);
    };
  }, [draftKey, channelId]);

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

  function closePoll() {
    setPollOpen(false);
    setPollQuestion("");
    setPollOptions(["", ""]);
  }

  function autoresize(el) {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 140) + "px";
  }

  function stageFile(f) {
    if (!f || queueRequest.current) return;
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

  useImperativeHandle(ref, () => ({ stageFile, focus: () => taRef.current?.focus() }));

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
    if (!socket?.connected || !channelId) return;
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
    updateDraft(draftKey, next);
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

  function pollDraft() {
    const question = pollQuestion.trim();
    if (!question) return { error: "Add a question for the poll." };
    const options = pollOptions.map((option) => option.trim()).filter(Boolean);
    if (options.length < 2) return { error: "Add at least 2 poll options." };
    if (options.length > 10) return { error: "A poll can have at most 10 options." };
    if (new Set(options.map((option) => option.toLowerCase())).size !== options.length) {
      return { error: "Poll options must be different." };
    }
    return { poll: { question, options } };
  }

  useEffect(() => {
    if (pollOpen) requestAnimationFrame(() => pollQuestionRef.current?.focus());
  }, [pollOpen]);

  async function send() {
    const text = value.trim();
    const draftPoll = pollOpen ? pollDraft() : null;
    if (draftPoll?.error) return;
    const poll = draftPoll?.poll;
    if ((!text && !file && !poll) || !channelId || queueRequest.current || saving) return;
    const request = Symbol("queued draft");
    const caption = drafts.get(draftKey);
    queueRequest.current = request;
    setSaving(true);
    setFileError("");
    try {
      await onQueue({
        clientId: makeClientId(),
        channelId,
        content: text,
        replyTo: replyTo ? {
          id: replyTo.id, content: replyTo.content, isDeleted: replyTo.isDeleted, sender: replyTo.sender,
          ...(replyTo.poll ? { poll: { question: replyTo.poll.question } } : {}),
          ...(replyTo.attachment ? { attachment: { name: replyTo.attachment.name } } : {}),
        } : undefined,
        createdAt: new Date().toISOString(),
        ...(poll ? { poll } : {}),
      }, file);
    } catch {
      if (queueRequest.current === request) {
        queueRequest.current = null;
        setSaving(false);
        setFileError("Couldn’t save this message on your device. Your draft is still here.");
      }
      return;
    }
    if (queueRequest.current !== request) return;
    queueRequest.current = null;
    setSaving(false);
    if (drafts.get(draftKey) === caption) updateDraft(draftKey, "");
    if (typingOn.current) {
      typingOn.current = false;
      socket?.emit("typing_stop", { channelId });
    }
    clearTimeout(typingTimer.current);
    setMention(null);
    if (poll) closePoll();
    clearStaged();
    onClearReply?.();
    if (taRef.current) taRef.current.style.height = "auto";
    onSent?.();
  }

  const pollDraftState = pollOpen ? pollDraft() : null;
  const pollIssue = pollOpen && (pollQuestion.trim() || pollOptions.some((option) => option.trim()))
    ? pollDraftState?.error ?? ""
    : "";
  const canSend = !saving && (pollOpen ? !!pollDraftState?.poll : (!!value.trim() || !!file));
  const remaining = MAX_MESSAGE_CHARS - value.length;

  return (
    <div
      className="relative shrink-0 border-t border-line bg-app px-3 pb-[max(0.85rem,env(safe-area-inset-bottom))] pt-2.5 sm:px-6"
    >
      <div className="mx-auto thread-width w-full">
        {/* Mention autocomplete dropdown */}
        {mention && mentionMatches.length > 0 && (
          <div
            className="menu absolute bottom-full mb-1 left-3 z-40 w-72 animate-pop-in sm:left-6"
            role="listbox"
            aria-label="Mention someone"
          >
            <p className="eyebrow px-2.5 pb-1 pt-1.5">Mention</p>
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
                className={`menu-item gap-2.5 ${i === mentionIdx ? "bg-accent-surface text-accent-text" : ""}`}
              >
                <Avatar user={u} size={22} />
                <span className="truncate">{u.username}</span>
              </button>
            ))}
          </div>
        )}

        {/* Replying banner */}
        {replyTo && (
          <div className="mb-1.5 flex items-center gap-3 rounded-lg border border-line border-l-2 border-l-accent bg-panel/70 px-3 py-1.5 animate-fade-in">
            <div className="min-w-0 flex-1">
              <p className="eyebrow text-accent-text">Replying to {replyTo.sender?.username ?? "someone"}</p>
              <p className="mt-0.5 truncate text-[11.5px] text-muted">
                {replyTo.isDeleted ? "Deleted message" : replyTo.content || (replyTo.poll ? "📊 " + replyTo.poll.question : "") || (replyTo.attachment ? "📎 " + replyTo.attachment.name : "Attachment")}
              </p>
            </div>
            <button onClick={onClearReply} title="Cancel reply" aria-label="Cancel reply" className="icon-btn-sm">
              <X size={15} />
            </button>
          </div>
        )}

        {/* Poll builder */}
        {pollOpen && (
          <div className="mb-1.5 rounded-lg border border-line bg-panel px-3 py-2.5 animate-fade-in" aria-label="Poll builder">
            <div className="flex items-center gap-2">
              <BarChart3 size={15} className="text-accent-text" aria-hidden="true" />
              <p className="flex-1 text-xs font-semibold text-ink">Create poll</p>
              <button type="button" onClick={closePoll} disabled={saving} aria-label="Cancel poll" title="Cancel poll" className="icon-btn-sm">
                <X size={14} />
              </button>
            </div>
            <label className="mt-2 grid gap-1 text-[11px] font-medium text-muted">Poll question
              <input
                ref={pollQuestionRef}
                value={pollQuestion}
                maxLength={200}
                disabled={saving}
                onChange={(event) => setPollQuestion(event.target.value)}
                placeholder="Ask a question"
                aria-label="Poll question"
                className="field py-1.5 text-[13px]"
              />
            </label>
            <div className="mt-2 space-y-1.5">
              {pollOptions.map((option, index) => (
                <div key={index} className="flex items-center gap-1.5">
                  <input
                    value={option}
                    maxLength={100}
                    disabled={saving}
                    onChange={(event) => setPollOptions((previous) => previous.map((item, i) => (i === index ? event.target.value : item)))}
                    placeholder={`Option ${index + 1}`}
                    aria-label={`Poll option ${index + 1}`}
                    className="field min-w-0 flex-1 py-1.5 text-[13px]"
                  />
                  {pollOptions.length > 2 && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setPollOptions((previous) => previous.filter((_, i) => i !== index))}
                      aria-label={`Remove poll option ${index + 1}`}
                      title="Remove option"
                      className="icon-btn-sm"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={saving || pollOptions.length >= 10}
                onClick={() => setPollOptions((previous) => [...previous, ""])}
                className="btn-quiet min-h-8 px-2 text-xs text-accent-text"
              >
                <Plus size={14} aria-hidden="true" /> Add option
              </button>
              <button
                type="button"
                disabled={saving || !pollDraftState?.poll}
                onClick={() => send()}
                className="btn-primary min-h-8 px-3 text-xs"
              >
                {saving ? "Sending…" : "Send poll"}
              </button>
            </div>
            {pollIssue ? (
              <p role="alert" className="mt-1.5 text-[11.5px] font-medium text-danger">{pollIssue}</p>
            ) : (
              <p className="mt-1.5 text-[11px] text-muted">Add a question and at least two different options. Your message box text becomes the caption.</p>
            )}
          </div>
        )}

        {/* Attached file preview */}
        {(file || fileError) && (
          <div className="mb-1.5">
            {file && (
              <div className="flex items-center gap-3 rounded-lg border border-line bg-panel px-3 py-2 animate-fade-in">
                {previewUrl ? (
                  <img src={previewUrl} alt={file.name} className="h-10 w-10 rounded-md object-cover ring-1 ring-line" />
                ) : (
                  <span className="grid h-10 w-10 place-items-center rounded-md bg-accent-surface text-accent-text">
                    <FileText size={18} />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-semibold text-ink">{file.name}</span>
                  <span className="font-mono text-[9.5px] text-muted">
                    {saving ? "Saving…" : formatBytes(file.size)}
                  </span>
                </div>
                {saving ? (
                  <Loader2 size={16} className="animate-spin text-accent-text" />
                ) : (
                  <button onClick={clearStaged} title="Remove file" aria-label="Remove file" className="icon-btn-sm">
                    <X size={15} />
                  </button>
                )}
              </div>
            )}
            {fileError && (
              <p className="mt-1.5 rounded-md border border-danger/30 bg-danger/[0.07] px-3 py-1.5 text-[11.5px] font-medium text-danger">
                {fileError}
              </p>
            )}
          </div>
        )}

        {/* Composer card */}
        <div
          className={`flex items-end gap-1.5 rounded-xl border bg-panel p-1.5 transition-[border-color,box-shadow] ${
            offline
              ? "border-warn/40"
              : "border-line focus-within:border-accent/60 focus-within:ring-[3px] focus-within:ring-accent/10"
          }`}
        >
          <input ref={fileRef} type="file" accept={ACCEPT_ATTR} className="hidden" onChange={onPickFile} />
          <button type="button"
            onClick={() => (pollOpen ? closePoll() : setPollOpen(true))}
            disabled={saving}
            title={pollOpen ? "Cancel poll" : "Create poll"}
            aria-label="Create poll"
            aria-pressed={pollOpen}
            className={`icon-btn ${pollOpen ? "bg-accent-surface text-accent-text" : ""}`}>
            <BarChart3 size={18} aria-hidden="true" />
          </button>
          <button type="button"
            onClick={() => fileRef.current?.click()}
            disabled={saving}
            title="Attach a file" aria-label="Attach a file" className="icon-btn">
            <Paperclip size={18} aria-hidden="true" />
          </button>

          <textarea
            ref={taRef}
            rows={1}
            value={value}
            readOnly={saving}
            maxLength={MAX_MESSAGE_CHARS}
            onChange={(e) => {
              updateDraft(draftKey, e.target.value);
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
            placeholder={placeholder}
            aria-label="Write a message"
            className="max-h-[140px] min-h-9 w-full min-w-0 resize-none bg-transparent px-1.5 py-2 text-[15px] leading-[1.5] text-ink outline-none placeholder:text-muted/55 focus-visible:outline-none focus-visible:ring-0"
          />

          <div className="flex shrink-0 items-center gap-1.5">
            {remaining <= 200 && (
              <span
                title={`${remaining} characters left`}
                aria-live="polite"
                className={`font-mono text-[9.5px] tabular-nums ${
                  remaining <= 20 ? "text-danger" : remaining <= 100 ? "text-warn" : "text-muted"
                }`}
              >
                {remaining}
              </span>
            )}
            <button
              onClick={() => send()}
              disabled={!canSend}
              title={offline ? "Queue message" : "Send message"}
              aria-label="Send message"
              className={`grid size-9 shrink-0 place-items-center rounded-md transition-all duration-150 ${
                canSend
                  ? "bg-accent text-on-accent hover:bg-accent-hover active:scale-95"
                  : "cursor-not-allowed bg-raised text-muted/45"
              }`}
            >
              {saving ? <Loader2 size={16} className="animate-spin" /> : <SendHorizontal size={16} strokeWidth={2.1} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
