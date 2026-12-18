import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { SmilePlus, X } from "lucide-react";
import { useFocusTrap } from "../lib/focusTrap.js";

const choices = [
  ["👍", "Thumbs up"], ["❤️", "Heart"], ["😂", "Laugh"], ["😮", "Surprise"],
  ["😢", "Sad"], ["🙌", "Celebrate"], ["👀", "Eyes"], ["✅", "Check mark"],
];

export function reactionName(emoji) {
  return choices.find(([value]) => value === emoji)?.[1] ?? emoji;
}

export function QuickReactionPicker({ trigger, groups, busy, onSelect, onClose }) {
  const panel = useRef(null);
  useFocusTrap(panel, true);
  useEffect(() => {
    const closeOnMove = () => onClose();
    window.addEventListener("resize", closeOnMove);
    document.addEventListener("scroll", closeOnMove, true);
    panel.current?.querySelector("button")?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("resize", closeOnMove);
      document.removeEventListener("scroll", closeOnMove, true);
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [trigger, onClose]);

  const anchor = trigger.getBoundingClientRect();
  const width = Math.min(320, document.documentElement.clientWidth - 16);
  const position = {
    width,
    left: Math.max(8, Math.min(anchor.left + anchor.width / 2 - width / 2, document.documentElement.clientWidth - width - 8)),
    ...(anchor.top >= 64 ? { bottom: window.innerHeight - anchor.top + 6 } : { top: anchor.bottom + 6 }),
  };
  return createPortal(
    <div className="fixed inset-0 z-[66]"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose();
      }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label="Add a reaction" className="reaction-choices" style={position}>
        {choices.map(([emoji, label]) => (
          <button type="button" key={emoji} aria-label={label} aria-pressed={groups.some((item) => item.emoji === emoji && item.mine)}
            title={label} aria-disabled={busy} onClick={() => { if (!busy) onSelect(emoji); }}>{emoji}</button>
        ))}
      </div>
    </div>, document.body,
  );
}

export default function ReactionSummary({ groups, onClose }) {
  const panel = useRef(null);
  useFocusTrap(panel, true);
  useEffect(() => {
    const opener = document.activeElement;
    const fallback = opener?.closest('[role="group"]')?.querySelector(".message-options");
    panel.current?.querySelector("button")?.focus();
    return () => {
      const target = opener?.isConnected && opener.getClientRects().length ? opener : fallback;
      if (target?.isConnected) target.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div className="fixed inset-0 z-[66] flex items-end justify-center bg-black/50 p-3 sm:items-center"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
      <section ref={panel} role="dialog" aria-modal="true" aria-label="Who reacted"
        className="slim-scroll max-h-[85dvh] w-full max-w-sm overflow-auto rounded-xl border border-line bg-shell p-4 shadow-pop">
        <header className="mb-3 flex items-center gap-2">
          <SmilePlus size={17} className="text-accent-text" aria-hidden="true" />
          <h2 className="flex-1 font-display text-base font-semibold text-ink">Who reacted</h2>
          <button type="button" className="icon-btn" aria-label="Close reactions" onClick={onClose}><X size={17} /></button>
        </header>
        {groups.length ? <ul className="divide-y divide-line">
            {groups.map(({ emoji, users }) => (
              <li key={emoji} className="flex items-start gap-3 py-2.5">
                <span className="rounded-md bg-panel px-2 py-1" aria-label={reactionName(emoji)}>{emoji}</span>
                <ul className="flex min-w-0 flex-1 flex-wrap gap-x-2 gap-y-1 pt-1 text-sm text-ink">
                  {users.map(({ id, label }) => <li key={id} className="break-all">{label}</li>)}
                </ul>
              </li>
            ))}
          </ul> : <p className="text-sm text-muted">No reactions yet.</p>}
      </section>
    </div>, document.body,
  );
}
