import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowRight, BookOpenCheck, Flag, LayoutPanelTop, NotebookPen, WifiOff } from "lucide-react";
import Brand from "./Brand.jsx";

const features = [
  [BookOpenCheck, "Come back to the right message", "Save your reading spot. Your inbox shows you how many messages came after it."],
  [NotebookPen, "Remember what you agreed to do", "Turn a message into a private follow-up, set a reminder, and reopen the original request when you need it."],
  [Flag, "Find decisions the whole group can see", "Mark the message where you agreed on a deadline or plan. Find it again in the group sidebar."],
  [WifiOff, "Keep sending when the connection drops", "Text and attachments queue on this device and send when you reconnect."],
];

const workspaceViews = [
  { id: "overview", label: "Overview", icon: LayoutPanelTop,
    caption: "A conversation, your saved place, and the group’s latest decision." },
  { id: "reading", label: "Reading spot", icon: BookOpenCheck,
    caption: "Resume reading takes you to the message you marked and counts what came after it." },
  { id: "decisions", label: "Group decisions", icon: Flag,
    caption: "The sidebar keeps the latest decision one click from its original discussion." },
];

function WorkspacePreview() {
  const image = useRef(null);
  const [index, setIndex] = useState(0);
  const [status, setStatus] = useState("loading");
  const [attempt, setAttempt] = useState(0);
  const view = workspaceViews[index];
  const source = attempt ? `/previews/workspace.jpg?retry=${attempt}` : "/previews/workspace.jpg";

  useEffect(() => {
    const preview = image.current;
    if (preview.complete) setStatus(preview.naturalWidth ? "ready" : "error");
  }, [source]);

  function retry() {
    setStatus("loading");
    setAttempt((previous) => previous + 1);
  }

  return (
    <figure className="landing-workspace" aria-label="Inside Catch Up">
      <div className="landing-workspace-toolbar" role="group" aria-label="Workspace view">
        {workspaceViews.map((item, position) => {
          const Icon = item.icon;
          return <button key={item.id} type="button" aria-pressed={index === position} disabled={status !== "ready"} onClick={() => setIndex(position)}>
            <Icon size={15} aria-hidden="true" />{item.label}
          </button>;
        })}
      </div>
      <div className="landing-workspace-stage" data-view={view.id} data-state={status} aria-busy={status === "loading"}>
        <div className="landing-workspace-image">
          <img key={source} ref={image} src={source} width={1300} height={650} fetchPriority="high"
            onLoad={() => setStatus("ready")} onError={() => setStatus("error")}
            aria-hidden={status !== "ready"}
            alt="The Catch Up workspace showing a saved reading spot inside a conversation and the group’s latest decision in the sidebar." />
          {view.id !== "overview" && <span key={view.id} className="landing-workspace-focus" aria-hidden="true" />}
        </div>
        <div className="landing-workspace-skeleton" aria-hidden="true">
          <div className="landing-skeleton-nav">
            <span /><span /><span /><span /><span />
          </div>
          <div className="landing-skeleton-chat">
            <span className="landing-skeleton-header" />
            <span className="landing-skeleton-message" /><span className="landing-skeleton-message" />
            <span className="landing-skeleton-message" /><span className="landing-skeleton-message" />
            <span className="landing-skeleton-composer" />
          </div>
          <div className="landing-skeleton-context">
            <span /><span /><span /><span />
          </div>
        </div>
      </div>
      <figcaption>
        {status === "error" ? (
          <div className="landing-workspace-error">
            <span role="status">The workspace preview couldn’t load.</span>
            <button type="button" onClick={retry}>Retry preview</button>
          </div>
        ) : (
          <>
            <span key={view.id} className="landing-workspace-caption" aria-live="polite">{view.caption}</span>
            {status === "loading" && <span role="status" className="sr-only">Loading workspace preview…</span>}
          </>
        )}
      </figcaption>
    </figure>
  );
}

export default function LandingPage({ signedIn = false }) {
  const destination = signedIn ? "/" : "/signup";
  const action = signedIn ? "Open inbox" : "Create account";
  const shell = useRef(null);
  const workflow = useRef(null);

  useEffect(() => {
    const section = workflow.current;
    if (!section || !("IntersectionObserver" in window) ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      section.dataset.entered = "true";
      observer.disconnect();
    }, { root: shell.current, threshold: 0.18 });
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="landing-shell" ref={shell}>
      <header className="landing-header">
        <Link to={signedIn ? "/welcome" : "/"} aria-label="Catch Up home"><Brand /></Link>
        <nav aria-label="Main navigation" className="flex items-center gap-3 sm:gap-5">
          <a href="#features" className="landing-nav-link hidden sm:inline-flex">Features</a>
          {!signedIn && <Link to="/signin" className="landing-nav-link">Sign in</Link>}
          <Link to={destination} className="btn-primary">{action}</Link>
        </nav>
      </header>
      <main>
        <section className="landing-hero" aria-labelledby="landing-title">
          <div className="landing-hero-copy">
            <h1 id="landing-title">Group chat you can <span>come back to.</span></h1>
            <p>Catch Up keeps your place, your follow-ups, and your group’s decisions easy to find.</p>
            <div className="landing-hero-actions">
              <Link to={destination} className="btn-primary">{action}<ArrowRight size={16} aria-hidden="true" /></Link>
              <a href="#features" className="landing-nav-link">Explore features<ArrowDown size={15} aria-hidden="true" /></a>
            </div>
          </div>
          <WorkspacePreview />
        </section>
        <section ref={workflow} id="features" className="landing-workflow" aria-labelledby="workflow-title">
          <h2 id="workflow-title">Built for what happens after you send.</h2>
          <ul>
            {features.map(([Icon, title, description]) => (
              <li key={title}>
                <span className="landing-step-icon"><Icon size={19} aria-hidden="true" /></span>
                <div><h3>{title}</h3><p>{description}</p></div>
              </li>
            ))}
          </ul>
        </section>
      </main>
      <footer className="landing-footer">
        <Brand />
        <p>Find people by their exact @username or share your profile link.</p>
        <Link to={signedIn ? "/" : "/signin"} className="landing-nav-link">{signedIn ? "Open inbox" : "Sign in"}</Link>
      </footer>
    </div>
  );
}
