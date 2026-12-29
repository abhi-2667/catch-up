import { useState } from "react";
import { Check, Flag } from "lucide-react";

export default function DecisionResolution({ completed, canResolve, outcome, onSave }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(change) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onSave(change);
      setEditing(false);
      setDraft("");
    } catch (failure) {
      setError(failure.message || "Couldn’t update the decision.");
    } finally {
      setBusy(false);
    }
  }

  if (!canResolve && !(completed && outcome)) return null;

  return (
    <div className="mt-2">
      {completed && outcome && (
        <div className="rounded-lg border border-ok/20 bg-ok/5 p-2.5">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-ok"><Check size={14} aria-hidden="true" /> Outcome shared with the group</p>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm text-ink">{outcome}</p>
        </div>
      )}
      {canResolve && (completed ? (
        <button type="button" className="btn-ghost mt-2 min-h-8 px-2.5 text-xs" onClick={() => save({ done: false })} disabled={busy}>Reopen decision</button>
      ) : editing ? (
        <form className="mt-2 grid gap-2" onSubmit={(event) => {
          event.preventDefault();
          if (draft.trim()) save({ done: true, outcome: draft.trim() });
        }}>
          <label className="grid gap-1 text-xs font-medium text-muted">
            Decision outcome
            <textarea className="field min-h-20 resize-y text-sm text-ink" value={draft} maxLength={1000}
              onChange={(event) => setDraft(event.target.value)} placeholder="What did you decide?" required autoFocus disabled={busy} />
          </label>
          <p className="text-xs text-muted">The outcome is visible to everyone in this group, including the group lead.</p>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary min-h-9" disabled={busy || !draft.trim()}>{busy ? "Publishing…" : "Publish decision"}</button>
            <button type="button" className="btn-ghost min-h-9" disabled={busy} onClick={() => { setEditing(false); setError(""); }}>Cancel</button>
          </div>
        </form>
      ) : (
        <button type="button" className="btn-primary mt-1 min-h-9 px-4" onClick={() => { setEditing(true); setError(""); }}><Flag size={14} aria-hidden="true" /> Decide</button>
      ))}
      {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
    </div>
  );
}
