import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowRight, ArrowUpRight, AtSign, BookOpenCheck, Check, CheckCheck, ChevronDown, ChevronRight, ChevronsUpDown, Crown, Flag, LayoutPanelTop, LockKeyhole, MessageCircle, Moon, NotebookPen, Paperclip, Pencil, Search, Send, Settings2, ShieldCheck, Sun, WifiOff } from "lucide-react";
import Brand from "./Brand.jsx";
import { isDark, setTheme } from "../lib/theme.js";

const essentials = [
  { icon: WifiOff, title: "Offline outbox", description: "Queued messages and attachments survive refreshes and retry on reconnect." },
  { icon: ShieldCheck, title: "Account security", description: "Verified email, password recovery, two-factor authentication and device sessions." },
  { icon: AtSign, title: "Private discovery", description: "Find people by their exact handle or profile link, with message requests and blocking." },
];

const workspaceViews = [
  { id: "overview", label: "Inbox", icon: LayoutPanelTop, caption: "Unread conversations, personal follow-ups and assigned decisions in one place." },
  { id: "decisions", label: "Group decisions", icon: Flag, caption: "The group lead assigns a decision. The owner records an outcome that everyone in the group can see." },
  { id: "lead", label: "Contact lead", icon: Crown, caption: "Choose a group lead to start a private direct conversation. The group does not receive that message." },
  { id: "reading", label: "Reading spot", icon: BookOpenCheck, caption: "Resume reading takes you to the message you marked and counts what came after it." },
  { id: "followups", label: "Follow-ups", icon: NotebookPen, caption: "A personal reminder stays private, even when the original message belongs to a group." },
];

function PreviewAvatar({ letter, tone = "blue", small = false, group = false }) {
  return <span className={`landing-mock-avatar tone-${tone} ${small ? "sm" : ""} ${group ? "is-group" : ""}`}>{letter}</span>;
}

function PreviewRow({ letter, tone, name, detail, time, unread, active }) {
  return <div className={"landing-mock-row" + (active ? " is-active" : "")}>
    {active && <span className="landing-mock-marker" />}
    <PreviewAvatar letter={letter} tone={tone} group={!name.startsWith("@")} />
    <span className="min-w-0 flex-1">
      <span className="flex items-baseline justify-between gap-1"><span className="truncate font-semibold text-ink">{name}</span><span className="shrink-0 text-[10px] text-muted">{time}</span></span>
      <span className="mt-0.5 flex items-center justify-between gap-1 text-xs text-muted"><span className="truncate">{detail}</span>{unread && <span className="landing-mock-badge">{unread}</span>}</span>
    </span>
  </div>;
}

function PreviewAttention({ tone, icon: Icon, title, detail, date, groupLetter }) {
  return <div className="landing-preview-attention">
    {groupLetter ? <PreviewAvatar letter={groupLetter} tone="lilac" group /> : <span className={`overview-metric-icon overview-tone-${tone}`}><Icon size={17} /></span>}
    <span className="min-w-0 flex-1"><strong className="block truncate text-sm text-ink">{title}</strong><span className="block truncate text-xs text-muted">{detail}</span></span>
    {date && <span className={`overview-date-tag overview-tone-${tone}`}>{date}</span>}
  </div>;
}

function PreviewInbox() {
  return <div className="landing-preview-inbox">
    <div className="landing-preview-inbox-title"><div><h3>Good morning, Sam</h3><p>Monday, 21 December</p></div><span className="landing-mock-newchat"><AtSign size={13} /> Find by username</span></div>
    <div className="flex flex-wrap gap-2 pb-4">
      <span className="overview-summary-chip"><span className="overview-dot overview-tone-blue" />3 unread messages</span>
      <span className="overview-summary-chip"><span className="overview-dot overview-tone-amber" />1 follow-up</span>
      <span className="overview-summary-chip"><span className="overview-dot overview-tone-teal" />1 decision due</span>
    </div>
    <div className="landing-preview-inbox-grid">
      <section className="overview-card">
        <h4>Needs your attention</h4>
        <div className="landing-preview-section-label">Unread chats</div>
        <PreviewAttention icon={MessageCircle} tone="blue" groupLetter="P" title="Product team" detail="Maya: The review is ready." date="2 new" />
        <div className="landing-preview-section-label">Pending follow-ups</div>
        <PreviewAttention icon={NotebookPen} tone="amber" title="Send the final slides" detail="Private reminder · Product team" date="Today" />
        <div className="landing-preview-section-label">Upcoming deadlines</div>
        <PreviewAttention icon={Flag} tone="teal" title="Confirm the launch date" detail="Product team · Assigned to you" date="Thu" />
      </section>
      <div className="grid content-start gap-3">
        <section className="overview-card"><h4>Pick up where you left off</h4><PreviewAttention icon={BookOpenCheck} tone="blue" groupLetter="P" title="Product team" detail="3 messages since your reading spot" /></section>
        <section className="overview-card"><h4>Recent group decisions</h4><PreviewAttention icon={Flag} tone="blue" title="Use the revised layout" detail="Product team · Outcome published" /></section>
      </div>
    </div>
  </div>;
}

function PreviewConversation({ view }) {
  const privateChat = view === "lead" || view === "followups";
  return <>
    <div className="landing-mock-main">
      <div className="landing-mock-header">
        <div className="flex min-w-0 items-center gap-2"><PreviewAvatar letter={privateChat ? "M" : "P"} tone={privateChat ? "teal" : "lilac"} small group={!privateChat} />
          <div className="min-w-0"><strong className="block truncate text-sm text-ink">{privateChat ? "@maya.lee" : "Product team"}</strong><span className="text-xs text-muted">{privateChat ? "Direct message" : "3 members"}</span></div>
        </div>
        <div className="flex items-center gap-2"><span className="landing-mock-followup-btn"><NotebookPen size={14} /> <span>Follow-ups</span></span><Search size={15} className="text-muted" /></div>
      </div>
      {view === "reading" && <div className="landing-mock-reading"><BookOpenCheck size={16} className="landing-mock-teal" /><span className="flex-1"><strong className="block">Resume reading</strong><span className="text-muted">3 messages after</span></span><ArrowUpRight size={14} /></div>}
      {view === "followups" && <div className="landing-preview-reminder"><NotebookPen size={15} /><span className="flex-1">Private follow-up · Send the final slides</span><strong>Due today</strong></div>}
      {view === "lead" && <div className="landing-preview-private"><LockKeyhole size={14} /> Private conversation with a group lead</div>}
      <div className="landing-mock-thread">
        <div className="landing-mock-day">Today</div>
        {view === "decisions" ? <>
          <div className="landing-mock-msg theirs"><span className="landing-mock-sender">@maya.lee · Group lead</span>Can we confirm the launch date before Thursday?</div>
          <div className="landing-preview-decision-card"><span className="landing-mock-sender"><Flag size={14} /> Decision needed</span><strong>Confirm the launch date</strong><div className="flex flex-wrap gap-2"><span className="decision-assignment-tag">Assigned to you</span><span className="overview-date-tag overview-tone-teal">Due Thu</span></div><span className="landing-preview-decision-action">Decide</span><div className="landing-mock-meta">10:15 AM</div></div>
          <div className="landing-preview-outcome"><Check size={15} /><span><strong>Outcome shared with the group</strong><span className="block">Use the revised layout for Friday’s review.</span></span></div>
        </> : view === "reading" ? <>
          <div className="landing-mock-msg mine landing-preview-saved"><p>Is everyone ready for the final review?</p><span className="landing-mock-chip reading"><BookOpenCheck size={12} /> Your reading spot</span><div className="landing-mock-meta">10:12 AM <CheckCheck size={12} /></div></div>
          <div className="landing-mock-divider"><span>3 new messages</span></div>
          <div className="landing-mock-msg theirs"><span className="landing-mock-sender">@jules.park</span>I finished the revised layout.<div className="landing-mock-meta">10:14 AM</div></div>
          <div className="landing-mock-msg theirs"><span className="landing-mock-sender">@maya.lee</span>Let's review it before Thursday.<div className="landing-mock-meta">10:16 AM</div></div>
          <div className="landing-mock-msg mine">I’ll send the final deck.<div className="landing-mock-meta">10:17 AM <CheckCheck size={12} /></div></div>
        </> : view === "lead" ? <>
          <div className="landing-mock-msg mine">Could we discuss the deadline privately? I have a scheduling conflict.<div className="landing-mock-meta">10:22 AM <CheckCheck size={12} /></div></div>
          <div className="landing-mock-msg theirs">Of course. Let's work out a time that suits you.<div className="landing-mock-meta">10:24 AM</div></div>
        </> : <>
          <div className="landing-mock-msg theirs">Could you send the final slides before noon?<div className="landing-mock-meta">10:15 AM</div></div>
          <span className="landing-preview-private"><NotebookPen size={13} /> Follow-up saved · Only you can see this</span>
          <div className="landing-mock-msg mine">Yes, I’ll send them after the review.<div className="landing-mock-meta">10:16 AM <CheckCheck size={12} /></div></div>
        </>}
      </div>
      <div className="landing-mock-composer"><Paperclip size={15} className="text-muted" /><span className="min-w-0 flex-1 truncate">{privateChat ? "Private message to @maya.lee" : "Message everyone in Product team"}</span><span className="landing-mock-send"><Send size={13} /></span></div>
    </div>
    <aside className="landing-mock-context">
      <div className="landing-mock-context-head"><strong>{privateChat ? "Conversation" : "Group overview"}</strong><Settings2 size={15} className="text-muted" /></div>
      <div className="landing-mock-context-body">
        {privateChat ? <><div className="flex items-center gap-2"><PreviewAvatar letter="M" tone="teal" /><div><strong>@maya.lee</strong><span className="block text-xs text-muted">Direct message</span></div></div><div className="landing-mock-rail-sec"><span className="landing-mock-rail-label">Private context</span><div className="landing-mock-rail-link"><LockKeyhole size={14} /> Conversation is private</div></div></> : <>
          <div className="flex items-center gap-2"><PreviewAvatar letter="P" tone="lilac" group /><div><strong>Product team</strong><span className="block text-xs text-muted">3 members</span></div></div>
          <div className="landing-preview-lead-link"><Crown size={17} className="text-accent-text" /><div className="flex-1"><strong>Contact group lead</strong><span className="block text-xs text-muted">Private conversation</span></div><ChevronRight size={15} /></div>
          <div className="landing-mock-rail-sec"><div className="landing-mock-rail-label">Shared context</div><div className="landing-mock-rail-link"><Flag size={14} /> Group decisions</div><div className="landing-mock-decision"><span className="text-xs text-muted">Latest decision</span><strong className="mt-1 block">Confirm the launch date</strong><span className="text-xs text-muted">Assigned to you · Due Thu</span></div></div>
          <div className="landing-mock-rail-sec"><p className="landing-mock-rail-label">Members</p><div className="landing-mock-member"><PreviewAvatar letter="M" tone="teal" small /><span className="flex-1">@maya.lee</span><Crown size={14} /></div><div className="landing-mock-member"><PreviewAvatar letter="J" tone="clay" small />@jules.park</div><div className="landing-mock-member"><PreviewAvatar letter="S" small />You</div></div>
        </>}
      </div>
    </aside>
  </>;
}

function WorkspacePreview() {
  const [index, setIndex] = useState(0);
  const view = workspaceViews[index];
  return (
    <figure className="landing-workspace" aria-label="Inside Catch Up">
      <div className="landing-workspace-toolbar" role="group" aria-label="Workspace view">
        <span className="landing-preview-label">Example workspace</span>
        <div className="landing-workspace-tabs">
          {workspaceViews.map(({ id, label, icon: Icon }, position) => <button key={id} type="button" aria-pressed={index === position} onClick={() => setIndex(position)}><Icon size={15} aria-hidden="true" />{label}</button>)}
        </div>
      </div>
      <div className="landing-mock" data-view={view.id} role="img" aria-label={"Catch Up workspace: " + view.caption}>
        <div className="landing-mock-sidebar" aria-hidden="true">
          <div className="landing-mock-brandbar"><span className="landing-mock-brand"><Brand /></span><span className="landing-mock-newchat"><Pencil size={12} /> New chat</span></div>
          <div className="landing-mock-search"><Search size={14} /><span className="flex-1">Search chats</span><span className="landing-mock-filter">All <ChevronDown size={12} /></span></div>
          <div className="landing-mock-list">
            <PreviewRow letter="P" tone="lilac" name="Product team" detail="Maya: The review is ready." time="2m" unread="2" active={view.id === "decisions" || view.id === "reading"} />
            <PreviewRow letter="M" tone="teal" name="@maya.lee" detail="Let's talk after the meeting." time="18m" active={view.id === "lead" || view.id === "followups"} />
            <PreviewRow letter="D" tone="clay" name="Design review" detail="The updated files are attached." time="1h" unread="1" />
          </div>
          <div className="landing-mock-footer"><PreviewAvatar letter="S" small /><span className="flex-1 truncate text-sm">@sam.lee</span><ChevronsUpDown size={14} /></div>
        </div>
        <div className="landing-preview-body" aria-hidden="true">
          {view.id === "overview" ? <PreviewInbox /> : <PreviewConversation view={view.id} />}
        </div>
      </div>
      <figcaption><span key={view.id} className="landing-workspace-caption" aria-live="polite">{view.caption}</span></figcaption>
    </figure>
  );
}

export default function LandingPage({ signedIn = false }) {
  const destination = signedIn ? "/" : "/signup";
  const action = signedIn ? "Open inbox" : "Create account";
  const [dark, setDark] = useState(() => isDark());

  useEffect(() => {
    const syncTheme = () => setDark(isDark());
    window.addEventListener("hearth:theme", syncTheme);
    return () => window.removeEventListener("hearth:theme", syncTheme);
  }, []);

  function toggleTheme() {
    setDark(setTheme(!dark));
  }

  return (
    <div className="landing-shell">
      <header className="landing-nav-bar">
        <div className="landing-header">
          <Link to={signedIn ? "/welcome" : "/"} aria-label="Catch Up home"><Brand /></Link>
          <nav aria-label="Main navigation" className="flex items-center gap-2 sm:gap-4">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
              className="icon-btn h-9 w-9"
            >
              {dark ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
            </button>
            {!signedIn && <Link to="/signin" className="landing-nav-link px-1">Sign in</Link>}
            <Link to={destination} className="btn-primary">{action}</Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="landing-hero" aria-labelledby="landing-title">
          <div className="landing-hero-copy">
            <h1 id="landing-title">Group chat that <span>keeps work moving.</span></h1>
            <p>Keep group decisions, private follow-ups and unread conversations together, with a clear place for everything that needs your attention.</p>
            <div className="landing-hero-actions">
              <Link to={destination} className="btn-primary landing-cta-primary">
                {action}
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <a href="#workspace-preview" className="btn-ghost landing-cta-secondary">
                Explore the workspace
                <ArrowDown size={15} aria-hidden="true" />
              </a>
            </div>

          </div>
          <div id="workspace-preview"><WorkspacePreview /></div>
        </section>

        <section className="landing-essentials landing-trust-strip" aria-label="Privacy and reliability">
          <ul className="landing-essentials-grid">
            {essentials.map(({ icon: Icon, title, description }) => (
              <li key={title} className="landing-essential-item">
                <span className="landing-essential-icon"><Icon size={16} aria-hidden="true" /></span>
                <div>
                  <h3>{title}</h3>
                  <p>{description}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

      </main>

      <footer className="landing-footer landing-footer-simple">
        <p>© {new Date().getFullYear()} Catch Up</p>
        <a href="https://github.com/abhi-2667/catch-up" target="_blank" rel="noreferrer" className="landing-nav-link">Source code <ArrowUpRight size={14} aria-hidden="true" /></a>
      </footer>
    </div>
  );
}
