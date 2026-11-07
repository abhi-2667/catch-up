import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Smile, Trash2, X, Sparkles } from "lucide-react";
import { useAuth } from "../context/AuthContext.jsx";
import { api } from "../api.js";
import { toast } from "../lib/toast.js";
import { useFocusTrap } from "../lib/focusTrap.js";
import {
  activeNote,
  CLEAR_CHOICES,
  NOTE_TEXT_MAX,
  presetFor,
  resolveClearAt,
} from "../lib/note.js";
import Avatar from "./Avatar.jsx";

const EmojiPicker = lazy(() => import("emoji-picker-react"));

export default function NoteEditor({ onClose }) {
  const { user, refreshUser } = useAuth();
  const existing = activeNote(user);
  const [emoji, setEmoji] = useState(user?.statusEmoji ?? "");
  const [text, setText] = useState((user?.statusText ?? "").slice(0, NOTE_TEXT_MAX));
  const [preset, setPreset] = useState(() => presetFor(user?.statusClearAt));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  const dialogRef = useRef(null);
  useFocusTrap(dialogRef, true);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const preview = [emoji.trim(), text.trim()].filter(Boolean).join(" ");
  const remaining = NOTE_TEXT_MAX - text.length;

  async function save() {
    const e = emoji.trim();
    const t = text.trim();
    if (!e && !t) return;
    setBusy(true);
    try {
      await api.updateMe({
        statusEmoji: e.slice(0, 16),
        statusText: t.slice(0, NOTE_TEXT_MAX),
        statusClearAt: resolveClearAt(preset),
      });
      await refreshUser();
      toast(existing ? "Note updated" : "Note shared", "success");
      onClose();
    } catch (err) {
      toast(err.message || "Couldn't update your note", "error");
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    setBusy(true);
    try {
      await api.updateMe({ statusEmoji: "", statusText: "", statusClearAt: null });
      await refreshUser();
      toast("Note removed", "success");
      onClose();
    } catch (err) {
      toast(err.message || "Couldn't remove your note", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[95] grid animate-fade-in place-items-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Edit note"
    >
      <div className="absolute inset-0 bg-black/75 backdrop-blur-md" onClick={onClose} />
      <div
        ref={dialogRef}
        className="frosted-card relative w-full max-w-[380px] overflow-visible rounded-[26px] border border-blue-500/25 p-5 shadow-2xl animate-pop-in"
      >
        <div className="flex items-center justify-between border-b border-line/70 pb-3">
          <button onClick={onClose} aria-label="Close note editor" className="icon-btn-sm">
            <X size={17} />
          </button>
          <h2 className="flex items-center gap-1.5 text-[14px] font-bold text-ink">
            <Sparkles size={14} className="text-blue-400" /> Daily Note
          </h2>
          <button
            onClick={save}
            disabled={busy || !preview}
            className="btn-primary px-3.5 py-1.5 text-[11.5px] font-bold"
          >
            {busy ? "Saving…" : existing ? "Done" : "Share"}
          </button>
        </div>

        {/* Live Note preview on your Avatar */}
        <div className="my-5 flex flex-col items-center gap-2">
          <div
            className={`relative flex min-h-[40px] max-w-[220px] items-center justify-center rounded-2xl border px-3.5 py-1.5 text-center text-[12px] font-semibold tracking-tight shadow-md transition-all ${
              preview
                ? "border-blue-500/40 bg-gradient-to-br from-blue-900/40 to-blue-950/80 text-white"
                : "border-dashed border-line/80 bg-raised/40 text-muted"
            }`}
          >
            <span className="line-clamp-2 break-words">{preview || "Share what you're thinking…"}</span>
            <span
              aria-hidden
              className={`absolute -bottom-[4px] left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 rounded-[2px] ${
                preview ? "bg-blue-950/80 border-r border-b border-blue-500/40" : "bg-raised/40"
              }`}
            />
          </div>
          <Avatar user={user} size={58} ringClass="ring-2 ring-blue-500/40 ring-offset-2 ring-offset-shell" />
          <p className="text-[12px] font-bold text-white">@{user?.username}</p>
        </div>

        {/* Inputs */}
        <div className="space-y-3">
          <div className="flex items-center gap-2 rounded-xl border border-line/80 bg-shell px-3 py-1.5 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/20">
            <button
              type="button"
              onClick={() => setPickerOpen((o) => !o)}
              title="Add emoji"
              aria-label="Add emoji"
              className="text-lg hover:scale-110 active:scale-95 transition"
            >
              {emoji || <Smile size={18} className="text-blue-400" />}
            </button>
            <input
              ref={inputRef}
              value={text}
              maxLength={NOTE_TEXT_MAX}
              onChange={(e) => setText(e.target.value)}
              placeholder="What's on your mind? (60 chars max)"
              className="h-9 w-full bg-transparent text-[13px] text-white outline-none placeholder:text-muted/60"
            />
            {remaining <= 20 && (
              <span className="text-[10px] font-bold tabular-nums text-blue-300">{remaining}</span>
            )}
          </div>

          {pickerOpen && (
            <div className="relative z-50">
              <div className="fixed inset-0" onClick={() => setPickerOpen(false)} />
              <div className="absolute left-0 top-1 overflow-hidden rounded-2xl border border-blue-500/30 shadow-2xl animate-pop-in">
                <Suspense fallback={<div className="h-40 w-60 bg-panel grid place-items-center text-xs">Loading…</div>}>
                  <EmojiPicker
                    height={320}
                    width={300}
                    previewConfig={{ showPreview: false }}
                    onEmojiClick={(d) => {
                      setEmoji(d.emoji);
                      setPickerOpen(false);
                    }}
                  />
                </Suspense>
              </div>
            </div>
          )}

          {/* Duration Presets */}
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-blue-400 mb-1.5">
              Keep note active for
            </p>
            <div className="grid grid-cols-4 gap-1 rounded-xl border border-line/70 bg-shell p-1">
              {CLEAR_CHOICES.map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setPreset(val)}
                  className={`rounded-lg py-1.5 text-[11px] font-semibold transition ${
                    preset === val
                      ? "bg-blue-600 text-white shadow-sm"
                      : "text-muted hover:bg-hover hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {existing && (
            <button
              type="button"
              onClick={clear}
              disabled={busy}
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-red-500/25 bg-red-950/20 py-2 text-[11px] font-bold text-red-400 transition hover:bg-red-900/30"
            >
              <Trash2 size={13} /> Delete Note
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
