import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { useFocusTrap } from "../lib/focusTrap.js";

const MOD = /Mac|iPhone|iPad/.test(navigator.platform ?? "") ? "⌘" : "Ctrl";

const GROUPS = [
  {
    title: "Anywhere",
    rows: [
      [[MOD, "K"], "Open the command palette"],
      [["/"], "Jump to conversation search"],
      [["?"], "Show this sheet"],
      [[MOD, ","], "Open settings"],
      [["Esc"], "Close the top layer"],
    ],
  },
  {
    title: "Writing",
    rows: [
      [["Enter"], "Send"],
      [["Shift", "Enter"], "New line"],
      [["@"], "Mention someone"],
      [["↑", "↓"], "Pick a mention"],
    ],
  },
  {
    title: "In a conversation",
    rows: [
      [["Enter"], "Next search match"],
      [["Shift", "Enter"], "Previous search match"],
    ],
  },
];

export default function ShortcutsDialog({ onClose }) {
  const ref = useRef(null);
  useFocusTrap(ref, true);

  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") onClose?.();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[100] grid animate-fade-in place-items-center bg-black/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      onClick={onClose}
    >
      <div
        ref={ref}
        className="dialog-panel relative w-full max-w-[430px] animate-pop-in p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="eyebrow">Reference</p>
            <h2 className="mt-1 font-display text-[24px] leading-none tracking-[-0.015em] text-ink">
              Keyboard
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close shortcuts" className="icon-btn-sm">
            <X size={16} />
          </button>
        </div>

        <div className="mt-4 space-y-5">
          {GROUPS.map((group) => (
            <section key={group.title}>
              <h3 className="eyebrow">{group.title}</h3>
              <dl className="mt-2 space-y-px">
                {group.rows.map(([keys, label]) => (
                  <div
                    key={label}
                    className="flex items-center justify-between gap-4 rounded-md px-1.5 py-1.5 transition-colors hover:bg-hover/60"
                  >
                    <dt className="text-[12px] text-ink">{label}</dt>
                    <dd className="flex shrink-0 items-center gap-1">
                      {keys.map((k) => (
                        <kbd key={k} className="kbd">
                          {k}
                        </kbd>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>

        <p className="mt-4 border-t border-line pt-3 text-[10.5px] leading-relaxed text-muted">
          Shortcuts pause while you’re typing in a field, so “/” and “?” stay literal.
        </p>
      </div>
    </div>
  );
}
