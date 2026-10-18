import { X, MessageSquare, Ban, ShieldCheck } from "lucide-react";
import Avatar from "./Avatar.jsx";
import { lastSeenText } from "./MessageBubble.jsx";

// Lightweight profile card for any user you see in a conversation.
// Enriched with presence from the users list when available.
export default function UserProfileCard({ user, meId, sharedChannels = [], blocked = false, onClose, onMessage, onToggleBlock }) {
  if (!user) return null;
  const isMe = user.id === meId;
  return (
    <div
      className="fixed inset-0 z-50 grid animate-fade-in place-items-center bg-zinc-950/40 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Profile of ${user.username}`}
    >
      <div
        className="w-full max-w-xs rounded-3xl border border-zinc-200 bg-white p-6 text-center shadow-pop animate-pop-in dark:border-zinc-700 dark:bg-zinc-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-end">
          <button
            onClick={onClose}
            className="-mt-2 -mr-2 rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>
        <div className="-mt-6 flex justify-center">
          <Avatar user={user} online={user.status === "ONLINE" ? true : user.status === "OFFLINE" ? false : undefined} size={80} />
        </div>
        <h3 className="mt-3 text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">{user.username}</h3>
        <p className="mt-0.5 text-[13px] text-zinc-500 dark:text-zinc-400">
          {lastSeenText(user.lastSeen, user.status)}
        </p>
        {sharedChannels.length > 0 && (
          <p className="mt-3 text-[12px] text-zinc-400 dark:text-zinc-500">
            {sharedChannels.length === 1
              ? "Shares 1 conversation with you"
              : `Shares ${sharedChannels.length} conversations with you`}
          </p>
        )}
        {!isMe && onMessage && (
          <button
            onClick={() => onMessage(user.id)}
            className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 active:scale-[0.98]"
          >
            <MessageSquare size={16} /> Message
          </button>
        )}
        {!isMe && onToggleBlock && (
          <button
            onClick={() => onToggleBlock(!blocked)}
            className={`mt-2 inline-flex w-full items-center justify-center gap-2 rounded-2xl border py-2.5 text-sm font-semibold transition active:scale-[0.98] ${
              blocked
                ? "border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                : "border-red-200 bg-red-50 text-red-600 hover:bg-red-100 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300 dark:hover:bg-red-500/20"
            }`}
            title={blocked ? "Allow DMs again" : "Stop DMs with this user"}
          >
            {blocked ? <ShieldCheck size={16} /> : <Ban size={16} />}
            {blocked ? "Unblock" : "Block"} {user.username}
          </button>
        )}
        {isMe && (
          <span className="mt-4 inline-block rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
            This is you
          </span>
        )}
      </div>
    </div>
  );
}
