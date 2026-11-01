import { useEffect, useMemo, useState } from "react";
import { Lock, MessageSquare, Pencil, Plus, Sparkles, UserPlus, Users } from "lucide-react";
import Avatar from "./Avatar.jsx";
import { activeNote } from "../lib/note.js";
import { api } from "../api.js";

// Notes row — a compact strip under search. Your own avatar leads with a
// clear add/edit affordance; friends with active notes follow in small
// speech bubbles that connect to their avatar. Note text wraps to two
// lines so the full note stays readable — the rail is capped in height
// only by the bubble itself, never by clipped text.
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
    <section className="shrink-0 px-2 pb-1 pt-1.5">
      <div className="mb-1 px-1.5">
        <h2 className="flex items-center gap-1.5 text-[9.5px] font-semibold uppercase tracking-[0.13em] text-muted">
          <Sparkles size={10} className="text-accent-text" aria-hidden />
          Notes
        </h2>
      </div>

      <div className="notes-scroll flex snap-x scroll-px-1 items-end gap-1 overflow-x-auto overscroll-x-contain px-1">
        <button
          type="button"
          onClick={onOpenNote}
          title={mine ? "Edit your note" : "Leave a note"}
          className="group flex w-[92px] shrink-0 snap-start flex-col items-center gap-1"
        >
          <span
            className={`relative flex min-h-[38px] w-[86px] items-center justify-center rounded-[13px] px-2 py-1 text-center text-[10.5px] font-medium leading-[1.3] tracking-tight transition ${
              mine
                ? "bg-accent-surface text-ink ring-1 ring-accent/25"
                : "border border-dashed border-line/80 text-muted group-hover:border-accent/40 group-hover:bg-accent/10 group-hover:text-accent-text"
            }`}
          >
            <span className="line-clamp-2 w-full break-words">
              {mine ? [mine.emoji, mine.text].filter(Boolean).join(" ") : "Add a note"}
            </span>
            <span
              aria-hidden
              className={`absolute -bottom-[3px] left-1/2 h-[7px] w-[7px] -translate-x-1/2 rotate-45 rounded-[2px] ${
                mine
                  ? "bg-accent-surface"
                  : "bg-shell group-hover:bg-accent/10"
              }`}
            />
          </span>
          <span className="relative inline-flex">
            <Avatar
              user={me}
              size={42}
              ringClass={mine ? "ring-2 ring-accent/30 ring-offset-2 ring-offset-shell" : ""}
            />
            <span
              aria-hidden
              className="absolute -bottom-0.5 -right-0.5 grid h-[18px] w-[18px] place-items-center rounded-full border-2 border-shell bg-accent text-white shadow-sm"
            >
              {mine ? <Pencil size={9} /> : <Plus size={11} />}
            </span>
          </span>
          <span className="w-[92px] truncate text-center text-[9.5px] font-semibold leading-none text-ink/75">Your note</span>
        </button>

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
              className="group flex w-[78px] shrink-0 snap-start flex-col items-center gap-1"
            >
              <span className="relative flex min-h-[30px] w-[74px] items-center justify-center rounded-[13px] bg-panel px-2 py-1 text-center text-[10.5px] font-medium leading-[1.3] tracking-tight text-ink/90 ring-1 ring-line/80 transition group-hover:bg-hover group-hover:ring-line">
                <span className="line-clamp-3 w-full break-words">{text}</span>
                <span
                  aria-hidden
                  className="absolute -bottom-[3px] left-1/2 h-[7px] w-[7px] -translate-x-1/2 rotate-45 rounded-[2px] bg-panel group-hover:bg-hover"
                />
              </span>
              <Avatar user={user} online={online} size={36} />
              <span className="w-[78px] truncate text-center text-[9.5px] font-semibold leading-none text-ink/70">{user.username}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

// "People you may know" discovery rail — suggestions stay tucked at the end
// of the conversation list instead of occupying prime sidebar real estate.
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
    <div className="mt-2 border-t border-line/60 pt-2">
      <p className="mb-2 flex items-center gap-1.5 px-2 text-[9.5px] font-semibold uppercase tracking-[0.13em] text-muted">
        <Users size={11} /> People you may know
      </p>
      <div className="slim-scroll -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {list.map((u) => {
          const online = u.status === "ONLINE";
          const rel =
            u.theyFollow === "accepted"
              ? "Follows you"
              : (u.mutuals ?? 0) > 0
                ? `${u.mutuals} mutual`
                : `@${u.username}`;
          return (
            <div key={u.id} className="flex w-[88px] shrink-0 flex-col items-center gap-1 rounded-[12px] bg-panel/60 p-2 ring-1 ring-line/60">
              <button
                type="button"
                onClick={() => onOpenProfile?.(u)}
                title={`View ${u.username}'s profile`}
                className="relative rounded-full transition hover:opacity-90 active:scale-95"
              >
                <Avatar user={u} online={online} size={42} />
              </button>
              <span className="flex w-full items-center justify-center gap-0.5">
                <span className="truncate text-[10px] font-semibold text-ink/85">{u.username}</span>
                {u.isPrivate && <Lock size={8} className="shrink-0 text-muted" />}
              </span>
              <span className="w-full truncate text-center text-[9px] text-muted">{rel}</span>
              <div className="mt-0.5 flex w-full gap-1">
                <button
                  type="button"
                  onClick={() => follow(u)}
                  disabled={busy[u.id]}
                  title={u.isPrivate ? "Request to follow" : "Follow"}
                  className="flex flex-1 items-center justify-center gap-1 rounded-md bg-accent px-1.5 py-1 text-[9.5px] font-semibold text-white transition hover:bg-accent-hover active:scale-95 disabled:opacity-60"
                >
                  <UserPlus size={9} />
                  {u.isPrivate ? "Request" : "Follow"}
                </button>
                <button
                  type="button"
                  onClick={() => onNewDM?.(u.id)}
                  title={`Message ${u.username}`}
                  className="grid h-[21px] w-[21px] shrink-0 place-items-center rounded-md border border-line bg-shell/60 text-muted transition hover:bg-hover hover:text-ink active:scale-95"
                >
                  <MessageSquare size={10} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
