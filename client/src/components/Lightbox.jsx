import { useEffect, useId, useRef, useState } from "react";
import { Download, X } from "lucide-react";
import { api } from "../api.js";
import { formatBytes } from "./MessageInput.jsx";

export default function Lightbox({ att, onClose }) {
  const dialog = useRef(null);
  const closeButton = useRef(null);
  const title = useId();
  const [status, setStatus] = useState("loading");
  const source = api.assetUrl(att.url);

  useEffect(() => {
    const viewer = dialog.current;
    const opener = document.activeElement;
    viewer.showModal();
    closeButton.current.focus();
    return () => {
      viewer.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog ref={dialog} className="photo-viewer" aria-labelledby={title}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <div className="photo-viewer-layout">
        <header className="photo-viewer-header">
          <div className="min-w-0 flex-1">
            <h2 id={title} className="truncate text-sm font-semibold" title={att.name}>{att.name}</h2>
            {att.size > 0 && <p className="mt-0.5 text-xs text-[#aab6c5]">{formatBytes(att.size)}</p>}
          </div>
          <a href={source} download={att.name} className="photo-viewer-control" aria-label="Download image">
            <Download size={17} aria-hidden="true" /><span className="hidden sm:inline">Download</span>
          </a>
          <button type="button" ref={closeButton} onClick={onClose} className="photo-viewer-control" aria-label="Close image">
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        <div className="photo-viewer-stage" onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}>
          <img src={source} alt={att.name} hidden={status !== "ready"}
            onLoad={() => setStatus("ready")} onError={() => setStatus("error")} />
          {status === "loading" && <p role="status" className="text-sm text-[#aab6c5]">Loading image…</p>}
          {status === "error" && <p role="status" className="px-4 text-center text-sm text-[#c1cad5]">The image couldn’t load.</p>}
        </div>
      </div>
    </dialog>
  );
}
