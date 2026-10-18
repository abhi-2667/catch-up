import { useEffect, useMemo, useRef, useState } from "react";
import { Hash, MessageSquare, CheckCheck, Moon, Sun, Search } from "lucide-react";
import { isDark, setTheme } from "../lib/theme.js";

function isSubsequence(needle, hay) {
  let i = 0;
  for (const ch of hay) {
    if (ch === needle[i]) i++;
    if (i === needle.length) return true;
  }
  return needle.length === 0;
}

// Cmd/Ctrl+K palette: jump to any conversation, start a DM with anyone,
// run quick actions. Fully keyboard-driven — arrows + Enter + Esc.
export default function CommandPalette({ open, onClose, channels, users, onJump, onNewDM, onMarkAllRead }) {
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      setQ("");
      setIdx(0);
      // focus after the overlay paints
      const t = setTimeout(() => inputRef.current?.focus(), 0);
      return () => clearTimeout(t);
    }
  }, [open]);

  const items = useMemo(() => {
    const ql = q.trim().toLowerCase();
    const commands = [
      { id: "cmd:mark-all", label: "Mark all conversations as read", icon: CheckCheck, run: onMarkAllRead },
      {
        id: "cmd:theme",
        label: "Toggle dark / light mode",
        icon: isDark() ? Sun : Moon,
        run: () => {
          const next = !isDark();
          setTheme(next);
          // keep the profile modal's toggle label in sync
          window.dispatchEvent(new CustomEvent("hearth:theme"));
        },
      },
    ];
    const convs = channels.map((c) => ({
      id: `c:${c.id}`,
      label: c.name ?? "Direct message",
      hint: c.isGroup ? "group" : "dm",
      icon: Hash,
      run: () => onJump(c.id),
    }));
    const people = users.map((u) => ({
      id: `u:${u.id}`,
      label: u.username,
      hint: u.status === "ONLINE" ? "online" : "",
      icon: MessageSquare,
      run: () => onNewDM(u.id),
    }));
    const all = [...commands, ...convs, ...people];
    if (!ql) return all.slice(0, 30);
    // rank: substring position first, then loose subsequence matches
    const scored = [];
    for (const it of all) {
      const label = it.label.toLowerCase();
      const pos = label.indexOf(ql);
      if (pos !== -1) scored.push({ it, score: pos });
      else if (isSubsequence(ql, label)) scored.push({ it, score: 1000 });
    }
    scored.sort((a, b) => a.score - b.score);
    return scored.slice(0, 30).map((s) => s.it);
  }, [q, channels, users, onJump, onNewDM, onMarkAllRead]);

  useEffect(() => {
    setIdx(0);
  }, [q]);

  if (!open) return null;

  function onKey(e) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setIdx((i) => Math.min(i + 1, items.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const it = items[idx];
      if (it) {
        it.run();
        onClose();
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex animate-fade-in items-start justify-center bg-zinc-950/40 p-4 pt-[12vh] backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-3xl border border-zinc-200 bg-white shadow-pop animate-pop-in dark:border-zinc-700 dark:bg-zinc-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-zinc-100 px-4 dark:border-zinc-800">
          <Search size={17} className="shrink-0 text-zinc-400" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKey}
            placeholder="Jump to a chat, message someone, run a command…"
            aria-label="Command palette input"
            className="w-full bg-transparent py-3.5 text-sm text-zinc-800 outline-none placeholder:text-zinc-400 dark:text-zinc-100"
          />
          <kbd className="hidden shrink-0 rounded-lg bg-zinc-100 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-400 sm:block dark:bg-zinc-800">
            esc
          </kbd>
        </div>
        <div className="slim-scroll max-h-[45vh] overflow-y-auto p-1.5">
          {items.length === 0 && <p className="px-3 py-6 text-center text-sm text-zinc-400">No matches</p>}
          {items.map((it, i) => (
            <button
              key={it.id}
              onMouseEnter={() => setIdx(i)}
              onClick={() => {
                it.run();
                onClose();
              }}
              aria-selected={i === idx}
              className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm transition ${
                i === idx
                  ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200"
                  : "text-zinc-700 hover:bg-zinc-50 dark:text-zinc-200 dark:hover:bg-zinc-800/60"
              }`}
            >
              <it.icon size={16} className="shrink-0 opacity-70" />
              <span className="min-w-0 flex-1 truncate">{it.label}</span>
              {it.hint && <span className="shrink-0 text-[11px] text-zinc-400">{it.hint}</span>}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
