import { useEffect, useState } from "react";
import { CheckCircle2, AlertCircle, Info } from "lucide-react";

let seq = 0;

export default function Toaster() {
  const [items, setItems] = useState([]);

  useEffect(() => {
    function onToast(e) {
      const { message, kind } = e.detail ?? {};
      if (!message) return;
      const id = ++seq;
      setItems((prev) => [...prev.slice(-2), { id, message, kind: kind ?? "info" }]);
      setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 2600);
    }
    window.addEventListener("hearth:toast", onToast);
    return () => window.removeEventListener("hearth:toast", onToast);
  }, []);

  if (!items.length) return null;
  return (
    <div className="pointer-events-none fixed bottom-6 left-1/2 z-[100] flex -translate-x-1/2 flex-col items-center gap-2">
      {items.map((t) => (
        <div
          key={t.id}
          role="status"
          className="pointer-events-auto flex items-center gap-2 rounded-full bg-zinc-900 py-2 pl-3.5 pr-4 text-[13px] font-medium text-white shadow-pop animate-pop-in dark:bg-white dark:text-zinc-900"
        >
          {t.kind === "success" ? (
            <CheckCircle2 size={16} className="text-emerald-400" />
          ) : t.kind === "error" ? (
            <AlertCircle size={16} className="text-red-400" />
          ) : (
            <Info size={16} className="text-sky-400" />
          )}
          <span className="max-w-[70vw] truncate">{t.message}</span>
        </div>
      ))}
    </div>
  );
}
