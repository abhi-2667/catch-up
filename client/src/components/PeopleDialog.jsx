import { useEffect, useRef, useState } from "react";
import { Check, Link2, Lock, MessageSquare, Search, UserRound, Users, X } from "lucide-react";
import { api } from "../api.js";
import { useFocusTrap } from "../lib/focusTrap.js";
import Avatar from "./Avatar.jsx";

function profileKey(query) {
  if (!/^(?:https?:\/\/|\/)/i.test(query)) return null;
  const url = new URL(query, window.location.origin);
  const match = /^\/u\/([^/]+)\/?$/.exec(url.pathname);
  if (url.origin !== window.location.origin || !match) throw new Error("Use a profile link from this Catch Up site.");
  return "@" + decodeURIComponent(match[1]).replace(/^@/, "");
}

export default function PeopleDialog({
  meId, onClose, onMessage, onGroup, onProfile, onInvite, excludedIds = [], initialMode = "direct",
}) {
  const dialog = useRef(null);
  const search = useRef(null);
  const [mode, setMode] = useState(initialMode);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [selected, setSelected] = useState([]);
  const [groupName, setGroupName] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const inviting = !!onInvite;
  const term = query.trim();
  const current = results?.term === term ? results : null;
  const matches = current?.users?.filter((person) => !excludedIds.includes(person.id));

  useFocusTrap(dialog, true);
  useEffect(() => {
    const previous = document.activeElement;
    search.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  useEffect(() => {
    if (!term) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      try {
        const key = profileKey(term);
        const users = key
          ? [(await api.userProfile(key, controller.signal)).user]
          : (await api.searchUsers(term, controller.signal)).users;
        if (!controller.signal.aborted) setResults({ term, users: users.filter((user) => user.id !== meId) });
      } catch (error) {
        if (!controller.signal.aborted) {
          setResults(error.status === 404 ? { term, users: [] } : { term, error: error.message });
        }
      }
    }, 230);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [term, meId, searchAttempt]);

  function retry() {
    setResults(null);
    setSearchAttempt((attempt) => attempt + 1);
  }

  async function submit(action) {
    if (busy) return;
    setActionError("");
    setBusy(true);
    try {
      await action();
      onClose();
    } catch (error) {
      setActionError(error.message || "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function togglePerson(person) {
    setSelected((previous) => previous.some((user) => user.id === person.id)
      ? previous.filter((user) => user.id !== person.id)
      : [...previous, person]);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={inviting ? "Add people" : "New chat"}
      className="fixed inset-0 z-[65] grid place-items-center bg-black/55 p-3 sm:p-5"
      onClick={() => !busy && onClose()}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div
        ref={dialog}
        className="dialog-panel flex max-h-[90dvh] w-full max-w-[460px] flex-col overflow-hidden rounded-2xl"
        onClick={(event) => event.stopPropagation()}
        aria-busy={busy}
      >
        <header className="flex items-start justify-between gap-3 px-5 pb-3 pt-4">
          <div>
            <h2 id="people-heading" className="mt-1 font-display text-[24px] leading-none tracking-[-0.015em] text-ink">
              {inviting ? "Add people" : mode === "group" ? "New group" : "New chat"}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">{mode === "group" ? (inviting ? "Invite people by their exact @username." : "Name your group, then add people by their exact @username.") : "Find someone using their full @username."}</p>
          </div>
          <button type="button" className="icon-btn-sm" aria-label="Close" onClick={onClose} disabled={busy}><X size={16} /></button>
        </header>

        {!inviting && <div className="flex gap-4 border-b border-line px-5" role="group" aria-label="Chat type">
          {[
            ["direct", "Direct message", MessageSquare],
            ["group", "New group", Users],
          ].map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              aria-pressed={mode === id}
              disabled={busy}
              onClick={() => {
                setMode(id);
                setActionError("");
                search.current?.focus();
              }}
              className={`flex min-h-10 items-center gap-1.5 border-b-2 px-1 text-[12.5px] font-medium transition-colors ${mode === id ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}
            >
              <Icon size={14} aria-hidden="true" /> {label}
            </button>
          ))}
        </div>}

        <div className="slim-scroll min-h-0 overflow-y-auto px-5 py-4">
          {!inviting && mode === "group" && <label className="mb-4 block text-sm font-medium text-ink">
            Group name
            <input form="create-group-form" className="field mt-2 min-h-10" value={groupName} onChange={(event) => setGroupName(event.target.value)} placeholder="Weekend plans" maxLength={60} required disabled={busy} />
          </label>}
          <label className="eyebrow block" htmlFor="find-people-input">Find people</label>
          <div className="mt-1.5 flex items-center gap-2.5 rounded-lg border border-line bg-app px-3 transition focus-within:border-accent focus-within:ring-[3px] focus-within:ring-accent/15">
            <Search className="shrink-0 text-muted" size={15} aria-hidden="true" />
            <input
              id="find-people-input"
              ref={search}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="@username or profile link"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              disabled={busy}
              className="h-10 w-full min-w-0 bg-transparent text-[13px] text-ink outline-none placeholder:text-muted/55 focus-visible:outline-none"
            />
            {term && <button type="button" disabled={busy} aria-label="Clear search" className="icon-btn-sm" onClick={() => { setQuery(""); search.current?.focus(); }}><X size={15} /></button>}
          </div>

          {mode === "group" && selected.length > 0 && (
            <ul aria-label="Selected people" className="mt-3 flex flex-wrap gap-1.5">
              {selected.map((user) => (
                <li key={user.id}>
                  <button type="button" aria-label={`Remove @${user.username}`} disabled={busy} onClick={() => togglePerson(user)} className="flex items-center gap-2 rounded-full border border-line bg-raised px-2 py-1 text-xs text-ink">
                    <Avatar user={user} size={20} /> @{user.username} <X size={13} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-4">
            {!term && <div className="rounded-lg border border-line bg-app px-4 py-5">
              <p className="text-sm font-semibold text-ink">Find someone you know</p>
              <p className="mt-1 text-sm leading-relaxed text-muted">Enter their full @username or paste a Catch Up profile link.</p>
            </div>}
            {term && !current && <p role="status" className="py-3 text-sm text-muted">Looking up profile…</p>}
            {term && current?.error && (
              <div className="flex items-start gap-3 py-3">
                <p role="alert" className="min-w-0 flex-1 text-[12.5px] text-muted">{current.error}</p>
                <button type="button" className="text-[12px] font-semibold text-accent-text" onClick={retry}>Retry</button>
              </div>
            )}
            {term && matches?.length === 0 && <p role="status" className="py-3 text-[12.5px] text-muted">{current.users.length ? "They’re already in this group." : "No matching profiles"}</p>}
            {term && matches?.length > 0 && (
              <ul aria-label="People" className="divide-y divide-line">
                {matches.map((person) => {
                  const picked = selected.some((user) => user.id === person.id);
                  return (
                    <li key={person.id} className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={mode === "direct" ? `Message @${person.username}` : `Select @${person.username}`}
                        aria-pressed={mode === "group" ? picked : undefined}
                        disabled={busy}
                        onClick={() => mode === "direct" ? submit(() => onMessage(person.id)) : togglePerson(person)}
                        className="flex min-h-14 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 text-left transition-colors hover:bg-hover"
                      >
                        <Avatar user={person} size={32} />
                        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink">@{person.username}</span>
                        {person.isPrivate && <Lock size={13} className="shrink-0 text-muted" aria-label="Private profile" />}
                        {mode === "direct" ? (
                          <MessageSquare size={15} aria-hidden="true" className="text-muted" />
                        ) : (
                          <span className={`inline-flex min-h-8 items-center gap-1 rounded-lg px-3 text-xs font-semibold ${picked ? "bg-accent-surface text-accent-text" : "bg-accent text-on-accent"}`} aria-hidden="true">
                            {picked ? <><Check size={13} /> Added</> : "Add"}
                          </span>
                        )}
                      </button>
                      {mode === "direct" && <button type="button" className="icon-btn" disabled={busy} aria-label={`View @${person.username}'s profile`} onClick={() => onProfile(person)}><UserRound size={15} /></button>}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

        </div>

        <footer className="border-t border-line px-5 py-3">
          {actionError && <p role="alert" className="mb-2 text-[12px] text-danger">{actionError}</p>}
          {inviting ? (
            <button type="button" className="btn-primary" disabled={busy || !selected.length}
              onClick={() => submit(() => onInvite(selected.map((person) => person.id)))}>
              {busy ? "Adding…" : "Add selected people"}
            </button>
          ) : mode === "group" ? (
            <form id="create-group-form" className="flex flex-wrap items-center justify-end gap-2" onSubmit={(event) => {
              event.preventDefault();
              if (groupName.trim() && selected.length) submit(() => onGroup(groupName.trim(), selected.map((user) => user.id)));
            }}>
              <span className="mr-auto text-xs text-muted">{selected.length} {selected.length === 1 ? "person" : "people"} added</span>
              <button type="button" disabled={busy} className="btn-ghost" onClick={onClose}>Cancel</button>
              <button type="submit" disabled={busy || !groupName.trim() || selected.length === 0} className="btn-primary">
                {busy ? "Creating…" : "Create group"}
              </button>
            </form>
          ) : <p className="flex items-center gap-2 text-[10.5px] text-muted"><Link2 size={13} aria-hidden="true" /> Ask for a profile link if you don’t know the username.</p>}
        </footer>
      </div>
    </div>
  );
}
