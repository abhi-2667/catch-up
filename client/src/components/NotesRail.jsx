import { useEffect, useMemo, useState } from "react";
import { Lock, MessageSquare, Pencil, Plus, Sparkles, UserPlus, Users, UserCheck } from "lucide-react";
import Avatar from "./Avatar.jsx";
import { activeNote } from "../lib/note.js";
import { api } from "../api.js";

// Notes row — a compact strip under search. Your own avatar leads with a
// clear add/edit affordance; friends with active notes follow in small
// speech bubbles that connect to their avatar.
export function NotesRail({ me, channels, presence, onSelect, onNewDM, onOpenNote }) {
  const peers = useMemo(() => {
    const seen = new Map();
    for (const c of channels) {
      if (c.isGroup || !c.peer) continue;
      const merged = { ...c.peer, ...(presence[c.peer.id] ?? {}) };
      if (!seen.has(merged.id)) seen.set(merged.id, { user: merged, channelId: c.id, at: c.lastMessage?.createdAt ?? 0 });
    }
    return [...seen.values()].sort((a, b) => new Date(b.at) - new Date(a.at));
  }, [channels, presence]);

  const mine = activeNote(me);
  const noted = peers.filter((p) => activeNote(p.user) && p.user.id !== me?.id);

  return (
    <section className="shrink-0 px-3 pb-1.5 pt-2">
      <div className="mb-1.5 flex items-center justify-between px-1">
        <h2 className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-blue-400">
          <Sparkles size={11} className="text-blue-400" aria-hidden />
          Daily Notes
        </h2>
        {mine && (
          <span className="text-[9.5px] font-medium text-muted">Shared</span>
        )}
      </div>

      <div className="notes-scroll flex snap-x scroll-px-1 items-end gap-2 overflow-x-auto overscroll-x-contain px-0.5 pb-1">
        {/* My note creator / editor */}
        <button
          type="button"
          onClick={onOpenNote}
          title={mine ? "Edit your note" : "Share a note"}
          className="group flex w-[88px] shrink-0 snap-start flex-col items-center gap-1.5 transition-all"
        >
          <span
            className={`relative flex min-h-[38px] w-[84px] items-center justify-center rounded-2xl px-2.5 py-1 text-center text-[10.5px] font-semibold leading-tight tracking-tight transition-all duration-200 ${
              mine
                ? "border border-blue-500/40 bg-blue-500/15 text-ink shadow-sm shadow-blue-500/20 group-hover:border-blue-400"
                : "border border-dashed border-line/90 bg-raised/30 text-muted group-hover:border-blue-500/50 group-hover:bg-blue-600/10 group-hover:text-blue-500"
            }`}
          >
            <span className="line-clamp-2 w-full break-words">
              {mine ? [mine.emoji, mine.text].filter(Boolean).join(" ") : "+ Add note"}
            </span>
            <span
              aria-hidden
              className={`absolute -bottom-[3px] left-1/2 h-[7px] w-[7px] -translate-x-1/2 rotate-45 rounded-[2px] ${
                mine
                  ? "bg-raised border-r border-b border-blue-500/40"
                  : "bg-raised/80 group-hover:bg-blue-600/20"
              }`}
            />
          </span>
          <span className="relative inline-flex">
            <Avatar
              user={me}
              size={42}
              ringClass={mine ? "ring-2 ring-blue-500 ring-offset-2 ring-offset-shell" : "ring-1 ring-line"}
            />
            <span
              aria-hidden
              className="absolute -bottom-0.5 -right-0.5 grid h-[18px] w-[18px] place-items-center rounded-full border-2 border-shell bg-gradient-to-r from-blue-600 to-blue-700 text-white shadow-sm"
            >
              {mine ? <Pencil size={9} /> : <Plus size={11} strokeWidth={2.5} />}
            </span>
          </span>
          <span className="w-[88px] truncate text-center text-[10px] font-semibold text-ink/80 group-hover:text-ink">
            Your note
          </span>
        </button>

        {/* Noted friends */}
        {noted.map(({ user, channelId }) => {
          const n = activeNote(user);
          const online = (presence[user.id]?.status ?? user.status) === "ONLINE";
          const text = [n.emoji, n.text].filter(Boolean).join(" ");
          return (
            <button
              type="button"
              key={user.id}
              onClick={() => (channelId ? onSelect(channelId) : onNewDM?.(user.id))}
              title={`${user.username} — ${text}`}
              className="group flex w-[82px] shrink-0 snap-start flex-col items-center gap-1.5 transition-all"
            >
              <span className="relative flex min-h-[34px] w-[78px] items-center justify-center rounded-2xl border border-line/80 bg-panel px-2.5 py-1 text-center text-[10.5px] font-medium leading-tight tracking-tight text-ink/90 shadow-sm transition-all duration-200 group-hover:border-blue-500/40 group-hover:bg-hover group-hover:text-ink">
                <span className="line-clamp-2 w-full break-words">{text}</span>
                <span
                  aria-hidden
                  className="absolute -bottom-[3px] left-1/2 h-[7px] w-[7px] -translate-x-1/2 rotate-45 rounded-[2px] bg-panel border-r border-b border-line/80 group-hover:bg-hover group-hover:border-blue-500/40"
                />
              </span>
              <Avatar user={user} online={online} size={38} ringClass="ring-1 ring-blue-500/20" />
              <span className="w-[82px] truncate text-center text-[10px] font-semibold text-ink/75 group-hover:text-white">
                {user.username}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

// "People you may know" discovery rail
export function PeopleRail({ meId, onNewDM, onOpenProfile, refreshKey }) {
  const [people, setPeople] = useState([]);
  const [busy, setBusy] = useState({});
  const [following, setFollowing] = useState({});

  useEffect(() => {
    let alive = true;
    api
      .suggestedUsers()
      .then((r) => alive && setPeople(r.users ?? []))
      .catch(() => alive && setPeople([]));
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  async function follow(u) {
    setBusy((b) => ({ ...b, [u.id]: true }));
    setFollowing((f) => ({ ...f, [u.id]: u.isPrivate ? "pending" : "accepted" }));
    try {
      await api.followUser(u.id);
    } catch {
      setFollowing((f) => ({ ...f, [u.id]: "none" }));
    } finally {
      setBusy((b) => ({ ...b, [u.id]: false }));
    }
  }

  const list = people.filter((u) => u.id !== meId && following[u.id] === undefined);
  if (list.length === 0) return null;

  return (
    <div className="mt-3 border-t border-line/70 pt-3">
      <div className="mb-2.5 flex items-center justify-between px-1">
        <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-blue-400">
          <Users size={12} className="text-blue-400" /> Discover People
        </p>
        <span className="text-[9.5px] text-muted">Suggestions</span>
      </div>
      <div className="slim-scroll -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {list.map((u) => {
          const online = u.status === "ONLINE";
          const rel =
            u.theyFollow === "accepted"
              ? "Follows you"
              : (u.mutuals ?? 0) > 0
                ? `${u.mutuals} mutual`
                : `@${u.username}`;
          return (
            <div
              key={u.id}
              className="flex w-[100px] shrink-0 flex-col items-center gap-1.5 rounded-2xl border border-line/70 bg-panel/70 p-2.5 shadow-sm transition hover:border-blue-500/30 hover:bg-panel"
            >
              <button
                type="button"
                onClick={() => onOpenProfile?.(u)}
                title={`View ${u.username}'s profile`}
                className="relative rounded-full transition hover:scale-105 active:scale-95"
              >
                <Avatar user={u} online={online} size={44} ringClass="ring-1 ring-blue-500/20" />
              </button>
              <span className="flex w-full items-center justify-center gap-1">
                <span className="truncate text-[11px] font-bold text-ink">{u.username}</span>
                {u.isPrivate && <Lock size={9} className="shrink-0 text-muted" />}
              </span>
              <span className="w-full truncate text-center text-[9.5px] font-medium text-muted">{rel}</span>
              <div className="mt-1 flex w-full gap-1">
                <button
                  type="button"
                  onClick={() => follow(u)}
                  disabled={busy[u.id]}
                  title={u.isPrivate ? "Request to follow" : "Follow"}
                  className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-blue-600 px-2 py-1 text-[10px] font-bold text-white shadow-sm shadow-blue-600/30 transition hover:bg-blue-500 active:scale-95 disabled:opacity-50"
                >
                  <UserPlus size={10} />
                  {u.isPrivate ? "Req" : "Follow"}
                </button>
                <button
                  type="button"
                  onClick={() => onNewDM?.(u.id)}
                  title={`Message ${u.username}`}
                  className="grid h-[23px] w-[23px] shrink-0 place-items-center rounded-lg border border-line/80 bg-shell text-muted transition hover:border-blue-500/30 hover:bg-hover hover:text-ink active:scale-95"
                >
                  <MessageSquare size={11} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
