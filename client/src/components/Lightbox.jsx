import { useEffect } from "react";
import { X, Download } from "lucide-react";
import { api } from "../api.js";
import { formatBytes } from "./MessageInput.jsx";

// Full-screen image viewer — click an image, Esc / click-outside to close,
// download button for the original file.
export default function Lightbox({ att, onClose }) {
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
      className="fixed inset-0 z-[100] grid animate-fade-in place-items-center bg-black/95 p-4 backdrop-blur-sm sm:p-8"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Preview: ${att.name}`}
    >
      <button
        onClick={onClose}
        aria-label="Close preview"
        className="absolute right-4 top-4 rounded-full p-2.5 text-zinc-300 transition hover:bg-white/10 hover:text-white"
      >
        <X size={22} />
      </button>
      <figure
        className="flex max-h-full max-w-full flex-col items-center"
        onClick={(e) => e.stopPropagation()}
      >
        <img
          src={api.assetUrl(att.url)}
          alt={att.name}
          className="max-h-[85vh] max-w-full rounded-xl object-contain shadow-2xl"
        />
        <figcaption className="mt-3 flex items-center gap-3 text-sm text-zinc-300">
          <span className="max-w-[50vw] truncate" title={att.name}>
            {att.name}
          </span>
          <span className="text-zinc-500">·</span>
          <span className="tabular-nums text-zinc-400">{formatBytes(att.size)}</span>
          <a
            href={api.assetUrl(att.url)}
            download={att.name}
            onClick={(e) => e.stopPropagation()}
            aria-label="Download original"
            className="rounded-full p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
          >
            <Download size={17} />
          </a>
        </figcaption>
      </figure>
    </div>
  );
}
