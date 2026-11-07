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
    <div className={`mt-2.5 w-full min-w-[240px] ${mine ? "text-white" : "text-ink"}`}>
      <p className="flex items-start gap-2 text-[13px] font-bold leading-snug">
        <BarChart3 size={16} className={`mt-0.5 shrink-0 ${mine ? "text-sky-300" : "text-blue-400"}`} />
        <span className="min-w-0 break-words">{poll.question}</span>
      </p>

      <div className="mt-2.5 space-y-2">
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
              title={closed ? "This poll is closed" : voted ? "Click to withdraw vote" : "Click to vote"}
              className={`relative block w-full overflow-hidden rounded-xl border px-3 py-2 text-left transition-all duration-200 active:scale-[0.99] disabled:cursor-default ${
                mine
                  ? `border-white/30 ${voted ? "bg-white/20 ring-1 ring-white/50" : "bg-black/20 hover:bg-black/30"}`
                  : `${
                      voted
                        ? "border-blue-500 bg-blue-600/15 ring-1 ring-blue-500/40"
                        : "border-line/80 bg-raised/50 hover:border-blue-500/30 hover:bg-hover"
                    }`
              } ${closed ? "opacity-75" : ""}`}
            >
              {/* Progress Bar background */}
              <span
                aria-hidden
                className={`absolute inset-y-0 left-0 transition-all duration-500 ease-out ${
                  voted
                    ? mine
                      ? "bg-white/25"
                      : "bg-blue-600/30"
                    : mine
                      ? "bg-white/10"
                      : "bg-blue-500/10"
                }`}
                style={{ width: `${pct}%` }}
              />

              <span className="relative flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2 text-[12px] font-semibold leading-snug">
                  {voted && <Check size={14} className={`shrink-0 font-extrabold ${mine ? "text-sky-300" : "text-blue-400"}`} />}
                  <span className="min-w-0 break-words">{o.text}</span>
                </span>
                <span className={`shrink-0 text-[11px] font-bold tabular-nums ${mine ? "text-sky-200" : "text-blue-300"}`}>
                  {pct}%
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <div className={`mt-2 flex items-center justify-between gap-2 text-[10.5px] font-medium ${mine ? "text-white/75" : "text-muted"}`}>
        <span className="tabular-nums">
          {total} vote{total === 1 ? "" : "s"}
          {!closed && (myVote ? " · voted" : " · click to vote")}
          {closed && " · closed"}
        </span>
        {closed && <Lock size={12} className="shrink-0" />}
        {!closed && canClose && (
          <button
            type="button"
            onClick={() => onClosePoll?.(msg.id, true)}
            className="rounded-md px-2 py-0.5 font-bold text-red-300 hover:underline"
          >
            Close poll
          </button>
        )}
        {closed && canClose && (
          <button
            type="button"
            onClick={() => onClosePoll?.(msg.id, false)}
            className="rounded-md px-2 py-0.5 font-bold text-blue-300 hover:underline"
          >
            Reopen
          </button>
        )}
      </div>
    </div>
  );
}
