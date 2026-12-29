import { useEffect, useState } from "react";
import { ArrowLeft, Check, Download, Flag, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { api } from "../api.js";
import { useSocket } from "../context/SocketContext.jsx";
import { confirmDialog } from "../lib/confirm.js";

const tabs = [["OPEN", "Open"], ["RESOLVED", "Removed"], ["DISMISSED", "Dismissed"]];

export default function ModerationDashboard({ onBack }) {
  const { socket } = useSocket() ?? {};
  const [status, setStatus] = useState("OPEN");
  const [reports, setReports] = useState([]);
  const [counts, setCounts] = useState({});
  const [cursor, setCursor] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(true);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setPending(true);
    setError("");
    api.moderationReports({ status, cursor, signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return;
      setCounts(data.counts);
      setNextCursor(data.nextCursor);
      setReports((previous) => {
        const byId = new Map((cursor ? previous : []).map((report) => [report.id, report]));
        for (const report of data.reports) byId.set(report.id, report);
        return [...byId.values()];
      });
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message);
    }).finally(() => {
      if (!controller.signal.aborted) setPending(false);
    });
    return () => controller.abort();
  }, [status, cursor, attempt]);

  function reset(next = status) {
    setStatus(next);
    setCursor(null);
    setReports([]);
    setNextCursor(null);
    setPending(true);
    setAttempt((value) => value + 1);
  }

  useEffect(() => {
    if (!socket) return;
    const onReportUpdated = () => {
      setCursor(null);
      setReports([]);
      setNextCursor(null);
      setPending(true);
      setAttempt((value) => value + 1);
    };
    socket.on("report:updated", onReportUpdated);
    return () => socket.off("report:updated", onReportUpdated);
  }, [socket]);

  async function review(report, remove) {
    if (busy) return;
    if (remove && !report.message.isDeleted && !await confirmDialog({
      title: "Remove the reported message?",
      message: "The message will be removed for everyone in the conversation. All open reports for this message will be marked as resolved.",
      confirmLabel: "Remove message", cancelLabel: "Cancel", danger: true,
    })) return;
    setBusy(report.id);
    setActionError("");
    try {
      await api.reviewReport(report.id, remove);
      reset();
    } catch (failure) {
      setActionError(failure.message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="slim-scroll h-full overflow-y-auto bg-app text-ink">
      <div className="mx-auto max-w-4xl px-4 pb-12 pt-6 sm:px-8 sm:pt-10">
        <button type="button" className="btn-quiet -ml-2" onClick={onBack}><ArrowLeft size={17} /> Back to inbox</button>
        <header className="mt-4 flex items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-surface text-accent-text"><ShieldCheck size={23} aria-hidden="true" /></span>
          <div className="flex-1">
            <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">Moderation</h1>
            <p className="mt-1 text-sm text-muted">Review reported messages and resolve community issues.</p>
          </div>
          <button type="button" className="icon-btn" aria-label="Refresh reports" disabled={pending || !!busy} onClick={() => reset()}><RefreshCw size={18} /></button>
        </header>
        <div className="mt-6 grid grid-cols-3 gap-2" role="group" aria-label="Report status">
          {tabs.map(([key, label]) => (
            <button key={key} type="button" disabled={!!busy} aria-pressed={status === key}
              onClick={() => reset(key)} className={"rounded-xl border p-3 text-left " + (status === key ? "border-accent/50 bg-accent-surface text-accent-text" : "border-line bg-shell hover:bg-hover")}>
              <span className="block text-xs font-medium">{label}</span>
              <span className="mt-1 block font-display text-xl font-semibold tabular-nums">{counts[key] ?? (pending ? "…" : 0)}</span>
            </button>
          ))}
        </div>
        {actionError && <p role="alert" className="mt-3 rounded-lg border border-danger/30 p-3 text-sm text-danger">{actionError}</p>}
        <section className="mt-5 space-y-3" aria-label="Reports" aria-busy={pending}>
          {error && <div className="rounded-xl border border-line bg-shell p-4 text-sm" role="alert">
            Couldn’t load reports. {error} <button type="button" className="ml-2 font-semibold text-accent-text" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
          </div>}
          {!reports.length && pending && <div role="status" className="space-y-3"><span className="sr-only">Loading reports</span>
            {[0, 1, 2].map((index) => <div key={index} className="rounded-xl border border-line bg-shell p-4"><div className="skeleton h-3 w-2/5 rounded" /><div className="skeleton mt-4 h-12 w-full rounded" /></div>)}
          </div>}
          {!reports.length && !pending && !error && <p className="rounded-xl border border-line bg-shell p-5 text-sm text-muted">No {status === "OPEN" ? "open" : status === "RESOLVED" ? "resolved" : "dismissed"} reports.</p>}
          {reports.map((report) => {
            const message = report.message;
            return (
              <article key={report.id} className="rounded-xl border border-line bg-shell p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-2 text-sm font-semibold"><Flag size={15} className="text-warn" aria-hidden="true" />{message.channel?.name ?? "Direct message"}</p>
                  <time className="text-xs text-muted" dateTime={report.createdAt}>{new Date(report.createdAt).toLocaleString()}</time>
                </div>
                <p className="mt-2 text-xs text-muted">Reported by @{report.reporter?.username ?? "unknown"} · Message from @{message.sender?.username ?? "unknown"}</p>
                <p className="mt-3 whitespace-pre-wrap break-words rounded-lg border border-line bg-app p-3 text-sm text-ink">
                  {message.isDeleted ? "Message removed" : message.content || message.poll?.question || "Reported attachment"}
                </p>
                {!message.isDeleted && message.attachment && <a href={api.moderationAttachmentUrl(report.id)}
                  className="mt-2 inline-flex items-center gap-2 rounded-md border border-line px-3 py-2 text-sm text-accent-text hover:bg-hover">
                  <Download size={15} aria-hidden="true" /> Download {message.attachment.name}
                </a>}
                <p className="mt-3 text-sm text-muted">{report.reason || "No reason provided."}</p>
                {status === "OPEN" ? <div className="mt-4 flex flex-wrap gap-2">
                  <button type="button" className="btn-ghost" disabled={!!busy} onClick={() => review(report, false)}><Check size={15} /> Dismiss report</button>
                  <button type="button" className="btn-ghost text-danger" disabled={!!busy} onClick={() => review(report, true)}>
                    <Trash2 size={15} /> {message.isDeleted ? "Resolve report" : "Remove message"}
                  </button>
                </div> : report.reviewedAt && <p className="mt-3 text-xs text-muted">Reviewed {new Date(report.reviewedAt).toLocaleString()}{report.reviewedBy && " by @" + report.reviewedBy.username}</p>}
              </article>
            );
          })}
          {nextCursor && !error && <button type="button" className="btn-ghost w-full" disabled={pending || !!busy} onClick={() => setCursor(nextCursor)}>
            {pending ? "Loading reports…" : "Load more reports"}
          </button>}
        </section>
      </div>
    </main>
  );
}
