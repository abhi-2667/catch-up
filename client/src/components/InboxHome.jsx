import { ArrowRight, BookOpenCheck, Link2, MessageSquarePlus, NotebookPen, UserRoundPlus, Users } from "lucide-react";
import Avatar from "./Avatar.jsx";
import ChannelAvatar from "./ChannelAvatar.jsx";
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
  const recent = channels.filter((channel) => !channel.isRequest && !channel.archived && channel.lastMessage).slice(0, 5);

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
      <div className="mx-auto w-full max-w-[1060px] px-5 pb-10 pt-7 lg:px-8 lg:pt-9">
        <section className="inbox-feature overflow-hidden rounded-2xl border">
          <div className="inbox-feature-copy relative z-10 flex min-w-0 flex-col justify-center p-5 lg:p-7">
            <h2 id="inbox-overview-title" className="font-display text-[32px] font-semibold leading-tight tracking-[-0.04em] lg:text-[40px]">Your inbox</h2>
            <p className="mt-2 max-w-[28ch] text-sm leading-relaxed">Pick up a conversation or find someone by @username.</p>
            <button type="button" className="inbox-find mt-5 inline-flex min-h-10 w-fit items-center gap-2 rounded-lg px-3.5 text-sm font-semibold" onClick={onFindPeople}>
              <UserRoundPlus size={17} aria-hidden="true" /> Find by @username
            </button>
          </div>
          <img className="inbox-feature-art" src="/illustrations/inbox-still-life.webp" width={1000} height={667}
            alt="" fetchpriority="high" />
        </section>

        <div className="mt-4 grid gap-2.5 min-[850px]:grid-cols-2 min-[1450px]:grid-cols-4">
          <button type="button" onClick={onOpenDigest} className="inbox-action accent-digest">
            <span className="inbox-action-icon"><BookOpenCheck size={18} aria-hidden="true" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-ink">Catch up</span>
              <span className="mt-0.5 block text-xs text-muted">Unread chats, deadlines and decisions</span>
            </span>
            <ArrowRight size={15} className="shrink-0 text-muted" aria-hidden="true" />
          </button>
          <button type="button" onClick={onOpenFollowUps} className="inbox-action accent-follow-up">
            <span className="inbox-action-icon"><NotebookPen size={18} aria-hidden="true" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-ink">Follow-ups</span>
              <span className="mt-0.5 block text-xs text-muted">Review your private next steps</span>
            </span>
            <ArrowRight size={15} className="shrink-0 text-muted" aria-hidden="true" />
          </button>
          <button type="button" onClick={onNewGroup} className="inbox-action accent-group">
            <span className="inbox-action-icon"><Users size={18} aria-hidden="true" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-ink">New group</span>
              <span className="mt-0.5 block text-xs text-muted">Invite people to a chat</span>
            </span>
            <ArrowRight size={15} className="shrink-0 text-muted" aria-hidden="true" />
          </button>
          <button type="button" onClick={copyMyProfile} className="inbox-action accent-profile">
            <span className="inbox-action-icon"><Link2 size={18} aria-hidden="true" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-ink">Share your profile</span>
              <span className="mt-0.5 block truncate text-xs text-muted">@{user.username}</span>
            </span>
            <ArrowRight size={15} className="shrink-0 text-muted" aria-hidden="true" />
          </button>
        </div>

        {requests.length > 0 && (
          <section className="mt-7" aria-label="Message requests overview">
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

        <section className="mt-7" aria-labelledby="recent-conversations-title">
          <h3 id="recent-conversations-title" className="mb-2.5 font-display text-[16px] font-semibold tracking-tight text-ink">Recent conversations</h3>
          <div className="divide-y divide-line rounded-lg border border-line bg-shell" aria-busy={!loaded && !error}>
            {error && (
              <div className="flex items-center gap-3 px-3 py-3 text-sm text-muted" role="status">
                <p className="flex-1">Couldn’t refresh your conversations.</p>
                <button type="button" className="text-accent-text" onClick={onRetry}>Retry</button>
              </div>
            )}
            {!loaded && !error && <InboxRowsLoading />}
            {loaded && recent.length === 0 && (
              <div className="flex items-center gap-3 px-3 py-4 text-sm text-muted">
                <MessageSquarePlus size={17} aria-hidden="true" />
                <p>No recent messages yet.</p>
              </div>
            )}
            {recent.map((channel) => (
              <button key={channel.id} type="button" onClick={() => onOpen(channel.id)} className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-hover">
                {conversationIcon(channel)}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">{channel.name}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted">
                    {channel.lastMessage.isDeleted ? "Message deleted" : channel.lastMessage.content || (channel.lastMessage.attachment ? "Attachment" : "Poll")}
                  </span>
                </span>
                {channel.unread > 0 && <span className="rounded-md bg-accent-surface px-2 py-1 text-xs text-accent-text">{channel.unread}</span>}
                <ArrowRight size={15} className="text-muted" aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
