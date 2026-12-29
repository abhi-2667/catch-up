import { useState } from "react";
import { Check, Lock, BarChart3 } from "lucide-react";

export default function PollCard({ msg, mine, meId, onVote, onClosePoll, canClose }) {
  const poll = msg.poll;
  const [busy, setBusy] = useState(false);
  if (!poll) return null;

  const options = poll.options ?? [];
  const votes = poll.votes ?? [];
  const total = votes.length;
  const myVote = votes.find((v) => v.userId === meId)?.optionId ?? null;
  const closed = !!poll.closedAt;
  const pending = !!msg.pending || !!msg.failed;
  const interactive = !closed && !pending && !busy;
  const canToggle = canClose && !pending;

  const counts = new Map(options.map((o) => [o.id, 0]));
  for (const v of votes) counts.set(v.optionId, (counts.get(v.optionId) ?? 0) + 1);

  async function vote(optionId) {
    if (!interactive) return;
    setBusy(true);
    try {
      await onVote?.(msg.id, optionId);
    } finally {
      setBusy(false);
    }
  }

  async function toggleClosed(next) {
    if (!canToggle || busy || pending) return;
    setBusy(true);
    try {
      await onClosePoll?.(msg.id, next);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`mt-2.5 w-full min-w-[238px] ${mine ? "text-on-accent" : "text-ink"}`}>
      <p className="flex items-start gap-2 text-[13px] font-semibold leading-snug">
        <BarChart3 size={15} className={`mt-[3px] shrink-0 ${mine ? "text-on-accent/70" : "text-accent-text"}`} />
        <span className="min-w-0 break-words">{poll.question}</span>
      </p>

      <div className="mt-2.5 space-y-1.5">
        {options.map((o) => {
          const count = counts.get(o.id) ?? 0;
          const pct = total ? Math.round((count / total) * 100) : 0;
          const voted = myVote === o.id;
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => vote(o.id)}
              disabled={!interactive}
              title={closed ? "This poll is closed" : voted ? "Withdraw vote" : "Vote"}
              className={`relative block w-full overflow-hidden rounded-lg border px-2.5 py-2 text-left transition-colors duration-150 disabled:cursor-default ${
                mine
                  ? `border-on-accent/25 ${voted ? "bg-on-accent/15" : "bg-black/10"}`
                  : voted
                    ? "border-accent/50 bg-accent-surface"
                    : "border-line bg-panel hover:border-ink/25 hover:bg-hover/50"
              } ${closed ? "opacity-80" : ""}`}
            >
              {/* Result bar */}
              <span
                aria-hidden
                className={`absolute inset-y-0 left-0 transition-all duration-500 ease-out ${
                  voted
                    ? mine
                      ? "bg-on-accent/20"
                      : "bg-accent/25"
                    : mine
                      ? "bg-on-accent/[0.09]"
                      : "bg-ink/[0.06]"
                }`}
                style={{ width: `${pct}%` }}
              />

              <span className="relative flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2 text-[12px] font-medium leading-snug">
                  {voted && (
                    <Check
                      size={13}
                      strokeWidth={2.6}
                      className={`shrink-0 ${mine ? "text-on-accent" : "text-accent-text"}`}
                    />
                  )}
                  <span className={`min-w-0 break-words ${voted ? "font-semibold" : ""}`}>{o.text}</span>
                </span>
                <span
                  className={`shrink-0 font-mono text-[10px] tabular-nums ${
                    mine ? "text-on-accent/75" : voted ? "text-accent-text" : "text-muted"
                  }`}
                >
                  {pct}%
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <div
        className={`mt-1.5 flex items-center justify-between gap-2 font-mono text-[9px] uppercase tracking-[0.08em] ${
          mine ? "text-on-accent/65" : "text-muted"
        }`}
      >
        <span className="tabular-nums">
          {total} vote{total === 1 ? "" : "s"}
          {!closed && myVote ? " · voted" : ""}
          {closed ? " · closed" : ""}
        </span>
        <span className="flex items-center gap-2">
          {closed && <Lock size={11} className="shrink-0" aria-label="Poll closed" />}
          {!closed && canToggle && (
            <button
              type="button"
              onClick={() => toggleClosed(true)}
              disabled={!!busy}
              aria-busy={busy || undefined}
              className={`rounded px-1 py-0.5 font-sans text-[10px] font-semibold normal-case tracking-normal disabled:cursor-wait disabled:opacity-60 ${
                mine ? "text-on-accent/85 hover:underline" : "text-danger hover:underline"
              }`}
            >
              Close poll
            </button>
          )}
          {closed && canToggle && (
            <button
              type="button"
              onClick={() => toggleClosed(false)}
              disabled={!!busy}
              aria-busy={busy || undefined}
              className={`rounded px-1 py-0.5 font-sans text-[10px] font-semibold normal-case tracking-normal hover:underline disabled:cursor-wait disabled:opacity-60 ${
                mine ? "text-on-accent/85" : "text-accent-text"
              }`}
            >
              Reopen
            </button>
          )}
        </span>
      </div>
    </div>
  );
}
