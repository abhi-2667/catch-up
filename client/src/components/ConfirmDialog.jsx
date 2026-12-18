import { useEffect, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";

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

  const answerRef = useRef(answer);
  answerRef.current = answer;

  if (!item) return null;

  return (
    <div
      className="fixed inset-0 z-[110] grid animate-fade-in place-items-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={() => answer(false)}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-message"
        className="dialog-panel w-full max-w-[380px] animate-pop-in p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3.5">
          <span
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg border ${
              item.danger ? "border-danger/25 bg-danger/[0.08] text-danger" : "border-line bg-accent-surface text-accent-text"
            }`}
          >
            <TriangleAlert size={17} />
          </span>
          <div className="min-w-0 flex-1">
            <h3 id="confirm-title" className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
              {item.title}
            </h3>
            {item.message && (
              <p id="confirm-message" className="mt-1.5 text-[12px] leading-relaxed text-muted">
                {item.message}
              </p>
            )}
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={() => answer(false)} className="btn-ghost">
            {item.cancelLabel}
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            onClick={() => answer(true)}
            className={item.danger ? "btn-danger" : "btn-primary"}
          >
            {item.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
