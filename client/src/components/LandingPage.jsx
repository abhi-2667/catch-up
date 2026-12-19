import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  AtSign,
  BarChart3,
  BookOpenCheck,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Command,
  Crown,
  Flag,
  Images,
  LayoutPanelTop,
  LockKeyhole,
  Moon,
  NotebookPen,
  Palette,
  PanelRight,
  Paperclip,
  Pencil,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Sun,
  UserPlus,
  WifiOff,
  X,
} from "lucide-react";
import Brand from "./Brand.jsx";
import { isDark, setTheme } from "../lib/theme.js";

const features = [
  {
    icon: BookOpenCheck,
    tone: "teal",
    tag: "Reading spot",
    title: "Come back to the right message",
    description: "Save your reading spot. Your inbox shows how many messages came after it so you pick up in context.",
  },
  {
    icon: NotebookPen,
    tone: "clay",
    tag: "Private notes",
    title: "Remember what you agreed to do",
    description: "Turn any message into a private follow-up, set a reminder, and reopen the original request when you need it.",
  },
  {
    icon: Flag,
    tone: "blue",
    tag: "Shared context",
    title: "Find decisions the whole group can see",
    description: "Mark the message where you agreed on a deadline or plan. Find it again in the group sidebar one click away.",
  },
  {
    icon: WifiOff,
    tone: "lilac",
    tag: "Offline outbox",
    title: "Keep sending when the connection drops",
    description: "Text and attachments queue safely on this device and send automatically once you reconnect.",
  },
];

const steps = [
  {
    number: "01",
    title: "Catch up at a glance",
    description: "Open your inbox overview or daily digest to see unread chats, reminders, and active decisions together.",
  },
  {
    number: "02",
    title: "Mark what matters",
    description: "Pin key notes, flag a group decision, or add a private follow-up straight from any message menu.",
  },
  {
    number: "03",
    title: "Stay in control",
    description: "Manage signed-in devices, enable two-factor auth, hide your activity status, and filter message requests.",
  },
];

const essentials = [
  { icon: Command, title: "Command palette", description: "Jump to chats, people, and actions with Ctrl/Cmd + K." },
  { icon: Search, title: "Full-text search", description: "Find older messages, mentions, and shared files quickly." },
  { icon: BarChart3, title: "Polls & pinned notes", description: "Vote on plans and keep important messages pinned." },
  { icon: ShieldCheck, title: "Two-factor security", description: "Authenticator codes, backup codes, and device sessions." },
  { icon: AtSign, title: "Exact @username", description: "No public directory—share your own profile link." },
  { icon: Palette, title: "Light & dark themes", description: "Comfortable contrast that adapts to your system." },
];

const workspaceViews = [
  {
    id: "overview",
    label: "Overview",
    icon: LayoutPanelTop,
    caption: "A conversation, your saved place, and the group’s latest decision.",
  },
  {
    id: "reading",
    label: "Reading spot",
    icon: BookOpenCheck,
    caption: "Resume reading takes you to the message you marked and counts what came after it.",
  },
  {
    id: "decisions",
    label: "Group decisions",
    icon: Flag,
    caption: "The sidebar keeps the latest decision one click from its original discussion.",
  },
];

function WorkspacePreview() {
  const [index, setIndex] = useState(0);
  const view = workspaceViews[index];
  const focusReading = view.id === "reading";
  const focusDecisions = view.id === "decisions";

  return (
    <figure className="landing-workspace" aria-label="Inside Catch Up">
      <div className="landing-workspace-toolbar" role="group" aria-label="Workspace view">
        <div className="landing-window-dots" aria-hidden="true">
          <span /><span /><span />
        </div>
        <div className="landing-workspace-tabs">
          {workspaceViews.map((item, position) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={index === position}
                onClick={() => setIndex(position)}
              >
                <Icon size={14} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div
        className="landing-mock"
        data-view={view.id}
        role="img"
        aria-label="Live preview of the Catch Up workspace showing the inbox, a saved reading spot inside Portfolio review, and the latest group decision in the sidebar."
      >
        {/* Left sidebar — matches current Sidebar.jsx */}
        <div className="landing-mock-sidebar" aria-hidden="true">
          <div className="landing-mock-brandbar">
            <span className="landing-mock-brand"><Brand /></span>
            <span className="landing-mock-newchat">
              <Pencil size={10} />
              New chat
            </span>
          </div>

          <div className="landing-mock-search">
            <Search size={11} className="shrink-0 text-muted" />
            <span className="flex-1 truncate">Search chats</span>
            <span className="landing-mock-filter">
              All <ChevronDown size={9} />
            </span>
          </div>

          <div className="landing-mock-list">
            <div className="landing-mock-row is-active">
              <span className="landing-mock-marker" />
              <span className="landing-mock-avatar tone-lilac">P</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-1">
                  <span className="truncate font-semibold text-ink">Portfolio review</span>
                  <span className="shrink-0 text-[9px] text-muted">2m</span>
                </span>
                <span className="mt-0.5 flex items-center gap-1 truncate text-[10px] text-muted">
                  <CheckCheck size={10} className="shrink-0 text-accent-text" />
                  <span className="truncate">I’ll share the updated slides</span>
                </span>
              </span>
            </div>

            <div className="landing-mock-row">
              <span className="landing-mock-avatar tone-teal">
                M
                <span className="landing-mock-online" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-1">
                  <span className="truncate font-semibold text-ink">@maya.lee</span>
                  <span className="shrink-0 text-[9px] text-muted">18m</span>
                </span>
                <span className="mt-0.5 flex items-center justify-between gap-1 text-[10px] text-muted">
                  <span className="truncate">Looks super clean now!</span>
                  <span className="landing-mock-badge">1</span>
                </span>
              </span>
            </div>

            <div className="landing-mock-row">
              <span className="landing-mock-avatar tone-clay">W</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-1">
                  <span className="truncate font-medium text-ink">Weekend trip</span>
                  <span className="shrink-0 text-[9px] text-muted">1h</span>
                </span>
                <span className="mt-0.5 block truncate text-[10px] text-muted">
                  jules.park: Train leaves at 8
                </span>
              </span>
            </div>
          </div>

          <div className="landing-mock-footer">
            <span className="landing-mock-avatar sm tone-blue">S</span>
            <span className="min-w-0 flex-1 truncate text-[10.5px] font-medium text-ink">@sam.lee</span>
            <ChevronsUpDown size={11} className="shrink-0 text-muted" />
          </div>
        </div>

        {/* Center conversation — matches current ChatView.jsx */}
        <div className="landing-mock-main" aria-hidden="true">
          <div className="landing-mock-header">
            <div className="flex min-w-0 items-center gap-2">
              <span className="landing-mock-avatar sm tone-lilac">P</span>
              <div className="min-w-0">
                <div className="truncate text-[11.5px] font-semibold leading-tight text-ink">Portfolio review</div>
                <div className="text-[9.5px] leading-tight text-muted">3 members</div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <span className="landing-mock-followup-btn">
                <NotebookPen size={10} />
                <span>Follow-ups</span>
              </span>
              <span className="landing-mock-iconbtn"><Search size={11} /></span>
              <span className="landing-mock-iconbtn"><PanelRight size={11} /></span>
            </div>
          </div>

          <div className={"landing-mock-reading" + (focusReading ? " is-highlighted" : "")}>
            <BookOpenCheck size={12} className="shrink-0 landing-mock-teal" />
            <span className="min-w-0 flex-1">
              <span className="block text-[10px] font-semibold leading-tight text-ink">Resume reading</span>
              <span className="block text-[9px] leading-tight text-muted">2 messages after</span>
            </span>
            <ArrowUpRight size={11} className="shrink-0 landing-mock-teal" />
            <X size={10} className="shrink-0 text-muted" />
          </div>

          <div className="landing-mock-thread">
            <div className="landing-mock-day">Today</div>

            <div className={"landing-mock-msg mine" + (focusReading ? " is-highlighted" : "")}>
              <p>Can we lock the portfolio review for Thursday?</p>
              <div className="landing-mock-chip reading">
                <BookOpenCheck size={9} />
                Your reading spot
              </div>
              <div className="landing-mock-meta">11:15 AM <Check size={9} /></div>
            </div>

            <div className="landing-mock-divider"><span>New messages</span></div>

            <div className={"landing-mock-msg theirs" + (focusDecisions ? " is-highlighted" : "")}>
              <span className="landing-mock-sender">jules.park</span>
              <p>Thursday at 2 PM works. Let’s use the revised layout.</p>
              <div className="landing-mock-chip decision">
                <Flag size={9} />
                Group decision
              </div>
              <div className="landing-mock-meta">11:16 AM</div>
            </div>

            <div className="landing-mock-msg mine">
              <p>I’ll share the updated slides and send the draft tonight.</p>
              <div className="landing-mock-meta">11:17 AM <CheckCheck size={9} /></div>
            </div>
          </div>

          <div className="landing-mock-composer">
            <Paperclip size={11} className="shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate">Message everyone in Portfolio review</span>
            <span className="landing-mock-send"><Send size={10} /></span>
          </div>
        </div>

        {/* Right context panel — matches current ChatView.jsx Group overview */}
        <div className="landing-mock-context" aria-hidden="true">
          <div className="landing-mock-context-head">
            <span>Group overview</span>
            <Settings2 size={11} className="text-muted" />
          </div>

          <div className="landing-mock-context-body">
            <div className="flex items-center gap-2">
              <span className="landing-mock-avatar sm tone-lilac">P</span>
              <div className="min-w-0">
                <div className="truncate text-[10.5px] font-semibold text-ink">Portfolio review</div>
                <div className="text-[9px] text-muted">3 members</div>
              </div>
            </div>

            <div className="landing-mock-rail-sec">
              <div className="landing-mock-rail-label">Shared context</div>
              <div className="landing-mock-rail-link">
                <Flag size={10} className="text-accent-text" />
                <span className="flex-1">Group decisions</span>
                <ChevronRight size={10} className="text-muted" />
              </div>

              <div className={"landing-mock-decision" + (focusDecisions ? " is-highlighted" : "")}>
                <span className="block text-[9px] font-medium text-muted">Latest decision</span>
                <span className="mt-0.5 block text-[10px] leading-snug text-ink">
                  Thursday at 2 PM works. Let’s use the revised layout.
                </span>
                <span className="mt-1 block text-[8.5px] text-muted">Owner: @jules.park · Due Thu</span>
              </div>

              <div className="landing-mock-rail-link">
                <Images size={10} className="text-accent-text" />
                <span className="flex-1">Shared files</span>
                <ChevronRight size={10} className="text-muted" />
              </div>
            </div>

            <div className="landing-mock-rail-sec">
              <div className="flex items-center justify-between gap-1">
                <span className="landing-mock-rail-label">Members</span>
                <span className="inline-flex items-center gap-0.5 text-[9px] font-semibold text-accent-text">
                  <UserPlus size={9} /> Invite
                </span>
              </div>
              <div className="landing-mock-member">
                <span className="landing-mock-avatar xs tone-teal">J</span>
                <span className="flex-1 truncate">@jules.park</span>
              </div>
              <div className="landing-mock-member">
                <span className="landing-mock-avatar xs tone-clay">M</span>
                <span className="flex-1 truncate">@maya.lee</span>
              </div>
              <div className="landing-mock-member">
                <span className="landing-mock-avatar xs tone-blue">S</span>
                <span className="flex-1 truncate">You</span>
                <Crown size={9} className="shrink-0 text-muted" />
              </div>
            </div>
          </div>
        </div>
      </div>

      <figcaption>
        <div className="landing-workspace-caption-row">
          <span className="landing-caption-dot" data-view={view.id} aria-hidden="true" />
          <span key={view.id} className="landing-workspace-caption" aria-live="polite">{view.caption}</span>
        </div>
      </figcaption>
    </figure>
  );
}

export default function LandingPage({ signedIn = false }) {
  const destination = signedIn ? "/" : "/signup";
  const action = signedIn ? "Open inbox" : "Create account";
  const shell = useRef(null);
  const workflow = useRef(null);
  const stepsSection = useRef(null);
  const essentialsSection = useRef(null);
  const [dark, setDark] = useState(() => isDark());

  useEffect(() => {
    const syncTheme = () => setDark(isDark());
    window.addEventListener("hearth:theme", syncTheme);
    return () => window.removeEventListener("hearth:theme", syncTheme);
  }, []);

  useEffect(() => {
    const targets = [workflow.current, stepsSection.current, essentialsSection.current].filter(Boolean);
    if (!targets.length || !("IntersectionObserver" in window) ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.dataset.entered = "true";
        observer.unobserve(entry.target);
      }
    }, { root: shell.current, threshold: 0.14 });
    for (const target of targets) observer.observe(target);
    return () => observer.disconnect();
  }, []);

  function toggleTheme() {
    setDark(setTheme(!dark));
  }

  return (
    <div className="landing-shell" ref={shell}>
      <header className="landing-nav-bar">
        <div className="landing-header">
          <Link to={signedIn ? "/welcome" : "/"} aria-label="Catch Up home"><Brand /></Link>
          <nav aria-label="Main navigation" className="flex items-center gap-2 sm:gap-4">
            <a href="#features" className="landing-nav-link hidden md:inline-flex">Features</a>
            <a href="#workflow" className="landing-nav-link hidden md:inline-flex">How it works</a>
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
            <p className="landing-eyebrow">
              <span className="landing-eyebrow-dot" aria-hidden="true" />
              Quiet, organized group chat
            </p>
            <h1 id="landing-title">Group chat you can <span>come back to.</span></h1>
            <p>Catch Up keeps your place, your follow-ups, and your group’s decisions easy to find—without turning every thread into noise.</p>
            <div className="landing-hero-actions">
              <Link to={destination} className="btn-primary landing-cta-primary">
                {action}
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <a href="#features" className="btn-ghost landing-cta-secondary">
                Explore features
                <ArrowDown size={15} aria-hidden="true" />
              </a>
            </div>
            <ul className="landing-hero-highlights" aria-label="Highlights">
              <li><WifiOff size={14} aria-hidden="true" />Offline-ready queue</li>
              <li><LockKeyhole size={14} aria-hidden="true" />2FA &amp; device control</li>
              <li><AtSign size={14} aria-hidden="true" />Exact @username discovery</li>
            </ul>
          </div>
          <WorkspacePreview />
        </section>

        <section ref={workflow} id="features" className="landing-workflow" aria-labelledby="workflow-title">
          <div className="landing-section-head">
            <span className="landing-section-kicker">Core workflow</span>
            <h2 id="workflow-title">Built for what happens after you send.</h2>
            <p>Most chat apps bury plans under newer replies. Catch Up gives context a permanent home beside the conversation.</p>
          </div>
          <ul className="landing-feature-grid">
            {features.map(({ icon: Icon, tone, tag, title, description }) => (
              <li key={title} className="landing-feature-card" data-tone={tone}>
                <div className="landing-feature-top">
                  <span className="landing-step-icon"><Icon size={19} aria-hidden="true" /></span>
                  <span className="landing-feature-tag">{tag}</span>
                </div>
                <h3>{title}</h3>
                <p>{description}</p>
              </li>
            ))}
          </ul>
        </section>

        <section ref={stepsSection} id="workflow" className="landing-steps" aria-labelledby="steps-title">
          <div className="landing-section-head">
            <span className="landing-section-kicker">How it works</span>
            <h2 id="steps-title">Calm conversations in three habits.</h2>
          </div>
          <ol className="landing-steps-grid">
            {steps.map((step) => (
              <li key={step.number} className="landing-step-card">
                <span className="landing-step-number" aria-hidden="true">{step.number}</span>
                <h3>{step.title}</h3>
                <p>{step.description}</p>
              </li>
            ))}
          </ol>
        </section>

        <section ref={essentialsSection} className="landing-essentials" aria-labelledby="essentials-title">
          <div className="landing-section-head">
            <span className="landing-section-kicker">Everything included</span>
            <h2 id="essentials-title">Fast everyday tools, thoughtfully kept quiet.</h2>
          </div>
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

        <section className="landing-cta-wrap" aria-labelledby="landing-cta-title">
          <div className="landing-cta">
            <div>
              <h2 id="landing-cta-title">Ready to pick up where you left off?</h2>
              <p>Create an account in under a minute and keep every conversation easy to revisit.</p>
            </div>
            <div className="landing-cta-actions">
              <Link to={destination} className="btn-primary landing-cta-primary">
                {action}
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
              {!signedIn && <Link to="/signin" className="btn-ghost">Sign in</Link>}
            </div>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-footer-brand">
          <Brand />
          <p>Find people by their exact @username or share your profile link.</p>
        </div>
        <div className="landing-footer-links">
          <a href="#features" className="landing-nav-link">Features</a>
          <a href="#workflow" className="landing-nav-link">How it works</a>
          <Link to={signedIn ? "/" : "/signin"} className="landing-nav-link">
            {signedIn ? "Open inbox" : "Sign in"}
          </Link>
        </div>
      </footer>
    </div>
  );
}
