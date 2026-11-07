import { useEffect, useRef } from "react";
import { X, MessageSquare, Ban, ShieldCheck, UserPlus, UserCheck, Clock, Lock, Link2, Sparkles } from "lucide-react";
import Avatar from "./Avatar.jsx";
import { lastSeenText } from "./MessageBubble.jsx";
import { toast } from "../lib/toast.js";
import { useFocusTrap } from "../lib/focusTrap.js";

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
  const counts = user.counts;
  const relation = user.relation;
  const isMe = user.id === meId;
  const iFollow = relation?.iFollow ?? "none";
  const theyFollow = relation?.theyFollow ?? "none";
  const incoming = theyFollow === "pending";

  async function shareProfile() {
    const url = `${window.location.origin}/u/${user.username}`;
    try {
      await navigator.clipboard.writeText(url);
      toast("Profile link copied", "success");
    } catch {
      toast(url, "success");
    }
  }

  const followBtn =
    iFollow === "accepted"
      ? { label: "Following", icon: UserCheck, act: () => onUnfollow?.(user.id) }
      : iFollow === "pending"
        ? { label: "Requested", icon: Clock, act: () => onUnfollow?.(user.id) }
        : { label: user.isPrivate ? "Request" : "Follow", icon: UserPlus, act: () => onFollow?.(user.id) };
  const FollowIcon = followBtn.icon;

  return (
    <div
      className="fixed inset-0 z-50 grid animate-fade-in place-items-center bg-black/75 p-4 backdrop-blur-md"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Profile of ${user.username}`}
    >
      <div
        ref={cardRef}
        className="frosted-card relative w-full max-w-[360px] overflow-hidden rounded-[28px] border border-blue-500/25 p-6 text-center shadow-2xl animate-pop-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Ambient header glow */}
        <div className="pointer-events-none absolute -left-10 -top-10 h-32 w-32 rounded-full bg-blue-600/20 blur-2xl" />
        <div className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-blue-400/10 blur-2xl" />

        <div className="relative flex justify-end">
          <button type="button" onClick={onClose} className="icon-btn-sm -mr-1 -mt-1" aria-label="Close">
            <X size={17} />
          </button>
        </div>

        {/* Profile Avatar */}
        <div className="-mt-3 flex justify-center">
          <Avatar
            user={user}
            online={user.status === "ONLINE" ? true : user.status === "OFFLINE" ? false : undefined}
            size={84}
            ringClass="ring-4 ring-blue-500/30 ring-offset-4 ring-offset-shell shadow-xl"
          />
        </div>

        <h3 className="mt-3.5 flex items-center justify-center gap-1.5 text-[17px] font-bold tracking-tight text-ink">
          {user.username}
          {user.isPrivate && (
            <span title="Private account">
              <Lock size={13} className="text-muted" />
            </span>
          )}
        </h3>
        <p className="mt-0.5 text-[11.5px] font-medium text-emerald-400">
          {lastSeenText(user.lastSeen, user.status)}
        </p>

        {/* Counts */}
        <div className="mt-4 grid grid-cols-3 gap-1 rounded-2xl border border-line/70 bg-raised/40 py-3 shadow-xs">
          {[
            ["Followers", counts?.followers],
            ["Following", counts?.following],
            ["Mutuals", sharedChannels.length],
          ].map(([label, value]) => (
            <div key={label}>
              <p className="text-[15px] font-extrabold tabular-nums text-ink">{value ?? "–"}</p>
              <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted">{label}</p>
            </div>
          ))}
        </div>

        {sharedChannels.length > 0 && (
          <p className="mt-2.5 text-[11px] text-muted">
            {sharedChannels.length === 1
              ? "Shares 1 conversation with you"
              : `Shares ${sharedChannels.length} conversations with you`}
          </p>
        )}

        {/* Incoming follow request banner */}
        {!isMe && incoming && (
          <div className="mt-3.5 rounded-2xl border border-blue-500/30 bg-blue-950/30 p-3 text-left">
            <p className="text-[11px] font-bold text-blue-300">Sent you a follow request</p>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => onAcceptFollow?.(user.id)}
                className="btn-primary flex-1 px-3 py-1.5 text-[11px] font-bold"
              >
                Accept
              </button>
              <button
                type="button"
                onClick={() => onDeclineFollow?.(user.id)}
                className="flex-1 rounded-xl border border-line py-1.5 text-[11px] font-semibold text-muted transition hover:bg-hover hover:text-white"
              >
                Decline
              </button>
            </div>
          </div>
        )}

        {/* Primary Action Buttons */}
        {!isMe && !blocked && (
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={followBtn.act}
              className={`flex flex-1 items-center justify-center gap-2 rounded-xl py-2.5 text-[12px] font-bold transition active:scale-[0.98] ${
                iFollow === "accepted"
                  ? "border border-line/80 bg-shell/80 text-muted hover:border-blue-500/40 hover:bg-hover hover:text-white"
                  : "bg-gradient-to-r from-blue-600 to-blue-700 text-white shadow-md shadow-blue-600/30 hover:from-blue-500 hover:to-blue-600"
              }`}
            >
              <FollowIcon size={15} /> {followBtn.label}
            </button>
            {onMessage && (
              <button
                type="button"
                onClick={() => onMessage(user.id)}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-line/80 bg-shell/80 py-2.5 text-[12px] font-bold text-ink transition hover:border-blue-500/40 hover:bg-hover hover:text-white active:scale-[0.98]"
              >
                <MessageSquare size={15} className="text-blue-400" /> Message
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={shareProfile}
          className="mt-2.5 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-line/80 bg-shell/60 py-2.5 text-[11.5px] font-semibold text-muted transition hover:border-blue-500/30 hover:bg-hover hover:text-white"
        >
          <Link2 size={14} className="text-blue-400" /> Share profile link
        </button>

        {!isMe && onToggleBlock && (
          <button
            type="button"
            onClick={() => onToggleBlock(!blocked)}
            className={`mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl border py-2 text-[11px] font-bold transition ${
              blocked
                ? "border-line bg-shell text-muted hover:bg-hover hover:text-white"
                : "border-red-500/25 bg-red-950/20 text-red-300 hover:bg-red-900/30"
            }`}
          >
            {blocked ? <ShieldCheck size={14} /> : <Ban size={14} />}
            {blocked ? "Unblock User" : "Block User"}
          </button>
        )}

        {isMe && (
          <span className="mt-4 inline-block rounded-full border border-blue-500/30 bg-blue-600/15 px-3 py-1 text-[10.5px] font-extrabold uppercase tracking-wider text-blue-300">
            This is you
          </span>
        )}
      </div>
    </div>
  );
}
