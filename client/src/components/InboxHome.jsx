import { ArrowRight, CalendarDays, Link2, MessagesSquare, NotebookPen, RefreshCw, UserRoundPlus, Users } from "lucide-react";
import Avatar from "./Avatar.jsx";
import ChannelAvatar from "./ChannelAvatar.jsx";
import { listStamp } from "./MessageBubble.jsx";
import { formatDueDate, formatReminder, localDay } from "./FollowUpSchedule.jsx";
import { decisionTitle } from "./GroupDecisions.jsx";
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

function OverviewPanel({ title, icon: Icon, list, empty, detail, action, onAction, children, tone = "blue", unavailable }) {
  return (
    <section className="overflow-hidden rounded-xl border border-line bg-shell" aria-label={title}>
      <header className="flex items-center gap-3 border-b border-line px-4 py-3.5">
        <span className={`overview-metric-icon overview-tone-${tone}`}><Icon size={19} strokeWidth={1.8} aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-sm font-semibold text-ink">{title}</h3>
          <p className="mt-0.5 text-xs text-muted">{detail}</p>
        </div>
        {list ? <span className="font-display text-2xl font-semibold tabular-nums text-ink">{list.count}</span>
          : unavailable ? <span className="text-xl text-muted">—</span> : <span className="skeleton h-7 w-8 rounded-md" aria-hidden="true" />}
      </header>
      {list ? list.count ? <div className="divide-y divide-line">{children}</div>
        : <p className="px-4 py-5 text-[13px] leading-relaxed text-muted">{empty}</p>
        : unavailable ? <p className="px-4 py-5 text-[13px] text-muted">Overview unavailable.</p>
          : <div className="space-y-2 px-4 py-4" aria-hidden="true"><div className="skeleton h-3 w-3/4 rounded" /><div className="skeleton h-3 w-1/2 rounded" /></div>}
      <button type="button" onClick={onAction} className="flex w-full items-center justify-between gap-2 border-t border-line px-4 py-2.5 text-left text-xs font-semibold text-accent-text hover:bg-hover">
        <span>{action}</span>
        {list && list.count > list.items.length && <span className="ml-auto font-normal text-muted">Showing {list.items.length} of {list.count}</span>}
        <ArrowRight size={14} className="shrink-0" aria-hidden="true" />
      </button>
    </section>
  );
}

function OverviewRow({ title, detail, onClick, overdue }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-hover">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-ink">{title}</span>
        <span className={`mt-0.5 block truncate text-xs ${overdue ? "text-warn" : "text-muted"}`}>{detail}</span>
      </span>
      <ArrowRight size={15} className="shrink-0 text-muted" aria-hidden="true" />
    </button>
  );
}

function dueLabel(day, today) {
  if (!day) return "";
  return day < today ? "Overdue · " + formatDueDate(day) : day === today ? "Due today" : "Due " + formatDueDate(day);
}

export default function InboxHome({ user, channels, loaded, error, onRetry, onOpen, onFindPeople, onNewGroup, onOpenFollowUps, onOpenDigest, overview, onJump, onOpenFollowUp }) {
  const requests = channels.filter((channel) => channel.isRequest && !channel.archived);
  const recent = channels.filter((channel) => !channel.isRequest && !channel.archived).slice(0, 5);
  const data = overview.data;
  const today = data?.day ?? localDay();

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
            <p className="mt-1 text-sm text-muted">Your conversations, reminders and upcoming commitments.</p>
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
        <div className="mt-5 flex items-center justify-between gap-3">
          <h3 className="font-display text-base font-semibold tracking-tight text-ink">Needs your attention</h3>
          <button type="button" aria-label="Refresh inbox overview" title="Refresh inbox overview" disabled={overview.pending} onClick={overview.refresh} className="icon-btn-sm">
            <RefreshCw size={16} className={overview.pending ? "animate-spin" : ""} aria-hidden="true" />
          </button>
        </div>
        {overview.error && <div role="alert" className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-warn/35 bg-shell px-3 py-2 text-sm text-muted">
          <span>Couldn’t refresh your overview.{data ? " Showing the last update." : ""}</span>
          <button type="button" className="font-medium text-accent-text" onClick={overview.refresh}>Retry overview</button>
        </div>}
        <div className="inbox-overview-grid mt-6">
          <div className="min-w-0 space-y-6">
            <OverviewPanel title="Unread chats" icon={MessagesSquare} list={data?.unread} unavailable={overview.error && !data} detail="Conversations waiting for you" empty="You're all caught up. New unread messages will appear here." action="Open catch up" onAction={onOpenDigest}>
              {data?.unread.items.map((item) => <OverviewRow key={item.channelId} title={item.isGroup ? item.name : `@${item.name}`}
                detail={`${item.count} unread ${item.count === 1 ? "message" : "messages"}`} onClick={() => onJump(item.channelId, item.messageId)} />)}
            </OverviewPanel>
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
                  <div className="flex min-h-[154px] flex-col items-center justify-center px-6 py-6 text-center">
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
          <aside className="min-w-0 space-y-4" aria-label="Your commitments">
            <OverviewPanel title="Pending follow-ups" icon={NotebookPen} tone="teal" list={data?.pending} unavailable={overview.error && !data} detail="Private next steps" empty="No pending follow-ups. Save a message as a follow-up to revisit it later." action="Open follow-ups" onAction={onOpenFollowUps}>
              {data?.pending.items.map((note) => <OverviewRow key={note.id} title={note.body} overdue={note.dueOn && note.dueOn < today}
                detail={[note.channelName, dueLabel(note.dueOn, today) || (note.remindAt ? `Reminder ${formatReminder(note.remindAt)}` : "No due date")].filter(Boolean).join(" · ")}
                onClick={() => onOpenFollowUp(note.id)} />)}
            </OverviewPanel>
            <OverviewPanel title="Upcoming deadlines" icon={CalendarDays} tone="amber" list={data?.deadlines} unavailable={overview.error && !data} detail="Assigned decisions · next 7 days and overdue" empty="No upcoming or overdue decisions assigned to you." action="Open catch up" onAction={onOpenDigest}>
              {data?.deadlines.items.map((item) => <OverviewRow key={item.id} title={decisionTitle(item)} overdue={item.decisionDueOn?.slice(0, 10) < today}
                detail={[item.channel?.name, dueLabel(item.decisionDueOn?.slice(0, 10), today)].filter(Boolean).join(" · ")} onClick={() => onJump(item.channelId, item.id)} />)}
            </OverviewPanel>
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
