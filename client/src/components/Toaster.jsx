import { useEffect, useRef, useState } from "react";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";

let seq = 0;

const TONES = {
  success: { icon: CheckCircle2, tone: "text-ok" },
  error: { icon: AlertCircle, tone: "text-danger" },
  info: { icon: Info, tone: "text-accent-text" },
};

export default function Toaster() {
  const [items, setItems] = useState([]);
  const timersRef = useRef({});

  function dismiss(id) {
    clearTimeout(timersRef.current[id]);
    delete timersRef.current[id];
    setItems((prev) => prev.filter((t) => t.id !== id));
  }

  useEffect(() => {
    function onToast(e) {
      const { message, kind } = e.detail ?? {};
      if (!message) return;
      const id = ++seq;
      const kindSafe = kind === "success" || kind === "error" ? kind : "info";
      const ttl = kindSafe === "error" ? 6000 : 2800;
      timersRef.current[id] = setTimeout(() => dismiss(id), ttl);
      setItems((prev) => [...prev.slice(-2), { id, message, kind: kindSafe }]);
    }
    window.addEventListener("hearth:toast", onToast);
    return () => {
      window.removeEventListener("hearth:toast", onToast);
      for (const t of Object.values(timersRef.current)) clearTimeout(t);
      timersRef.current = {};
    };
  }, []);

  if (!items.length) return null;
  return (
    <div className="pointer-events-none fixed bottom-6 left-1/2 z-[100] flex -translate-x-1/2 flex-col items-center gap-2">
      {items.map((t) => {
        const { icon: Icon, tone } = TONES[t.kind] ?? TONES.info;
        return (
          <div
            key={t.id}
            {...(t.kind === "error" ? { role: "alert" } : { role: "status" })}
            onClick={t.kind === "error" ? () => dismiss(t.id) : undefined}
            title={t.kind === "error" ? "Dismiss" : undefined}
            className={`pointer-events-auto flex items-center gap-2.5 rounded-lg border border-line bg-panel/95 py-2 pl-3 ${
              t.kind === "error" ? "cursor-pointer pr-1.5" : "pr-3.5"
            } text-[12px] font-medium text-ink shadow-pop backdrop-blur animate-pop-in`}
          >
            <Icon size={15} className={`shrink-0 ${tone}`} aria-hidden />
            <span
              className={t.kind === "error" ? "max-w-[70vw] break-words sm:max-w-[420px]" : "max-w-[70vw] truncate"}
            >
              {t.message}
            </span>
            {t.kind === "error" && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  dismiss(t.id);
                }}
                aria-label="Dismiss notification"
                className="grid h-5 w-5 shrink-0 place-items-center rounded text-muted transition hover:bg-hover hover:text-ink"
              >
                <X size={13} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
