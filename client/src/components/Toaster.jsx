import { useEffect, useRef, useState } from "react";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";

let seq = 0;

const TONES = {
  success: { icon: CheckCircle2, cls: "text-emerald-400 border-emerald-500/30 bg-emerald-950/20" },
  error: { icon: AlertCircle, cls: "text-red-400 border-red-500/30 bg-red-950/20" },
  info: { icon: Info, cls: "text-blue-400 border-blue-500/30 bg-blue-950/20" },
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
        const { icon: Icon, cls: tone } = TONES[t.kind] ?? TONES.info;
        return (
          <div
            key={t.id}
            {...(t.kind === "error" ? { role: "alert" } : { role: "status" })}
            onClick={t.kind === "error" ? () => dismiss(t.id) : undefined}
            title={t.kind === "error" ? "Click to dismiss" : undefined}
            className={`pointer-events-auto flex items-center gap-2.5 rounded-2xl border border-blue-500/25 bg-panel/95 py-2.5 pl-3.5 ${
              t.kind === "error" ? "cursor-pointer pr-2.5" : "pr-4"
            } text-[12px] font-semibold text-white shadow-2xl backdrop-blur-xl animate-pop-in`}
          >
            <Icon size={16} className={`shrink-0 ${tone.split(" ")[0]}`} aria-hidden />
            <span
              className={
                t.kind === "error"
                  ? "max-w-[70vw] break-words sm:max-w-[420px]"
                  : "max-w-[70vw] truncate"
              }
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
                className="grid h-5 w-5 shrink-0 place-items-center rounded-md text-muted transition hover:bg-hover hover:text-white"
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
