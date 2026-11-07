import { useEffect, useRef } from "react";
import { X, Download, ZoomIn } from "lucide-react";
import { api } from "../api.js";
import { formatBytes } from "./MessageInput.jsx";
import { useFocusTrap } from "../lib/focusTrap.js";

export default function Lightbox({ att, onClose }) {
  const boxRef = useRef(null);
  useFocusTrap(boxRef, !!att);

  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!att) return null;

  return (
    <div
      ref={boxRef}
      className="fixed inset-0 z-[120] grid animate-fade-in place-items-center bg-black/95 p-4 sm:p-8 backdrop-blur-xl"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Preview: ${att.name}`}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close preview"
        className="absolute right-5 top-5 grid h-10 w-10 place-items-center rounded-2xl border border-white/10 bg-white/10 text-white/80 transition hover:bg-white/20 hover:text-white hover:scale-105 active:scale-95"
      >
        <X size={20} />
      </button>

      <figure
        className="flex max-h-full max-w-full flex-col items-center"
        onClick={(e) => e.stopPropagation()}
      >
        <img
          src={api.assetUrl(att.url)}
          alt={att.name}
          className="max-h-[82vh] max-w-full rounded-2xl object-contain shadow-2xl ring-1 ring-white/15"
        />
        <figcaption className="mt-4 flex items-center gap-3 rounded-2xl border border-blue-500/20 bg-shell/90 px-4 py-2 text-[12px] font-semibold text-white/90 shadow-2xl backdrop-blur-md">
          <span className="max-w-[50vw] truncate" title={att.name}>
            {att.name}
          </span>
          <span className="text-blue-500/50">•</span>
          <span className="tabular-nums text-muted">{formatBytes(att.size)}</span>
          <span className="text-blue-500/50">•</span>
          <a
            href={api.assetUrl(att.url)}
            download={att.name}
            onClick={(e) => e.stopPropagation()}
            aria-label="Download original"
            className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1 text-[11px] font-bold text-white shadow-md shadow-blue-600/30 transition hover:bg-blue-500"
          >
            <Download size={13} /> Download
          </a>
        </figcaption>
      </figure>
    </div>
  );
}
