import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Flag, Pencil, X } from "lucide-react";
import { api } from "../api.js";
import DecisionResolution from "./DecisionResolution.jsx";
import { useFocusTrap } from "../lib/focusTrap.js";
import { formatDueDate, localDay } from "./FollowUpSchedule.jsx";

export function useGroupDecisions(channelId, socket) {
  const [result, setResult] = useState({ channelId: null, items: null, error: "" });
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((value) => value + 1), []);

  useEffect(() => {
    if (!channelId) return;
    const controller = new AbortController();
    api.groupDecisions(channelId, controller.signal).then(({ decisions: items }) => {
      if (!controller.signal.aborted) setResult({ channelId, items, error: "" });
    }).catch((failure) => {
      if (!controller.signal.aborted) setResult({ channelId, items: null, error: failure.message });
    });
    return () => controller.abort();
  }, [channelId, version]);

  useEffect(() => {
    if (!channelId) return;
    const onEvent = (event) => {
      if (!event || event.channelId === channelId || event.channel?.id === channelId) refresh();
    };
    const events = ["message:decision", "message_deleted", "message_updated", "channel:updated", "connect"];
    events.forEach((event) => socket?.on(event, onEvent));
    return () => events.forEach((event) => socket?.off(event, onEvent));
  }, [channelId, socket, refresh]);

  return {
    items: result.channelId === channelId ? result.items : null,
    error: result.channelId === channelId ? result.error : "",
    refresh,
  };
}

export function decisionTitle(item) {
  return item.content || item.poll?.question || item.attachment?.name || "Message";
}

export function decisionDetails(item) {
  return [
    item.decisionOwner ? "@" + item.decisionOwner.username : item.decisionOwnerId ? "Assigned member" : "",
    item.decisionDueOn ? "Due " + formatDueDate(item.decisionDueOn.slice(0, 10)) : "",
    item.decisionCompletedAt ? "Completed" : "",
  ].filter(Boolean).join(" · ");
}

function DecisionCard({ item, channel, meId, canManageGroup, onUpdateDecision, onJump, refresh }) {
  const [editing, setEditing] = useState(false);
  const [ownerId, setOwnerId] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canManage = canManageGroup;
  const hasTask = !!(item.decisionOwnerId || item.decisionDueOn || item.decisionCompletedAt);
  const canComplete = hasTask && (item.decisionOwnerId ? item.decisionOwnerId === meId : canManage);
  const details = decisionDetails(item);

  function edit() {
    setOwnerId(item.decisionOwnerId ?? "");
    setDueOn(item.decisionDueOn?.slice(0, 10) ?? "");
    setError("");
    setEditing(true);
  }

  async function save(change) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (onUpdateDecision) await onUpdateDecision(item.id, change);
      else await api.updateDecisionTask(item.id, change);
      setEditing(false);
      refresh();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-xl border border-line bg-panel p-3.5">
      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{decisionTitle(item)}</p>
      <p className="mt-1 text-xs text-muted">{item.decisionBy && "@" + item.decisionBy.username + " · "}{new Date(item.decisionAt).toLocaleDateString()}</p>
      <div className="mt-3 border-t border-line pt-2.5">
        {editing && canManage ? (
          <form className="grid gap-2.5" onSubmit={(event) => {
            event.preventDefault();
            save({ ownerId: ownerId || null, dueOn: dueOn || null });
          }}>
            <label className="grid gap-1 text-xs font-medium text-muted">Owner
              <select className="field py-2" aria-label="Owner" value={ownerId} disabled={busy} onChange={(event) => setOwnerId(event.target.value)}>
                <option value="">Unassigned</option>
                {(channel.members ?? []).map((member) => <option key={member.id} value={member.id}>@{member.username}{member.id === meId ? " (you)" : ""}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-xs font-medium text-muted">Deadline
              <input type="date" className="field py-2" aria-label="Deadline" value={dueOn} max="9999-12-31" disabled={busy} onChange={(event) => setDueOn(event.target.value)} />
            </label>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className="schedule-option" disabled={busy} onClick={() => setDueOn(localDay())}>Today</button>
              <button type="button" className="schedule-option" disabled={busy} onClick={() => setDueOn(localDay(1))}>Tomorrow</button>
              <button type="button" className="schedule-option" disabled={busy} onClick={() => setDueOn("")}>No deadline</button>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save assignment"}</button>
              <button type="button" className="btn-ghost" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
            </div>
          </form>
        ) : (
          <>
            <p className="text-xs font-medium text-muted">{details || "No owner or deadline yet"}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {canManage && <button type="button" className="btn-quiet px-2" onClick={edit} disabled={busy}>
                <Pencil size={14} aria-hidden="true" /> {hasTask ? "Edit assignment" : "Assign owner and deadline"}
              </button>}
            </div>
            <DecisionResolution key={[item.id, item.decisionOwnerId ?? "", item.decisionCompletedAt ?? "", item.decisionOutcome ?? ""].join(":")}
              completed={!!item.decisionCompletedAt} canResolve={canComplete} outcome={item.decisionOutcome}
              onSave={async (change) => {
                if (onUpdateDecision) await onUpdateDecision(item.id, change);
                else await api.updateDecisionTask(item.id, change);
                refresh();
              }} />
          </>
        )}
        {error && <p className="mt-2 text-xs text-danger" role="alert">{error}</p>}
      </div>
      <button type="button" className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-accent-text hover:underline" onClick={onJump}>
        Jump to message <ArrowUpRight size={13} aria-hidden="true" />
      </button>
    </li>
  );
}

export default function GroupDecisions({ channel, summary, onUpdateDecision, onJump, onClose, meId, canManageGroup }) {
  const { items: decisions, error, refresh } = summary;
  const decisionSections = [
    { title: "Open decisions", items: decisions?.filter((item) => !item.decisionCompletedAt) ?? [] },
    { title: "Resolved", items: decisions?.filter((item) => item.decisionCompletedAt) ?? [] },
  ];
  const panel = useRef(null);
  const closeButton = useRef(null);
  useFocusTrap(panel, true);

  useEffect(() => {
    const previous = document.activeElement;
    closeButton.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);

  return (
    <div className="absolute inset-0 z-40 flex justify-end bg-black/55" onClick={onClose}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
      <section ref={panel} role="dialog" aria-modal="true" aria-label="Group decisions"
        className="flex h-full w-full max-w-md flex-col border-l border-line bg-shell shadow-xl"
        onClick={(event) => event.stopPropagation()}>
        <header className="flex items-start gap-3 border-b border-line p-5">
          <Flag size={20} className="mt-1 text-accent-text" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-xl font-semibold">Group decisions</h2>
            <p className="truncate text-sm text-muted">{channel.name}</p>
            <p className="mt-1 text-xs text-muted">{canManageGroup ? "You’re a group lead. Assign an owner and deadline; owners publish the outcome for everyone." : "Group leads assign decisions. Assigned members publish outcomes visible to the whole group."}</p>
          </div>
          <button ref={closeButton} type="button" className="icon-btn" aria-label="Close group decisions" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="slim-scroll flex-1 overflow-y-auto p-5">
          {error ? <div role="alert">
            <p className="text-sm text-danger">{error}</p>
            <button type="button" className="btn-ghost mt-2" onClick={refresh}>Try again</button>
          </div> : !decisions ? <p role="status" className="text-sm text-muted">Loading group decisions…</p>
          : !decisions.length ? <p className="text-sm text-muted">{canManageGroup ? "Open a message’s actions and choose Mark as decision to add it here." : "Decisions recorded by group admins will appear here."}</p>
          : <div className="space-y-5">
            {decisionSections.filter((section) => section.items.length > 0).map(({ title, items }) => (
              <section key={title} aria-label={title}>
                <h3 className="mb-2 flex items-center justify-between text-xs font-semibold text-muted">{title}<span className="rounded-full bg-panel px-2 py-0.5 text-ink">{items.length}</span></h3>
                <ul className="space-y-2">
                  {items.map((item) => <DecisionCard key={item.id} item={item} channel={channel} meId={meId}
                    canManageGroup={canManageGroup} onUpdateDecision={onUpdateDecision}
                    refresh={refresh} onJump={() => { onClose(); onJump(channel.id, item.id); }} />)}
                </ul>
              </section>
            ))}
          </div>}
        </div>
      </section>
    </div>
  );
}
