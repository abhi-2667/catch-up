import { ArrowRight, BookOpenCheck, Link2, MessagesSquare, NotebookPen, UserRoundPlus, Users } from "lucide-react";
import Avatar from "./Avatar.jsx";
import ChannelAvatar from "./ChannelAvatar.jsx";
import { listStamp } from "./MessageBubble.jsx";
import { profileLink } from "../lib/profileLink.js";
import { toast } from "../lib/toast.js";

const placeholderWidths = [
  ["w-2/5", "w-3/4"],
  ["w-3/5", "w-1/2"],
  ["w-1/3", "w-2/3"],
  ["w-1/2", "w-3/5"],
];

export function InboxRowsLoading({ sidebar = false }) {
  return (
    <div aria-hidden="true" className={sidebar ? "inbox-row-skeleton" : "inbox-row-skeleton divide-y divide-line"}>
      {placeholderWidths.map(([nameWidth, previewWidth]) => (
        <div key={nameWidth} className={sidebar
          ? "flex min-h-[59px] items-center gap-2.5 px-2 py-2"
          : "flex min-h-[58px] items-center gap-3 px-3 py-3"}>
          <span className={sidebar ? "size-[38px] shrink-0 rounded-lg" : "size-[33px] shrink-0 rounded-lg"} />
          <div className="grid flex-1 gap-2">
            <span className={`h-2.5 rounded ${nameWidth}`} />
            <span className={`h-2 rounded ${previewWidth}`} />
          </div>
          <span className="mb-3 h-2 w-7 shrink-0 rounded" />
        </div>
      ))}
    </div>
  );
}

function conversationIcon(conversation) {
  return conversation.isGroup
    ? <ChannelAvatar channel={conversation} size={33} />
    : <Avatar user={conversation.peer ?? { username: conversation.name }} size={33} />;
}

export default function InboxHome({ user, channels, loaded, error, onRetry, onOpen, onFindPeople, onNewGroup, onOpenFollowUps, onOpenDigest }) {
  const requests = channels.filter((channel) => channel.isRequest && !channel.archived);
  const recent = channels.filter((channel) => !channel.isRequest && !channel.archived).slice(0, 5);

  async function copyMyProfile() {
    const url = profileLink(user.username);
    try {
      await navigator.clipboard.writeText(url);
      toast("Profile link copied", "success");
    } catch {
      toast(url);
    }
  }

  return (
    <main className="slim-scroll h-full overflow-y-auto" aria-labelledby="inbox-overview-title">
      <div className="inbox-overview mx-auto w-full max-w-[1080px] px-5 pb-10 pt-7 lg:px-8 lg:pt-9">
        <header className="inbox-overview-header border-b border-line pb-5">
          <div className="min-w-0">
            <h2 id="inbox-overview-title" className="font-display text-[28px] font-semibold leading-tight tracking-[-0.035em] text-ink">Your inbox</h2>
            <p className="mt-1 text-sm text-muted">Pick up a conversation or start something new.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-primary min-h-10" onClick={onFindPeople}>
              <UserRoundPlus size={16} aria-hidden="true" /> Find by @username
            </button>
            <button type="button" className="btn-ghost min-h-10" onClick={onNewGroup}>
              <Users size={16} aria-hidden="true" /> New group
            </button>
          </div>
        </header>
        <div className="inbox-overview-grid mt-6">
          <div className="min-w-0 space-y-6">
            {requests.length > 0 && (
              <section aria-label="Message requests overview">
                <h3 className="mb-2.5 font-display text-[16px] font-semibold tracking-tight text-ink">Message requests</h3>
                <div className="divide-y divide-line rounded-lg border border-line bg-shell">
                  {requests.slice(0, 4).map((request) => (
                    <button key={request.id} type="button" onClick={() => onOpen(request.id)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-hover">
                      {conversationIcon(request)}
                      <span className="min-w-0 flex-1 truncate text-sm text-ink">{request.name}</span>
                      <ArrowRight size={15} className="text-muted" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section aria-labelledby="recent-conversations-title">
              <h3 id="recent-conversations-title" className="mb-3 font-display text-[15px] font-semibold tracking-tight text-ink">Recent conversations</h3>
              <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-shell" aria-busy={!loaded && !error}>
                {error && (
                  <div className="flex items-center gap-3 px-3 py-3 text-sm text-muted" role="status">
                    <p className="flex-1">Couldn’t refresh your conversations.</p>
                    <button type="button" className="text-accent-text" onClick={onRetry}>Retry</button>
                  </div>
                )}
                {!loaded && !error && <InboxRowsLoading />}
                {loaded && recent.length === 0 && (
                  <div className="flex min-h-[238px] flex-col items-center justify-center px-6 py-9 text-center">
                    <span className="mb-4 grid size-12 place-items-center rounded-xl border border-line bg-accent-surface text-accent-text">
                      <MessagesSquare size={24} strokeWidth={1.65} aria-hidden="true" />
                    </span>
                    <p className="font-display text-base font-medium text-ink">No recent messages yet.</p>
                    <p className="mt-1.5 max-w-[34ch] text-sm leading-relaxed text-muted">Find someone by their exact @username to start a conversation.</p>
                  </div>
                )}
                {recent.map((channel) => (
                  <button key={channel.id} type="button" onClick={() => onOpen(channel.id)} className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-hover">
                    {conversationIcon(channel)}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink">{channel.name}</span>
                      <span className="mt-0.5 block truncate text-xs text-muted">
                        {!channel.lastMessage ? "No messages yet" : channel.lastMessage.isDeleted ? "Message deleted" : channel.lastMessage.content || (channel.lastMessage.attachment ? "Attachment" : "Poll")}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className="text-[11px] text-muted">{listStamp(channel.lastMessage?.createdAt ?? channel.createdAt)}</span>
                      {channel.unread > 0 && <span className="rounded-md bg-accent-surface px-2 py-0.5 text-xs text-accent-text">{channel.unread}</span>}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          </div>
          <aside className="min-w-0 space-y-6" aria-label="Inbox shortcuts">
            <section aria-labelledby="stay-on-top-title">
              <h3 id="stay-on-top-title" className="mb-3 font-display text-[15px] font-semibold tracking-tight text-ink">Stay on top of conversations</h3>
              <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-shell">
                <button type="button" onClick={onOpenDigest} className="inbox-overview-action">
                  <BookOpenCheck size={20} strokeWidth={1.7} className="shrink-0 text-accent-text" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-ink">Catch up</span>
                    <span className="mt-0.5 block text-[13px] leading-relaxed text-muted">Unread chats, decisions and deadlines</span>
                  </span>
                  <ArrowRight size={15} className="shrink-0 text-muted" aria-hidden="true" />
                </button>
                <button type="button" onClick={onOpenFollowUps} className="inbox-overview-action">
                  <NotebookPen size={20} strokeWidth={1.7} className="shrink-0 text-accent-text" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-ink">Follow-ups</span>
                    <span className="mt-0.5 block text-[13px] leading-relaxed text-muted">Your private reminders and next steps</span>
                  </span>
                  <ArrowRight size={15} className="shrink-0 text-muted" aria-hidden="true" />
                </button>
              </div>
            </section>
            <section aria-labelledby="profile-share-title">
              <h3 id="profile-share-title" className="mb-3 font-display text-[15px] font-semibold tracking-tight text-ink">Your profile</h3>
              <button type="button" onClick={copyMyProfile} aria-label="Share your profile" className="inbox-overview-action rounded-xl border border-line bg-shell">
                <Avatar user={user} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">@{user.username}</span>
                  <span className="mt-0.5 block text-xs text-muted">Copy your profile link</span>
                </span>
                <Link2 size={18} className="shrink-0 text-muted" aria-hidden="true" />
              </button>
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
}
