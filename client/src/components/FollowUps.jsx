import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Bell, CalendarDays, Check, Link2, LoaderCircle, NotebookPen, Pencil, Trash2, X } from "lucide-react";
import { api } from "../api.js";
import { useFocusTrap } from "../lib/focusTrap.js";
import FollowUpSchedule, { formatDueDate, formatReminder, localDay, reminderInput, reminderISOString } from "./FollowUpSchedule.jsx";

const statusFilters = [["due", "Due now"], ["open", "All open"], ["completed", "Completed"]];

function dueLabel(dueOn, today, complete) {
  if (!dueOn) return "";
  const date = formatDueDate(dueOn);
  if (complete) return "Due " + date;
  if (dueOn === today) return "Due today";
  return (dueOn < today ? "Overdue · " : "Due ") + date;
}

export default function FollowUps({ scope, channels, onClose, onOpenSource, onChange }) {
  const { channelId } = scope;
  const panel = useRef(null);
  const draftId = useRef(null);
  const composer = useRef(null);
  const targetNote = useRef(null);
  const [notes, setNotes] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState(scope.view ?? "open");
  const [today, setToday] = useState(() => localDay());
  const [now, setNow] = useState(Date.now);
  const [dueOn, setDueOn] = useState("");
  const [remindAt, setRemindAt] = useState("");
  const [body, setBody] = useState("");
  const [sourceId, setSourceId] = useState(scope.messageId ?? null);
  const [editing, setEditing] = useState(null);
  const [editBody, setEditBody] = useState("");
  const [editDueOn, setEditDueOn] = useState("");
  const [editReminder, setEditReminder] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [busy, setBusy] = useState(false);

  useFocusTrap(panel, true);
  useEffect(() => {
    const updateToday = () => { setToday(localDay()); setNow(Date.now()); };
    const timer = window.setInterval(updateToday, 30_000);
    window.addEventListener("focus", updateToday);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", updateToday);
    };
  }, []);
  useEffect(() => {
    const previous = document.activeElement;
    panel.current?.querySelector("button")?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  useEffect(() => {
    if (channelId && notes && scope.messageId && !draftId.current && document.activeElement === panel.current?.querySelector("button")) {
      composer.current?.focus();
    }
  }, [channelId, notes, scope.messageId]);
  useEffect(() => {
    const controller = new AbortController();
    api.followUps(channelId, controller.signal)
      .then(({ notes: loaded }) => {
        if (controller.signal.aborted) return;
        setNotes(loaded);
        const match = scope.noteId && loaded.find((note) => note.id === scope.noteId);
        if (match) setView(match.completedAt ? "completed" : "open");
      })
      .catch((error) => {
        if (!controller.signal.aborted) setLoadError(error.message);
      });
    return () => controller.abort();
  }, [channelId, scope.noteId, attempt]);

  useEffect(() => {
    if (!notes || !scope.noteId) return;
    targetNote.current?.focus({ preventScroll: true });
    targetNote.current?.scrollIntoView({ block: "nearest" });
  }, [notes, scope.noteId]);

  function channelName(id) {
    const channel = channels.find((item) => item.id === id);
    return channel?.isGroup ? channel.name : channel?.peer?.username ? "@" + channel.peer.username : channel?.name || "Conversation";
  }

  async function run(action) {
    if (busy) return;
    setActionError("");
    setBusy(true);
    try {
      await action();
      onChange?.();
    } catch (error) {
      setActionError(error.message);
    } finally {
      setBusy(false);
    }
  }

  function create(event) {
    event.preventDefault();
    if (!body.trim()) return;
    run(async () => {
      draftId.current ??= crypto.randomUUID();
      const { note } = await api.createFollowUp({
        id: draftId.current, channelId, messageId: sourceId ?? undefined, body, dueOn: dueOn || null,
        remindAt: reminderISOString(remindAt),
      });
      setNotes((current) => [note, ...current.filter((item) => item.id !== note.id)]);
      setBody("");
      setSourceId(null);
      setDueOn("");
      setRemindAt("");
      setView("open");
      draftId.current = null;
    });
  }

  async function update(noteId, change) {
    const { note } = await api.updateFollowUp(noteId, change);
    setNotes((current) => current.map((item) => item.id === noteId ? note : item));
    setEditing(null);
  }

  const open = (notes ?? []).filter((note) => !note.completedAt).sort((a, b) =>
    (a.dueOn ?? "9999-12-31").localeCompare(b.dueOn ?? "9999-12-31")
  );
  const groups = {
    due: open.filter((note) => note.dueOn && note.dueOn <= today),
    reminders: open.filter((note) => note.remindAt && new Date(note.remindAt).getTime() <= now),
    open,
    completed: (notes ?? []).filter((note) => note.completedAt),
  };
  const visible = groups[view];
  const filters = groups.reminders.length || view === "reminders"
    ? [...statusFilters, ["reminders", "Reminders"]] : statusFilters;

  return (
    <div className="fixed inset-0 z-[68] flex justify-end bg-black/55" onClick={() => !busy && onClose()}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) {
          event.stopPropagation();
          onClose();
        }
      }}>
      <section ref={panel} role="dialog" aria-modal="true" aria-labelledby="follow-ups-title"
        className={`flex h-full w-full flex-col border-l border-line bg-app shadow-xl ${channelId ? "max-w-md" : "follow-up-workspace"}`}
        onClick={(event) => event.stopPropagation()}>
        <header className="flex shrink-0 items-start gap-3 border-b border-line px-5 py-5">
          {channelId && <span className="inbox-action-icon accent-follow-up size-10">
            <NotebookPen size={18} aria-hidden="true" />
          </span>}
          <div className="min-w-0 flex-1">
            <h2 id="follow-ups-title" className="font-display text-xl font-semibold tracking-tight text-ink">Follow-ups</h2>
            <p className="mt-1 text-sm text-muted">{channelId ? channelName(channelId) + " · Only visible to you" : "Private reminders, visible only to you. Open one to return to its message."}</p>
          </div>
          <button type="button" className="icon-btn" aria-label="Close follow-ups" onClick={onClose} disabled={busy}><X size={18} /></button>
        </header>
        <div className="slim-scroll min-h-0 flex-1 overflow-y-auto px-5 py-5">
          {channelId && notes && (
            <form className="rounded-xl border border-line bg-app p-3.5" onSubmit={create}>
              <label htmlFor="new-follow-up" className="mb-2 block text-sm font-semibold text-ink">What needs to happen next?</label>
              <textarea ref={composer} id="new-follow-up" className="field min-h-20 resize-y text-sm leading-relaxed" rows={3}
                maxLength={500} value={body} onChange={(event) => setBody(event.target.value)}
                disabled={busy} placeholder="Send the revised estimate on Friday" />
              <FollowUpSchedule dueOn={dueOn} remindAt={remindAt} onDueChange={setDueOn} onReminderChange={setRemindAt} disabled={busy} />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                {sourceId ? (
                  <button type="button" onClick={() => setSourceId(null)} disabled={busy}
                    className="inline-flex items-center gap-1.5 rounded-md bg-accent-surface px-2 py-1 text-xs text-accent-text"
                    aria-label="Remove message link" title="Remove message link">
                    <Link2 size={13} /> Linked message <X size={12} />
                  </button>
                ) : <span className="text-xs text-muted">Personal note</span>}
                <button type="submit" className="btn-primary" disabled={busy || !body.trim()}>Save follow-up</button>
              </div>
            </form>
          )}

          {actionError && <p role="alert" className="mt-3 rounded-md border border-danger/30 px-3 py-2 text-sm text-danger">{actionError}</p>}
          {notes && scope.noteId && !notes.some((note) => note.id === scope.noteId) && (
            <p role="status" className="text-sm text-muted">This follow-up is no longer available.</p>
          )}
          {loadError ? (
            <div className="rounded-lg border border-line p-4">
              <p role="alert" className="text-sm text-ink">Couldn’t load follow-ups. {loadError}</p>
              <button type="button" className="btn-ghost mt-2" onClick={() => { setLoadError(""); setAttempt((value) => value + 1); }}>Try again</button>
            </div>
          ) : !notes ? (
            <p role="status" className="flex items-center gap-2 text-sm text-muted"><LoaderCircle className="animate-spin" size={16} aria-hidden="true" /> Loading follow-ups…</p>
          ) : (
            <div className={channelId ? "mt-5" : ""}>
              <div className={`flex gap-1 rounded-lg border border-line bg-panel p-1 ${channelId ? "" : "max-w-lg"}`} role="group" aria-label="Follow-up status">
                {filters.map(([id, label]) => (
                  <button type="button" key={id} aria-pressed={view === id} onClick={() => { setView(id); setEditing(null); setConfirmDelete(null); }}
                    className={"min-h-9 flex-1 rounded-md px-1 text-sm font-medium " + (view === id ? "bg-raised text-ink" : "text-muted hover:bg-hover")}>
                    {label} <span className="ml-0.5 text-xs text-muted">{groups[id].length}</span>
                  </button>
                ))}
              </div>
              {visible.length === 0 ? (
                <div className="mt-4 flex items-center gap-1.5 rounded-xl border border-line bg-panel px-3 py-4">
                  <span className="overview-metric-icon overview-tone-amber mr-2"><Bell size={20} aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="font-display text-[15px] font-semibold leading-tight text-ink">{view === "completed" ? "No completed follow-ups" : view === "due" ? "Nothing due today" : view === "reminders" ? "No reminders right now" : "No open follow-ups"}</p>
                    {view === "open" && <p className="mt-1.5 text-sm leading-snug text-muted">{channelId ? "Save a next step here or link one to a message." : "Open a conversation or a message to save your first follow-up."}</p>}
                  </div>
                </div>
              ) : (
                <ul className="mt-3 space-y-2">
                  {visible.map((note) => (
                    <li key={note.id} ref={note.id === scope.noteId ? targetNote : undefined}
                      tabIndex={note.id === scope.noteId ? -1 : undefined}
                      className={"rounded-xl border bg-panel p-3.5 " + (note.id === scope.noteId ? "border-accent-text/55" : "border-line")}>
                      <div className="flex flex-wrap items-start gap-3">
                        <span className="overview-metric-icon overview-tone-amber"><Bell size={18} aria-hidden="true" /></span>
                        {editing === note.id ? (
                          <form className="min-w-0 flex-1" onSubmit={(event) => {
                            event.preventDefault();
                            if (editBody.trim()) run(() => update(note.id, {
                              body: editBody, dueOn: editDueOn || null,
                              ...(editReminder !== reminderInput(note.remindAt) ? {
                                remindAt: reminderISOString(editReminder),
                              } : {}),
                            }));
                          }}>
                            <textarea aria-label="Edit follow-up" className="field min-h-20 resize-y text-sm" value={editBody}
                              onChange={(event) => setEditBody(event.target.value)} maxLength={500} disabled={busy} />
                            <FollowUpSchedule dueOn={editDueOn} remindAt={editReminder} onDueChange={setEditDueOn}
                              onReminderChange={setEditReminder} disabled={busy} />
                            <div className="mt-2 flex flex-wrap gap-2">
                              <button type="submit" disabled={busy || !editBody.trim()} className="btn-primary">Save changes</button>
                              <button type="button" className="btn-ghost" disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
                            </div>
                          </form>
                        ) : (
                          <div className="min-w-[12rem] flex-1">
                            <p className="whitespace-pre-wrap break-words text-sm font-medium leading-relaxed text-ink">{note.body}</p>
                            <p className="mt-1 truncate text-xs text-muted">{[note.sourcePreview && `“${note.sourcePreview}”`, !channelId && channelName(note.channelId)].filter(Boolean).join(" · ")}</p>
                            {note.remindAt && !note.completedAt && <p className="mt-1 text-xs text-muted">
                              Reminder · {formatReminder(note.remindAt)}
                            </p>}
                            {note.dueOn && (
                              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                                <span className={"inline-flex items-center gap-1.5 text-xs " + (!note.completedAt && note.dueOn < today ? "text-warn" : "text-muted")}>
                                  <CalendarDays size={13} aria-hidden="true" /> {dueLabel(note.dueOn, today, !!note.completedAt)}
                                </span>
                                {!note.completedAt && note.dueOn <= today && (
                                  <button type="button" disabled={busy} className="rounded border border-line px-2 py-1 text-xs text-muted hover:bg-hover hover:text-ink"
                                    onClick={() => run(() => update(note.id, { dueOn: localDay(1) }))}>Move to tomorrow</button>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                        {editing !== note.id && <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {(note.messageId || !channelId) && <button type="button" onClick={() => onOpenSource(note.channelId, note.messageId, note)} disabled={busy}
                            aria-label={note.messageId ? "Jump to message" : "Open conversation"} className="btn-primary min-h-8 gap-1 px-2.5 py-1 text-xs">
                            {note.messageId ? "Open message" : "Open conversation"} <ArrowUpRight size={13} aria-hidden="true" />
                          </button>}
                          <button type="button" className="btn-ghost min-h-8 px-2.5 py-1 text-xs" disabled={busy} aria-label={note.completedAt ? "Reopen follow-up" : "Complete follow-up"}
                            onClick={() => run(() => update(note.id, { done: !note.completedAt }))}><Check size={14} aria-hidden="true" /> {note.completedAt ? "Reopen" : "Done"}</button>
                        </div>}
                        {editing !== note.id && <button type="button" className="icon-btn-sm" aria-label="Edit follow-up" disabled={busy}
                          onClick={() => {
                            setEditing(note.id); setEditBody(note.body); setEditDueOn(note.dueOn ?? "");
                            setEditReminder(reminderInput(note.remindAt)); setConfirmDelete(null);
                          }}><Pencil size={14} /></button>}
                        <button type="button" className="icon-btn-sm" aria-label="Delete follow-up" disabled={busy}
                          onClick={() => setConfirmDelete(note.id)}><Trash2 size={14} /></button>
                      </div>
                      {confirmDelete === note.id && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-2">
                          <p className="flex-1 text-sm text-muted">Delete this follow-up?</p>
                          <button type="button" className="btn-ghost text-danger" disabled={busy} onClick={() => run(async () => {
                            await api.deleteFollowUp(note.id);
                            setNotes((current) => current.filter((item) => item.id !== note.id));
                            setConfirmDelete(null);
                          })}>Delete</button>
                          <button type="button" className="btn-ghost" disabled={busy} onClick={() => setConfirmDelete(null)}>Keep</button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
