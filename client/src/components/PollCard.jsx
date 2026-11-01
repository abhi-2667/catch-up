import { useState } from "react";
import { Check, Lock, BarChart3 } from "lucide-react";

// Poll travels 1:1 with its message (msg.poll), so this renders everything
// from data already in the message list — no extra fetches. Single vote per
// person: click your choice to vote, click it again to withdraw, click a
// different one to move the vote. `poll_updated` fan-out refreshes all bars
// live for everyone in the room.
export default function PollCard({ msg, mine, meId, onVote, onClosePoll, canClose }) {
  const poll = msg.poll;
  const [busy, setBusy] = useState(false);
  if (!poll) return null;

  const options = poll.options ?? [];
  const votes = poll.votes ?? [];
  const total = votes.length;
  const myVote = votes.find((v) => v.userId === meId)?.optionId ?? null;
  const closed = !!poll.closedAt;
  const interactive = !closed && !msg.pending && !msg.failed && !busy;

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

  return (
    <div
      className={`mt-1.5 w-full min-w-[220px] ${mine ? "text-white" : "text-ink"}`}
    >
      <p className="flex items-start gap-1.5 text-[12px] font-semibold leading-snug">
        <BarChart3 size={14} className="mt-0.5 shrink-0 opacity-70" />
        <span className="min-w-0 break-words">{poll.question}</span>
      </p>

      <div className="mt-2 space-y-1.5">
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
              title={closed ? "This poll is closed" : voted ? "Click to withdraw your vote" : "Click to vote"}
              className={`relative block w-full overflow-hidden rounded-lg border px-2.5 py-1.5 text-left transition active:scale-[0.99] disabled:cursor-default ${
                mine
                  ? `border-white/25 ${voted ? "bg-white/20" : "bg-white/[0.08] hover:bg-white/[0.12]"}`
                  : `${voted ? "border-accent/40 bg-accent/10" : "border-line/70 bg-raised/40 hover:bg-hover"}`
              } ${closed ? "opacity-75" : ""}`}
            >
              {/* results bar — grows from the left behind the label */}
              <span
                aria-hidden
                className={`absolute inset-y-0 left-0 transition-[width] duration-500 ${
                  voted
                    ? mine
                      ? "bg-white/25"
                      : "bg-accent/15"
                    : mine
                      ? "bg-white/10"
                      : "bg-ink/[0.055]"
                }`}
                style={{ width: `${pct}%` }}
              />
              <span className="relative flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-1.5 text-[11.5px] font-medium leading-snug">
                  {voted && <Check size={12} className="shrink-0 font-bold" />}
                  <span className="min-w-0 break-words">{o.text}</span>
                </span>
                <span className={`shrink-0 text-[10px] font-semibold tabular-nums ${mine ? "text-white/70" : "text-muted"}`}>
                  {pct}%
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <div className={`mt-1.5 flex items-center justify-between gap-2 text-[9.5px] ${mine ? "text-white/60" : "text-muted"}`}>
        <span className="tabular-nums">
          {total} vote{total === 1 ? "" : "s"}
          {!closed && (myVote ? " · you voted" : " · tap to vote")}
          {closed && " · closed"}
        </span>
        {closed && <Lock size={12} className="shrink-0" />}
        {!closed && canClose && (
          <button
            type="button"
            onClick={() => onClosePoll?.(msg.id, true)}
            className="rounded-md px-1.5 py-0.5 font-medium underline-offset-2 transition hover:underline"
          >
            Close poll
          </button>
        )}
        {closed && canClose && (
          <button
            type="button"
            onClick={() => onClosePoll?.(msg.id, false)}
            className="rounded-md px-1.5 py-0.5 font-medium underline-offset-2 transition hover:underline"
          >
            Reopen
          </button>
        )}
      </div>
    </div>
  );
}
