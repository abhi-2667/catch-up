import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, BookOpenCheck, CalendarDays, Flag, RefreshCw, X } from "lucide-react";
import { api } from "../api.js";
import { useFocusTrap } from "../lib/focusTrap.js";
import { formatDueDate, formatReminder, localDay } from "./FollowUpSchedule.jsx";
import { decisionDetails, decisionTitle } from "./GroupDecisions.jsx";

function Section({ title, icon: Icon, empty, children, count }) {
  return (
    <section aria-label={title}>
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-ink">
        <Icon size={16} className="text-accent-text" aria-hidden="true" />{title}
      </h3>
      {count ? <ul className="divide-y divide-line rounded-xl border border-line bg-panel">{children}</ul>
        : <p className="rounded-lg border border-line px-3 py-3 text-sm text-muted">{empty}</p>}
    </section>
  );
}

function Row({ title, subtitle, onClick }) {
  return (
    <li>
      <button type="button" className="flex w-full items-start gap-3 rounded-lg px-3 py-3 text-left hover:bg-hover" onClick={onClick}>
        <span className="min-w-0 flex-1">
          <span className="block whitespace-pre-wrap break-words text-sm font-medium text-ink">{title}</span>
          <span className="mt-1 block text-xs leading-relaxed text-muted">{subtitle}</span>
        </span>
        <ArrowUpRight size={15} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
      </button>
    </li>
  );
}

export default function CatchUpDigest({ socket, onClose, onJump, onFollowUp }) {
  const panel = useRef(null);
  const close = useRef(null);
  const [version, setVersion] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(true);
  useFocusTrap(panel, true);

  useEffect(() => {
    const previous = document.activeElement;
    close.current?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true }); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setPending(true);
    setError("");
    api.catchUpDigest(localDay(), controller.signal).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message);
    }).finally(() => {
      if (!controller.signal.aborted) setPending(false);
    });
    return () => controller.abort();
  }, [version]);

  useEffect(() => {
    let timer;
    function refresh() {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setVersion((value) => value + 1), 300);
    }
    const events = ["receive_message", "messages_read", "reading:updated", "message:decision", "message_deleted", "channel:updated", "channel:removed", "connect"];
    for (const event of events) socket?.on(event, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(timer);
      for (const event of events) socket?.off(event, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [socket]);

  function jump(channelId, messageId) {
    onClose();
    onJump(channelId, messageId);
  }

  return (
    <div className="fixed inset-0 z-[68] flex justify-end bg-black/55" onClick={onClose}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
      <section ref={panel} role="dialog" aria-modal="true" aria-labelledby="digest-title"
        className="flex h-full w-full max-w-lg flex-col border-l border-line bg-shell shadow-xl" onClick={(event) => event.stopPropagation()}>
        <header className="flex items-start gap-3 border-b border-line p-5">
          <span className="landing-step-icon size-10"><BookOpenCheck size={20} aria-hidden="true" /></span>
          <div className="min-w-0 flex-1">
            <h2 id="digest-title" className="font-display text-xl font-semibold tracking-tight">Catch up</h2>
            <p className="mt-1 text-sm text-muted">Your unread chats and work due in the next seven days.</p>
          </div>
          <button type="button" className="icon-btn" aria-label="Refresh catch-up digest" disabled={pending} onClick={() => setVersion((value) => value + 1)}>
            <RefreshCw size={17} className={pending ? "animate-spin" : ""} aria-hidden="true" />
          </button>
          <button ref={close} type="button" className="icon-btn" aria-label="Close catch-up digest" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="slim-scroll min-h-0 flex-1 overflow-y-auto p-5" aria-busy={pending}>
          {error && <div role="alert" className="mb-4 rounded-lg border border-danger/30 p-3 text-sm text-danger">
            Couldn’t load your catch-up digest. <button type="button" className="ml-1 font-semibold text-accent-text" onClick={() => setVersion((value) => value + 1)}>Retry</button>
          </div>}
          {!data && pending && <div role="status" className="space-y-4"><span className="sr-only">Loading catch-up digest</span>
            {Array.from({ length: 3 }, (_, index) => <div key={index} className="rounded-xl border border-line p-4"><div className="skeleton h-3 w-2/5 rounded" /><div className="skeleton mt-3 h-8 w-full rounded" /></div>)}
          </div>}
          {data && <div className="space-y-5">
            <Section title="Pick up where you left off" icon={BookOpenCheck} count={data.reading.length} empty="No unread messages or saved reading spots waiting.">
              {data.reading.map((item) => <Row key={item.channelId} title={item.name}
                subtitle={item.kind === "reading"
                  ? `${item.count} ${item.count === 1 ? "message" : "messages"} since your reading spot`
                  : `${item.count} unread ${item.count === 1 ? "message" : "messages"}`}
                onClick={() => jump(item.channelId, item.messageId)} />)}
            </Section>
            <Section title="Private follow-ups due soon" icon={CalendarDays} count={data.followUps.length} empty="Nothing due in the next seven days.">
              {data.followUps.map((note) => <Row key={note.id} title={note.body}
                subtitle={[note.channelName, note.dueOn && "Due " + formatDueDate(note.dueOn), note.remindAt && "Reminder " + formatReminder(note.remindAt)].filter(Boolean).join(" · ")}
                onClick={() => { onClose(); onFollowUp(note.id); }} />)}
            </Section>
            <Section title="Your assigned decisions" icon={Flag} count={data.assigned.length} empty="You have no open group decision assignments.">
              {data.assigned.map((item) => <Row key={item.id} title={decisionTitle(item)}
                subtitle={[item.channel?.name, decisionDetails(item)].filter(Boolean).join(" · ")}
                onClick={() => jump(item.channelId, item.id)} />)}
            </Section>
            <Section title="Recent group decisions" icon={Flag} count={data.decisions.length} empty="No other group decisions marked in the last seven days.">
              {data.decisions.map((item) => <Row key={item.id} title={item.decisionOutcome || decisionTitle(item)}
                subtitle={[item.channel?.name, decisionDetails(item), new Date(item.decisionAt).toLocaleDateString()].filter(Boolean).join(" · ")}
                onClick={() => jump(item.channelId, item.id)} />)}
            </Section>
            {[data.reading, data.followUps, data.assigned, data.decisions].some((items) => items.length === data.limit) &&
              <p className="text-xs text-muted">Up to {data.limit} items per section. Open the inbox, follow-ups, or group decisions to see the rest.</p>}
          </div>}
        </div>
      </section>
    </div>
  );
}
