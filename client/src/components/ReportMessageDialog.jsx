import { useEffect, useRef, useState } from "react";
import { Flag, X } from "lucide-react";
import { useFocusTrap } from "../lib/focusTrap.js";

const reasons = ["Spam or scam", "Harassment or abuse", "Unsafe or inappropriate content", "Other"];

export default function ReportMessageDialog({ onClose, onSubmit, isGroup = false, groupName = "" }) {
  const panel = useRef(null);
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useFocusTrap(panel, true);
  useEffect(() => {
    const previous = document.activeElement;
    panel.current?.querySelector("button")?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true }); };
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (!reason || busy) return;
    setBusy(true);
    setError("");
    try {
      await onSubmit([reason, details.trim()].filter(Boolean).join(" — "));
      onClose();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[68] grid place-items-center bg-black/55 p-4" onClick={() => !busy && onClose()}
      onKeyDown={(event) => { if (event.key === "Escape" && !busy) { event.stopPropagation(); onClose(); } }}>
      <form ref={panel} role="dialog" aria-modal="true" aria-labelledby="report-title"
        className="slim-scroll max-h-[85dvh] w-full max-w-sm overflow-y-auto rounded-xl border border-line bg-shell p-5 shadow-xl"
        onClick={(event) => event.stopPropagation()} onSubmit={submit}>
        <header className="flex items-center gap-2">
          <Flag size={18} className="text-danger" aria-hidden="true" />
          <h2 id="report-title" className="flex-1 font-display text-lg font-semibold text-ink">Report message</h2>
          <button type="button" className="icon-btn" aria-label="Close report" disabled={busy} onClick={onClose}><X size={17} /></button>
        </header>
        <p className="mt-2 text-sm text-muted">
          {isGroup
            ? `This report goes to ${groupName ? `the admins of ${groupName}` : "this group’s admins"} and site moderators for review.`
            : "This report goes to site moderators for review."}
        </p>
        <fieldset className="mt-4 space-y-1.5" disabled={busy}>
          <legend className="mb-2 text-sm font-medium">What's the issue?</legend>
          {reasons.map((item) => <label key={item} className="flex min-h-10 items-center gap-3 rounded-lg border border-line px-3 py-2 text-sm hover:bg-hover">
            <input type="radio" name="report-reason" checked={reason === item} value={item} onChange={() => setReason(item)} />
            {item}
          </label>)}
        </fieldset>
        <label className="mt-3 grid gap-1.5 text-sm text-muted">Additional details (optional)
          <textarea className="field min-h-16 resize-y" maxLength={450} value={details} disabled={busy} onChange={(event) => setDetails(event.target.value)} />
        </label>
        {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
        <button type="submit" className="btn-primary mt-4 w-full" disabled={!reason || busy}>{busy ? "Sending report…" : "Submit report"}</button>
      </form>
    </div>
  );
}
