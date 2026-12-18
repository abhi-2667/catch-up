import { useEffect, useRef } from "react";
import { Ban, Link2, Lock, MessageSquare, ShieldCheck, X } from "lucide-react";
import Avatar from "./Avatar.jsx";
import { toast } from "../lib/toast.js";
import { useFocusTrap } from "../lib/focusTrap.js";
import { profileLink } from "../lib/profileLink.js";

export default function UserProfileCard({ user, meId, sharedChannels = [], blocked, onClose, onMessage, onToggleBlock }) {
  const cardRef = useRef(null);
  useFocusTrap(cardRef, true);
  useEffect(() => {
    const previous = document.activeElement;
    cardRef.current?.querySelector("button")?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  const isMe = user.id === meId;

  async function shareProfile() {
    const url = profileLink(user.username);
    try {
      await navigator.clipboard.writeText(url);
      toast("Profile link copied", "success");
    } catch {
      toast(url);
    }
  }

  return (
    <div className="fixed inset-0 z-[66] grid place-items-center bg-black/55 p-4" onClick={onClose}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}>
      <section ref={cardRef} role="dialog" aria-modal="true" aria-label={"Profile of " + user.username}
        className="dialog-panel w-full max-w-sm overflow-hidden" onClick={(event) => event.stopPropagation()}>
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <p className="text-sm font-semibold text-ink">Profile</p>
          <button type="button" onClick={onClose} className="icon-btn-sm" aria-label="Close"><X size={17} /></button>
        </header>
        <div className="px-5 py-5">
          <div className="flex items-center gap-3.5">
            <Avatar user={user} size={54} />
            <div className="min-w-0">
              <h2 className="break-words font-display text-xl font-semibold tracking-tight text-ink">@{user.username}</h2>
              <p className="mt-1 flex items-center gap-1.5 text-sm text-muted">
                {user.isPrivate && <Lock size={13} aria-hidden="true" />}
                {isMe ? "Your profile" : user.isPrivate ? "Activity hidden" : "Catch Up profile"}
              </p>
            </div>
          </div>
          {!isMe && sharedChannels.length > 0 && (
            <p className="mt-4 text-sm text-muted">{sharedChannels.length} shared {sharedChannels.length === 1 ? "conversation" : "conversations"}</p>
          )}
          <div className="mt-5 flex flex-wrap gap-2">
            {!isMe && !blocked && <button type="button" className="btn-primary flex-1" onClick={() => onMessage(user.id)}><MessageSquare size={15} /> Message</button>}
            <button type="button" className="btn-ghost flex-1" onClick={shareProfile}><Link2 size={15} /> Copy profile link</button>
          </div>
        </div>
        {!isMe && <footer className="border-t border-line px-5 py-2">
          <button type="button" className={"btn-quiet -ml-2 justify-start " + (blocked ? "" : "text-danger")} onClick={() => onToggleBlock(!blocked)}>
            {blocked ? <ShieldCheck size={14} /> : <Ban size={14} />} {blocked ? "Unblock" : "Block"}
          </button>
        </footer>}
      </section>
    </div>
  );
}
