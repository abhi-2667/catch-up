// Note helpers (formerly "status") shared by the Notes rail and the note
// editor. A note counts only while it has content and its optional
// clear-deadline is still in the future (the server also clears it lazily on
// next fetch — this keeps stale clients from showing an expired one
// meanwhile).
//
// The wire/DB fields are still named statusEmoji / statusText / statusClearAt
// (renaming those would need a schema migration); this module is the
// user-facing vocabulary.

// Keep notes short enough that the whole note fits in the two-line speech
// bubble above an avatar. The server enforces the same limit.
export const NOTE_TEXT_MAX = 22;

export function activeNote(userLike) {
  if (!userLike) return null;
  const { statusEmoji, statusText, statusClearAt } = userLike;
  if (!statusEmoji && !statusText) return null;
  if (statusClearAt && new Date(statusClearAt).getTime() <= Date.now()) return null;
  return { emoji: statusEmoji || "", text: statusText || "" };
}

// "☕ Coffee break" — or "" when there's no active note.
export function formatNote(userLike) {
  const n = activeNote(userLike);
  if (!n) return "";
  return [n.emoji, n.text].filter(Boolean).join(" ");
}

// "Clear after" choices for composing a note. `ms: null` means never;
// "today" is computed at save time as end-of-local-day.
export const CLEAR_CHOICES = [
  { key: "never", label: "Don't clear", ms: null },
  { key: "30m", label: "30 minutes", ms: 30 * 60 * 1000 },
  { key: "1h", label: "1 hour", ms: 60 * 60 * 1000 },
  { key: "4h", label: "4 hours", ms: 4 * 60 * 60 * 1000 },
  { key: "today", label: "End of today", ms: "today" },
];

export function endOfToday() {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
}

// Turn a "clear after" preset into the deadline to save (null = never).
export function resolveClearAt(preset) {
  const choice = CLEAR_CHOICES.find((c) => c.key === preset) ?? CLEAR_CHOICES[0];
  return choice.ms === null ? null : choice.ms === "today" ? endOfToday() : new Date(Date.now() + choice.ms);
}

// Which preset best matches a saved clear-deadline (for reopening the form).
export function presetFor(clearAt) {
  if (!clearAt) return "never";
  const target = new Date(clearAt).getTime();
  if (Number.isNaN(target)) return "never";
  if (target >= endOfToday().getTime() - 1000) return "today";
  const diff = target - Date.now();
  let best = "never";
  let bestGap = Infinity;
  for (const c of CLEAR_CHOICES) {
    if (typeof c.ms !== "number") continue;
    const gap = Math.abs(c.ms - diff);
    if (gap < bestGap) {
      bestGap = gap;
      best = c.key;
    }
  }
  return best;
}

// Human description of a saved clear-deadline: "Clears after 1 hour" / "".
export function clearAtLabel(clearAt) {
  const key = presetFor(clearAt);
  const choice = CLEAR_CHOICES.find((c) => c.key === key);
  if (!choice || choice.ms === null) return "";
  return choice.ms === "today" ? "Clears at the end of today" : `Clears after ${choice.label.toLowerCase()}`;
}
