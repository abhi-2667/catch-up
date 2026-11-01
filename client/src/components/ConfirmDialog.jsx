import { useEffect, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";

// Renders the one open confirmation dialog (fed by confirmDialog() in
// lib/confirm.js). Focus starts on the confirm button, Tab cycles inside the
// dialog, Esc / backdrop click decline, and confirm resolves the awaiting call.
export default function ConfirmDialog() {
  const [item, setItem] = useState(null);
  const resolveRef = useRef(null);
  const confirmBtnRef = useRef(null);
  const dialogRef = useRef(null);

  function answer(v) {
    const r = resolveRef.current;
    resolveRef.current = null;
    setItem(null);
    r?.(v);
  }

  // superseded → decline the old dialog so no await hangs
  useEffect(() => {
    function onAsk(e) {
      const r = resolveRef.current;
      resolveRef.current = null;
      r?.(false);
      resolveRef.current = e.detail.resolve;
      setItem(e.detail);
    }
    window.addEventListener("hearth:confirm", onAsk);
    return () => {
      window.removeEventListener("hearth:confirm", onAsk);
      // unmounted with a dialog open → decline it
      const r = resolveRef.current;
      resolveRef.current = null;
      r?.(false);
    };
  }, []);

  useEffect(() => {
    if (!item) return;
    requestAnimationFrame(() => confirmBtnRef.current?.focus());
    function onKey(e) {
      if (e.key === "Escape") {
        e.stopPropagation();
        answerRef.current(false);
      } else if (e.key === "Tab") {
        const focusables = dialogRef.current ? [...dialogRef.current.querySelectorAll("button")] : [];
        if (!focusables.length) return;
        const i = focusables.indexOf(document.activeElement);
        e.preventDefault();
        focusables[(i + (e.shiftKey ? -1 : 1) + focusables.length) % focusables.length]?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [item]);

  // stable so the keydown effect above never reads a stale callback
  const answerRef = useRef(answer);
  answerRef.current = answer;

  if (!item) return null;

  return (
    <div
      className="fixed inset-0 z-[110] grid animate-fade-in place-items-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={() => answer(false)}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-message"
        className="w-full max-w-[360px] rounded-[18px] border border-line bg-shell p-5 shadow-float animate-pop-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${
              item.danger
                ? "bg-red-500/10 text-red-400 ring-1 ring-red-500/20"
                : "bg-accent/10 text-accent-text ring-1 ring-accent/20"
            }`}
          >
            <TriangleAlert size={17} />
          </span>
          <div className="min-w-0 flex-1">
            <h3 id="confirm-title" className="text-[13.5px] font-semibold tracking-tight text-ink">
              {item.title}
            </h3>
            {item.message && (
              <p id="confirm-message" className="mt-1 text-[12px] leading-relaxed text-muted">
                {item.message}
              </p>
            )}
          </div>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={() => answer(false)} className="btn-ghost px-3.5 py-2 text-[12px]">
            {item.cancelLabel}
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            onClick={() => answer(true)}
            className={`inline-flex min-h-10 items-center justify-center rounded-xl px-3.5 py-2 text-[13px] font-semibold text-white shadow-sm transition active:scale-[0.98] ${
              item.danger ? "bg-red-500 hover:bg-red-600" : "bg-accent hover:bg-accent-hover"
            }`}
          >
            {item.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
