import { Link } from "react-router-dom";
import { ArrowUpRight, LockKeyhole, WifiOff } from "lucide-react";
import Brand from "./Brand.jsx";

export default function AppFooter({ className = "", innerClassName = "" }) {
  const year = new Date().getFullYear();
  return (
    <footer className={`app-footer ${className}`.trim()}>
      <div className={`app-footer-inner ${innerClassName}`.trim()}>
        <div className="app-footer-brand">
          <Link to="/welcome" aria-label="Catch Up home" className="app-footer-home">
            <Brand />
          </Link>
          <p>Group chat that keeps work moving.</p>
        </div>
        <div className="app-footer-meta">
          <span className="app-footer-note"><LockKeyhole size={14} aria-hidden="true" /> Private by default</span>
          <span className="app-footer-note"><WifiOff size={14} aria-hidden="true" /> Works offline</span>
          <span className="app-footer-copy">© {year} Catch Up</span>
          <Link to="/welcome" className="app-footer-link">
            About Catch Up <ArrowUpRight size={14} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </footer>
  );
}
