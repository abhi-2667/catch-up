import { ArrowRight, Bell, Flag, Link2, RefreshCw, UserRoundPlus, Users } from "lucide-react";
import AppFooter from "./AppFooter.jsx";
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
          ? "flex min-h-[68px] items-center gap-3 px-[7px] py-2"
          : "flex min-h-[58px] items-center gap-3 px-3 py-3"}>
          <span className={sidebar ? "size-[44px] shrink-0 rounded-xl" : "size-[33px] shrink-0 rounded-lg"} />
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
    ? <ChannelAvatar channel={conversation} size={38} />
    : <Avatar user={conversation.peer ?? { username: conversation.name }} size={38} />;
}

function SummaryChip({ count, singular, plural, tone, onClick, label }) {
  return (
    <button type="button" onClick={onClick} className="overview-summary-chip">
      <span className={`overview-dot overview-tone-${tone}`} aria-hidden="true" />
      {label ?? `${count === undefined ? "…" : count} ${count === 1 ? singular : plural}`}
    </button>
  );
}

function AttentionSection({ title, list, empty, action, onAction, unavailable, children }) {
  return (
    <section aria-label={title}>
      <div className="flex items-center justify-between gap-2 px-4 pb-1 pt-3">
        <h4 className="text-xs font-semibold text-muted">{title}</h4>
        <button type="button" onClick={onAction} className="rounded px-1 py-1 text-xs font-medium text-accent-text hover:bg-hover">
          {list && list.count > list.items.length ? `See all ${list.count}` : action}
        </button>
      </div>
      {list ? list.count ? <div className="divide-y divide-line/60">{children}</div>
        : <p className="px-4 pb-4 pt-2 text-[13px] text-muted">{empty}</p>
        : unavailable ? <p className="px-4 pb-4 pt-2 text-[13px] text-muted">Overview unavailable.</p>
          : <div className="space-y-2 px-4 py-3" aria-hidden="true"><div className="skeleton h-3 w-3/4 rounded" /><div className="skeleton h-3 w-1/2 rounded" /></div>}
    </section>
  );
}

function OverviewRow({ title, detail, onClick, leading, trailing, tone = "blue" }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-hover">
      {leading}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-ink">{title}</span>
        <span className="mt-0.5 block truncate text-[12px] text-muted">{detail}</span>
      </span>
      {trailing ? <span className={`overview-date-tag overview-tone-${tone}`}>{trailing}</span>
        : <ArrowRight size={15} className="shrink-0 text-muted" aria-hidden="true" />}
    </button>
  );
}

function RowIcon({ icon: Icon, tone }) {
  return <span className={`overview-metric-icon overview-tone-${tone}`}><Icon size={17} strokeWidth={1.8} aria-hidden="true" /></span>;
}

function ContextCard({ title, items, empty, children, unavailable }) {
  return (
    <section className="overview-card" aria-label={title}>
      <h3 className="border-b border-line/70 px-4 py-3.5 font-display text-sm font-semibold text-ink">{title}</h3>
      {items ? items.length ? <div className="divide-y divide-line/60">{children}</div>
        : <p className="px-4 py-4 text-[13px] leading-relaxed text-muted">{empty}</p>
        : unavailable ? <p className="px-4 py-4 text-[13px] text-muted">Overview unavailable.</p>
          : <div className="space-y-2 p-4" aria-hidden="true"><div className="skeleton h-3 w-3/4 rounded" /><div className="skeleton h-3 w-1/2 rounded" /></div>}
    </section>
  );
}

function dueLabel(day, today) {
  if (!day) return "";
  if (day < today) return "Overdue";
  if (day === today) return "Today";
  if (day === localDay(1)) return "Tomorrow";
  return formatDueDate(day);
}

export default function InboxHome({ user, channels, loaded, error, onRetry, onOpen, onFindPeople, onNewGroup, onOpenFollowUps, onOpenDigest, overview, onJump, onOpenFollowUp }) {
  const requests = channels.filter((channel) => channel.isRequest && !channel.archived);
  const recent = channels.filter((channel) => !channel.isRequest && !channel.archived).slice(0, 5);
  const data = overview.data;
  const today = data?.day ?? localDay();
  const unavailable = overview.error && !data;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const date = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(new Date());
  const emptyAccount = loaded && !error && !overview.error && !!data && channels.length === 0
    && !data.unread.count && !data.pending.count && !data.deadlines.count && !data.reading?.length && !data.recentDecisions?.length;
  const showRecent = !loaded || !!error || !data || !(data.unread.count || data.pending.count || data.deadlines.count || data.reading?.length || data.recentDecisions?.length);
  const avatarFor = (item) => conversationIcon(channels.find((c) => c.id === item.channelId) ?? { id: item.channelId, name: item.name, isGroup: item.isGroup });

  async function copyMyProfile() {
    const url = profileLink(user.username);
    try {
      await navigator.clipboard.writeText(url);
      toast("Profile link copied", "success");
    } catch {
      toast(url);
    }
  }

  const chips = (
    <div className="flex flex-wrap items-center gap-2">
      <SummaryChip count={data?.unread.messageCount} singular="unread message" plural="unread messages" tone="blue" onClick={onOpenDigest} />
      <SummaryChip count={data?.pending.count} singular="pending follow-up" plural="pending follow-ups" tone="amber" onClick={onOpenFollowUps} />
      <SummaryChip count={data?.deadlines.count} singular="decision deadline" plural="decision deadlines" tone="teal" onClick={onOpenDigest} />
    </div>
  );

  return (
    <div className="slim-scroll flex h-full flex-col overflow-y-auto">
      <main className="flex flex-1 flex-col" aria-label="Your inbox">
      {emptyAccount ? (
        <div className="inbox-welcome mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center px-6 py-10 text-center">
          <div className="welcome-chat-illustration" aria-hidden="true">
            <span className="welcome-chat-orb" />
            <span className="welcome-chat-back"><span /><span /></span>
            <span className="welcome-chat-front"><span /><span /></span>
            <span className="welcome-chat-sparkle" />
          </div>
          <h2 id="inbox-overview-title" aria-label="Your inbox" className="mt-5 font-display text-[26px] font-semibold leading-tight tracking-tight text-ink">Welcome, {user.username}</h2>
          <p className="mt-3 max-w-[410px] text-[15px] leading-[23px] text-muted">
            Start your first conversation: choose <button type="button" aria-label="New chat – find by @username" onClick={onFindPeople} className="font-semibold text-ink hover:underline">New chat</button> and enter someone’s exact @username.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <SummaryChip label="Unread chats" tone="blue" onClick={onOpenDigest} />
            <SummaryChip label="Follow-ups" tone="amber" onClick={onOpenFollowUps} />
            <SummaryChip label="Decisions" tone="teal" onClick={onOpenDigest} />
          </div>
          <p className="mt-3 text-[13px] text-muted">They’ll show up here once you’re chatting.</p>
        </div>
      ) : (
      <div className="inbox-overview mx-auto w-full max-w-[1080px] flex-1 px-5 pb-10 pt-7 lg:px-9 lg:pt-8">
        <header className="inbox-overview-header">
          <div className="min-w-0">
            <h2 id="inbox-overview-title" aria-label="Your inbox" className="font-display text-[27px] font-semibold leading-tight tracking-[-0.03em] text-ink">{greeting}, {user.username}</h2>
            <p className="mt-1 text-sm text-muted">{date}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-ghost min-h-9" onClick={onFindPeople}><UserRoundPlus size={15} aria-hidden="true" /> Find by @username</button>
            <button type="button" className="btn-quiet min-h-9" onClick={onNewGroup}><Users size={16} aria-hidden="true" /> New group</button>
          </div>
        </header>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          {chips}
          <button type="button" aria-label="Refresh inbox overview" title="Refresh inbox overview" disabled={overview.pending} onClick={overview.refresh} className="icon-btn-sm">
            <RefreshCw size={16} className={overview.pending ? "animate-spin" : ""} aria-hidden="true" />
          </button>
        </div>
        {overview.error && <div role="alert" className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-warn/35 bg-shell px-3 py-2 text-sm text-muted">
          <span>Couldn’t refresh your overview.{data ? " Showing the last update." : ""}</span>
          <button type="button" className="font-medium text-accent-text" onClick={overview.refresh}>Retry overview</button>
        </div>}

        <div className="inbox-overview-grid mt-5">
          <div className="min-w-0 space-y-4">
            <section className="overview-card" aria-label="Needs your attention">
              <h3 className="border-b border-line/70 px-4 py-3.5 font-display text-[15px] font-semibold text-ink">Needs your attention</h3>
              <AttentionSection title="Unread chats" list={data?.unread} unavailable={unavailable} empty="You're all caught up. New unread messages will appear here." action="Catch up" onAction={onOpenDigest}>
                {data?.unread.items.map((item) => <OverviewRow key={item.channelId} title={item.isGroup ? item.name : `@${item.name}`}
                  leading={avatarFor(item)} detail={`${item.count} unread ${item.count === 1 ? "message" : "messages"}${item.preview ? " · " + item.preview : ""}`} onClick={() => onJump(item.channelId, item.messageId)} />)}
              </AttentionSection>
              <div className="border-t border-line/70">
                <AttentionSection title="Pending follow-ups" list={data?.pending} unavailable={unavailable} empty="No pending follow-ups." action="See all" onAction={onOpenFollowUps}>
                  {data?.pending.items.map((note) => <OverviewRow key={note.id} title={note.body} leading={<RowIcon icon={Bell} tone="amber" />}
                    detail={[note.channelName, note.remindAt && "Reminder " + formatReminder(note.remindAt)].filter(Boolean).join(" · ")}
                    trailing={dueLabel(note.dueOn, today)} tone={note.dueOn && note.dueOn <= today ? "amber" : "blue"} onClick={() => onOpenFollowUp(note.id)} />)}
                </AttentionSection>
              </div>
              <div className="border-t border-line/70">
                <AttentionSection title="Upcoming deadlines" list={data?.deadlines} unavailable={unavailable} empty="No assigned decisions due this week or overdue." action="See decisions" onAction={onOpenDigest}>
                  {data?.deadlines.items.map((item) => <OverviewRow key={item.id} title={decisionTitle(item)} leading={<RowIcon icon={Flag} tone="teal" />}
                    detail={item.channel?.name ?? "Group decision"} trailing={dueLabel(item.decisionDueOn?.slice(0, 10), today)}
                    tone={item.decisionDueOn?.slice(0, 10) < today ? "amber" : "teal"} onClick={() => onJump(item.channelId, item.id)} />)}
                </AttentionSection>
              </div>
            </section>
            {requests.length > 0 && <ContextCard title="Message requests" items={requests} empty="">
              {requests.slice(0, 4).map((request) => <OverviewRow key={request.id} title={request.name} detail="Message request" leading={conversationIcon(request)} onClick={() => onOpen(request.id)} />)}
            </ContextCard>}

            {showRecent && <section className="overview-card" aria-label="Recent conversations">
              <h3 className="border-b border-line/70 px-4 py-3.5 font-display text-sm font-semibold text-ink">Recent conversations</h3>
              <div className="divide-y divide-line/60" aria-busy={!loaded && !error}>
                {error && <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-muted" role="status">
                  <p>Couldn’t refresh your conversations.</p><button type="button" className="text-accent-text" onClick={onRetry}>Retry</button>
                </div>}
                {!loaded && !error && <InboxRowsLoading />}
                {loaded && recent.length === 0 && <p className="px-4 py-4 text-[13px] text-muted">No recent messages yet.</p>}
                {recent.map((channel) => <OverviewRow key={channel.id} title={channel.name} leading={conversationIcon(channel)}
                  detail={!channel.lastMessage ? "No messages yet" : channel.lastMessage.isDeleted ? "Message deleted" : channel.lastMessage.content || (channel.lastMessage.attachment ? "Attachment" : "Poll")}
                  trailing={listStamp(channel.lastMessage?.createdAt ?? channel.createdAt)} onClick={() => channel.unread && channel.firstUnreadId ? onJump(channel.id, channel.firstUnreadId) : onOpen(channel.id)} />)}
              </div>
            </section>}
          </div>
          <aside className="min-w-0 space-y-4" aria-label="Conversation context">
            <ContextCard title="Pick up where you left off" items={data?.reading} empty="Save a reading spot in a conversation to return to it here." unavailable={unavailable}>
              {data?.reading?.map((item) => <OverviewRow key={item.channelId} title={item.isGroup ? item.name : `@${item.name}`} leading={avatarFor(item)}
                detail={item.count ? `${item.count} ${item.count === 1 ? "message" : "messages"} since your reading spot` : "Saved reading spot"} onClick={() => onJump(item.channelId, item.messageId)} />)}
            </ContextCard>
            <ContextCard title="Recent group decisions" items={data?.recentDecisions} empty="Decisions marked in your groups appear here." unavailable={unavailable}>
              {data?.recentDecisions?.map((item) => <OverviewRow key={item.id} title={item.decisionOutcome || decisionTitle(item)} leading={<RowIcon icon={Flag} tone="blue" />}
                detail={[item.channel?.name, listStamp(item.decisionAt)].filter(Boolean).join(" · ")} onClick={() => onJump(item.channelId, item.id)} />)}
            </ContextCard>
            <button type="button" onClick={copyMyProfile} aria-label="Share your profile" className="inbox-overview-action overview-card">
              <Avatar user={user} size={34} />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink">@{user.username}</span><span className="block text-xs text-muted">Copy profile link</span></span>
              <Link2 size={16} className="shrink-0 text-muted" aria-hidden="true" />
            </button>
          </aside>
        </div>
      </div>
      )}
      </main>
      <AppFooter innerClassName="max-w-[1080px] px-5 lg:px-9" />
    </div>
  );
}
