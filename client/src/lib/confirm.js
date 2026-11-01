// Promise-based confirm dialog — same pattern as lib/toast.js (custom event +
// mounted component), so any component can await an answer without threading
// state through the tree. One dialog at a time; a queued call supersedes the
// pending one and resolves it as declined.

let pendingResolve = null;

export function confirmDialog({
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
} = {}) {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (pendingResolve) {
    pendingResolve(false); // supersede anything still open
    pendingResolve = null;
  }
  return new Promise((resolve) => {
    pendingResolve = resolve;
    window.dispatchEvent(
      new CustomEvent("hearth:confirm", { detail: { title, message, confirmLabel, cancelLabel, danger, resolve } })
    );
  });
}
