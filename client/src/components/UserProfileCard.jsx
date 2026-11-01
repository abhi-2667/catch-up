import { useEffect, useRef } from "react";
import { X, MessageSquare, Ban, ShieldCheck, UserPlus, UserCheck, Clock, Lock, Link2 } from "lucide-react";
import Avatar from "./Avatar.jsx";
import { lastSeenText } from "./MessageBubble.jsx";
import { toast } from "../lib/toast.js";
import { useFocusTrap } from "../lib/focusTrap.js";

// Instagram-style profile card for any user you see (message sender, search
// result, /u/:username deep link). Shows the follow relation with Accept /
// Decline for incoming requests, follower/following counts, a shareable
// profile link, and presence — masked to "Offline" by the server for private
// accounts you don't follow.
export default function UserProfileCard({
  user,
  meId,
  sharedChannels = [],
  blocked = false,
  onClose,
  onMessage,
  onToggleBlock,
  onFollow,
  onUnfollow,
  onAcceptFollow,
  onDeclineFollow,
}) {
  const cardRef = useRef(null);
  useFocusTrap(cardRef, !!user);

  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") onClose?.();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!user) return null;
  // server-enriched fields ride ON the user object (see App.refreshProfileCard)
  const counts = user.counts;
  const relation = user.relation;
  const isMe = user.id === meId;
  const iFollow = relation?.iFollow ?? "none";
  const theyFollow = relation?.theyFollow ?? "none";
  const incoming = theyFollow === "pending"; // they asked to follow ME

  async function shareProfile() {
    const url = `${window.location.origin}/u/${user.username}`;
    try {
      await navigator.clipboard.writeText(url);
      toast("Profile link copied", "success");
    } catch {
      // clipboard blocked (http/insecure context) — show the link instead
      toast(url, "success");
    }
  }

  // follow-state button: none -> Follow (or "Request" for private accounts),
  // pending -> "Requested" (click to unsend), accepted -> "Following"
  const followBtn =
    iFollow === "accepted"
      ? { label: "Following", icon: UserCheck, act: () => onUnfollow?.(user.id) }
      : iFollow === "pending"
        ? { label: "Requested", icon: Clock, act: () => onUnfollow?.(user.id) }
        : { label: user.isPrivate ? "Request" : "Follow", icon: UserPlus, act: () => onFollow?.(user.id) };
  const FollowIcon = followBtn.icon;

  return (
    <div
      className="fixed inset-0 z-50 grid animate-fade-in place-items-center bg-black/60 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Profile of ${user.username}`}
    >
      <div
        ref={cardRef}
        className="w-full max-w-[340px] rounded-2xl border border-line bg-shell p-5 text-center shadow-float animate-pop-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className="icon-btn-sm -mr-1 -mt-1" aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="-mt-5 flex justify-center">
          <Avatar
            user={user}
            online={user.status === "ONLINE" ? true : user.status === "OFFLINE" ? false : undefined}
            size={76}
            ringClass="ring-2 ring-line/70 ring-offset-2 ring-offset-shell"
          />
        </div>
        <h3 className="mt-3 flex items-center justify-center gap-1.5 text-[15px] font-semibold tracking-tight text-ink">
          {user.username}
          {user.isPrivate && (
            <span title="Private account">
              <Lock size={12} className="text-muted" />
            </span>
          )}
        </h3>
        <p className="mt-0.5 text-[10.5px] text-muted">{lastSeenText(user.lastSeen, user.status)}</p>

        {/* follower / following / mutual rooms */}
        <div className="mt-3 grid grid-cols-3 gap-1 rounded-xl border border-line/60 bg-raised/40 py-2.5">
          {[
            ["Followers", counts?.followers],
            ["Following", counts?.following],
            ["Mutuals", sharedChannels.length],
          ].map(([label, value]) => (
            <div key={label}>
              <p className="text-[13px] font-semibold tabular-nums text-ink">{value ?? "–"}</p>
              <p className="text-[8.5px] uppercase tracking-[0.1em] text-muted">{label}</p>
            </div>
          ))}
        </div>

        {sharedChannels.length > 0 && (
          <p className="mt-2 text-[10px] text-muted">
            {sharedChannels.length === 1
              ? "Shares 1 conversation with you"
              : `Shares ${sharedChannels.length} conversations with you`}
          </p>
        )}

        {/* incoming follow request — accept or decline right here */}
        {!isMe && incoming && (
          <div className="mt-3 rounded-xl border border-accent/20 bg-accent/[0.07] p-2.5 text-left">
            <p className="text-[10.5px] font-medium text-accent-text">Sent you a follow request</p>
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={() => onAcceptFollow?.(user.id)} className="btn-primary flex-1 px-2 py-1.5 text-[10.5px]">
                Accept
              </button>
              <button
                type="button"
                onClick={() => onDeclineFollow?.(user.id)}
                className="flex-1 rounded-lg border border-line py-1.5 text-[10.5px] font-semibold text-muted transition hover:bg-hover hover:text-ink active:scale-95"
              >
                Decline
              </button>
            </div>
          </div>
        )}

        {!isMe && !blocked && (
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={followBtn.act}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2 text-[11px] font-semibold transition active:scale-[0.98] ${
                iFollow === "accepted"
                  ? "border border-line bg-transparent text-muted hover:bg-hover hover:text-ink"
                  : "bg-accent text-white shadow-sm hover:bg-accent-hover"
              }`}
            >
              <FollowIcon size={14} /> {followBtn.label}
            </button>
            {onMessage && (
              <button
                type="button"
                onClick={() => onMessage(user.id)}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-line bg-transparent py-2 text-[11px] font-semibold text-muted transition hover:bg-hover hover:text-ink active:scale-[0.98]"
              >
                <MessageSquare size={14} /> Message
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={shareProfile}
          className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-line bg-transparent py-2 text-[10.5px] font-medium text-muted transition hover:bg-hover hover:text-ink active:scale-[0.98]"
          title={`Copy link to /u/${user.username}`}
        >
          <Link2 size={13} /> Share profile
        </button>

        {!isMe && onToggleBlock && (
          <button
            type="button"
            onClick={() => onToggleBlock(!blocked)}
            className={`mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl border py-2 text-[10.5px] font-semibold transition active:scale-[0.98] ${
              blocked
                ? "border-line bg-transparent text-muted hover:bg-hover hover:text-ink"
                : "border-red-500/25 bg-red-500/10 text-red-300 hover:bg-red-500/15"
            }`}
            title={blocked ? "Allow DMs again" : "Stop DMs with this user"}
          >
            {blocked ? <ShieldCheck size={14} /> : <Ban size={14} />}
            {blocked ? "Unblock" : "Block"} {user.username}
          </button>
        )}
        {isMe && (
          <span className="mt-3 inline-block rounded-full bg-accent/15 px-2.5 py-1 text-[9.5px] font-semibold text-accent-text">
            This is you
          </span>
        )}
      </div>
    </div>
  );
}
