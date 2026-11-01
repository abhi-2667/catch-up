import { StickyNote } from "lucide-react";
import { activeNote } from "../lib/note.js";

// Sticky-note-styled pill for a user's note (formerly "status").
// Renders nothing when there's no active note. Pass `onClick` to make it
// editable (used for "your note" surfaces).
export default function NoteChip({ user, onClick, size = "sm", className = "", title }) {
  const note = activeNote(user);
  if (!note) return null;

  const dims =
    size === "lg"
      ? { gap: "gap-1.5", px: "px-2.5", py: "py-1", text: "text-[13px]", ico: 14 }
      : { gap: "gap-1", px: "px-1.5", py: "py-0.5", text: "text-[11px]", ico: 11 };

  const Cmp = onClick ? "button" : "span";

  return (
    <Cmp
      onClick={onClick}
      title={title ?? (onClick ? "Edit your note" : note.text || "Note")}
      className={`inline-flex max-w-full ${dims.gap} ${dims.px} ${dims.py} ${dims.text} items-center rounded-full bg-amber-50 font-medium text-amber-800 ring-1 ring-amber-200/70 transition hover:bg-amber-100 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/25 dark:hover:bg-amber-500/20 ${onClick ? "active:scale-[0.98]" : ""} ${className}`}
    >
      {note.emoji ? (
        <span className="shrink-0 leading-none">{note.emoji}</span>
      ) : (
        <StickyNote size={dims.ico} className="shrink-0 opacity-70" />
      )}
      <span className="truncate">{note.text || "Note"}</span>
    </Cmp>
  );
}
