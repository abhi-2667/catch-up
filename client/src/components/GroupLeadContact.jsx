import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Crown, X } from "lucide-react";
import Avatar from "./Avatar.jsx";
import { useFocusTrap } from "../lib/focusTrap.js";

export default function GroupLeadContact({ group, meId, onContact, onClose }) {
  const panel = useRef(null);
  const close = useRef(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState("");
  const leads = (group.members ?? []).filter((member) => member.role === "ADMIN" && member.id !== meId);
  useFocusTrap(panel, true);

  useEffect(() => {
    const previous = document.activeElement;
    close.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);

  async function contact(member) {
    if (busy) return;
    setBusy(member.id);
    setError("");
    try {
      await onContact(member.id, group.id);
      onClose();
    } catch (failure) {
      setError(failure.message || "Couldn’t open a private chat.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="absolute inset-0 z-50 grid place-items-center bg-black/55 p-4" onClick={() => { if (!busy) onClose(); }}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); if (!busy) onClose(); } }}>
      <section ref={panel} role="dialog" aria-modal="true" aria-label="Contact group lead"
        className="w-full max-w-sm rounded-2xl border border-line bg-panel p-5 shadow-xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start gap-3">
          <span className="overview-metric-icon overview-tone-blue"><Crown size={19} aria-hidden="true" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold">Contact group lead</h2>
            <p className="text-xs text-muted">{group.name}</p>
          </div>
          <button ref={close} type="button" className="icon-btn-sm" aria-label="Close contact group lead" disabled={!!busy} onClick={onClose}><X size={17} /></button>
        </div>
        <p className="my-4 text-sm leading-relaxed text-muted">Choose an admin to discuss something privately. The group won’t receive your message.</p>
        {leads.length ? <ul className="max-h-64 space-y-1 overflow-y-auto">
          {leads.map((member) => <li key={member.id}>
            <button type="button" disabled={!!busy} onClick={() => contact(member)}
              className="flex w-full items-center gap-3 rounded-lg border border-line bg-shell p-3 text-left hover:bg-hover disabled:opacity-60">
              <Avatar user={member} size={36} />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">@{member.username}</span><span className="block text-xs text-muted">{busy === member.id ? "Opening chat…" : "Group admin · Private message"}</span></span>
              <ArrowUpRight size={16} className="text-accent-text" aria-hidden="true" />
            </button>
          </li>)}
        </ul> : <p className="text-sm text-muted">There are no other group admins available.</p>}
        {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
      </section>
    </div>
  );
}
