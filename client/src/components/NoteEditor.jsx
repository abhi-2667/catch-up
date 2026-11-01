import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Smile, Trash2, X } from "lucide-react";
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

// Instagram-style note composer. This is intentionally NOT a settings screen:
// tapping your own note opens this small modal, you type one short line, and
// Share puts it above your avatar in the Notes rail.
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
    <div className="fixed inset-0 z-[95] grid animate-fade-in place-items-center p-4" role="dialog" aria-modal="true" aria-label="Edit note">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div ref={dialogRef} className="relative w-full max-w-[360px] overflow-visible rounded-2xl border border-line bg-shell shadow-float">
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <button onClick={onClose} aria-label="Close note editor" className="icon-btn-sm -ml-1">
            <X size={17} />
          </button>
          <h2 className="text-[13px] font-semibold text-ink">Your note</h2>
          <button
            onClick={save}
            disabled={busy || !preview}
            className="btn-primary px-3 py-1.5 text-[11px]"
          >
            {busy ? "Saving…" : existing ? "Done" : "Share"}
          </button>
        </div>

        <div className="px-5 pb-5">
          <div className="flex flex-col items-center gap-2 pt-1">
            <div
              className={`relative flex min-h-[42px] w-[190px] items-center justify-center rounded-2xl px-3 py-2 text-center text-[12px] font-medium leading-snug ${
                preview
                  ? "bg-accent-surface text-ink ring-1 ring-accent/25"
                  : "border border-dashed border-line text-muted"
              }`}
            >
              <span className="break-words">{preview || "Leave a note"}</span>
              <span
                aria-hidden
                className={`absolute -bottom-1 left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 rounded-[2px] ${
                  preview ? "bg-accent-surface" : "bg-shell"
                }`}
              />
            </div>
            <Avatar user={user} size={54} ringClass="ring-2 ring-accent/30 ring-offset-2 ring-offset-shell" />
            <span className="text-[10.5px] font-semibold text-ink/70">Your note</span>
          </div>

          <div className="mt-4 flex items-center gap-2 rounded-xl border border-line/70 bg-raised/50 p-1.5 focus-within:border-accent/40 focus-within:ring-4 focus-within:ring-accent/10">
            <div className="relative">
              <button
                type="button"
                onClick={() => setPickerOpen((o) => !o)}
                aria-label="Pick a note emoji"
                className="grid h-8 w-8 place-items-center rounded-lg bg-panel text-[16px] shadow-sm ring-1 ring-line/70 transition hover:bg-hover"
              >
                {emoji || <Smile size={16} className="text-muted" />}
              </button>
              {pickerOpen && (
                <div className="absolute bottom-11 left-0 z-30 overflow-hidden rounded-xl border border-line bg-panel shadow-float">
                  <Suspense
                    fallback={
                      <div className="grid h-[320px] w-[300px] place-items-center bg-panel">
                        <span className="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-accent" />
                      </div>
                    }
                  >
                    <EmojiPicker
                      width={300}
                      height={320}
                      lazyLoadEmojis
                      skinTonesDisabled
                      previewConfig={{ showPreview: false }}
                      onEmojiClick={(d) => {
                        setEmoji(d.emoji);
                        setPickerOpen(false);
                      }}
                    />
                  </Suspense>
                </div>
              )}
            </div>
            <input
              ref={inputRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={NOTE_TEXT_MAX}
              placeholder="Leave a note…"
              className="h-8 min-w-0 flex-1 bg-transparent px-1 text-[12px] text-ink outline-none placeholder:text-muted/70"
            />
            <span
              className={`w-6 shrink-0 pr-1 text-right text-[10px] tabular-nums ${
                remaining <= 3 ? "font-semibold text-amber-400" : "text-muted"
              }`}
            >
              {remaining}
            </span>
          </div>

          <div className="mt-3 flex items-center justify-between gap-3">
            <label htmlFor="note-clear" className="text-[10.5px] text-muted">
              Clear after
            </label>
            <select
              id="note-clear"
              value={preset}
              onChange={(e) => setPreset(e.target.value)}
              className="rounded-lg border border-line/80 bg-raised px-2 py-1.5 text-[10.5px] text-ink outline-none transition focus:border-accent/50 focus:ring-4 focus:ring-accent/10"
            >
              {CLEAR_CHOICES.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          {existing && (
            <button
              type="button"
              onClick={clear}
              disabled={busy}
              className="mt-4 inline-flex items-center gap-1.5 text-[10.5px] font-medium text-muted transition hover:text-red-400 disabled:opacity-40"
            >
              <Trash2 size={13} /> Remove note
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
