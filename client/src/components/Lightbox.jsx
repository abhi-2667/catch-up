import { useEffect, useRef } from "react";
import { X, Download } from "lucide-react";
import { api } from "../api.js";
import { formatBytes } from "./MessageInput.jsx";
import { useFocusTrap } from "../lib/focusTrap.js";

// Full-screen image viewer — click an image, Esc / click-outside to close,
// download button for the original file.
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
      className="fixed inset-0 z-[100] grid animate-fade-in place-items-center bg-black/95 p-4 sm:p-8"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Preview: ${att.name}`}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close preview"
        className="absolute right-4 top-4 grid h-9 w-9 place-items-center rounded-xl border border-white/10 bg-white/[0.06] text-white/70 transition hover:bg-white/10 hover:text-white"
      >
        <X size={18} />
      </button>
      <figure
        className="flex max-h-full max-w-full flex-col items-center"
        onClick={(e) => e.stopPropagation()}
      >
        <img
          src={api.assetUrl(att.url)}
          alt={att.name}
          className="max-h-[85vh] max-w-full rounded-lg object-contain"
        />
        <figcaption className="mt-3 flex items-center gap-3 text-[11px] text-white/70">
          <span className="max-w-[50vw] truncate" title={att.name}>
            {att.name}
          </span>
          <span className="text-white/25">·</span>
          <span className="tabular-nums text-white/40">{formatBytes(att.size)}</span>
          <a
            href={api.assetUrl(att.url)}
            download={att.name}
            onClick={(e) => e.stopPropagation()}
            aria-label="Download original"
            className="grid h-7 w-7 place-items-center rounded-lg text-white/50 transition hover:bg-white/10 hover:text-white"
          >
            <Download size={15} />
          </a>
        </figcaption>
      </figure>
    </div>
  );
}
