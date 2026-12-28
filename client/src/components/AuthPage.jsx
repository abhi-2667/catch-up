import { useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AtSign, Eye, EyeOff, KeyRound, Loader2, MailCheck } from "lucide-react";
import { useAuth } from "../context/AuthContext.jsx";
import AccountLayout from "./AccountLayout.jsx";
import { authDestination } from "../lib/authDestination.js";

function SignupGuide() {
  return (
    <aside className="account-guide" aria-labelledby="signup-guide-title">
      <h2 id="signup-guide-title">After you sign up</h2>
      <ul>
        <li><MailCheck size={19} aria-hidden="true" /><div>
          <h3>Keep access to your inbox</h3>
          <p>Use an email address you can open for verification and password recovery.</p>
        </div></li>
        <li><AtSign size={19} aria-hidden="true" /><div>
          <h3>Find your people</h3>
          <p>Look up a teammate by their exact @username or share your own profile link.</p>
        </div></li>
      </ul>
    </aside>
  );
}

export default function AuthPage() {
  const { login, signup, error, setError } = useAuth();
  const { pathname, search, state } = useLocation();
  const navigate = useNavigate();
  const [mode, setMode] = useState("login");
  const submitting = useRef(false);
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState(state?.email ?? "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState("");
  const authRoute = pathname === "/signup" || pathname === "/signin";
  const creating = authRoute ? pathname === "/signup" : mode === "signup";
  const returnTo = authDestination(authRoute ? state?.returnTo : pathname + search);

  function switchMode() {
    if (authRoute) navigate(creating ? "/signin" : "/signup", { replace: true, state: { email: email.trim(), returnTo } });
    else setMode(creating ? "login" : "signup");
    setPassword("");
    setShowPassword(false);
    setError("");
  }

  async function onSubmit(event) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      const credentials = { email: email.trim(), password };
      const result = challenge
        ? await login({ tempToken: challenge, code: code.trim() })
        : creating ? await signup({ ...credentials, username: username.trim() }) : await login(credentials);
      if (result?.requires2FA) {
        setChallenge(result.tempToken);
        setPassword("");
      }
      if (result?.requiresEmailVerification) {
        navigate("/verify-email", { state: { email: email.trim(), returnTo, linkRequested: true } });
      }
    } catch {
      // AuthContext presents the error beside the form.
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const pendingLabel = challenge ? "Verifying your code…" : creating ? "Creating your account…" : "Signing in…";
  const heading = challenge ? "Verify your sign-in" : creating ? "Create your account" : "Sign in";
  const footer = challenge ? (
    <button type="button" className="auth-link" disabled={busy} onClick={() => { setChallenge(null); setCode(""); setError(""); }}>
      Use a different account
    </button>
  ) : (
    <p>{creating ? "Already have an account?" : "New to Catch Up?"}{" "}
      <button type="button" className="auth-link" onClick={switchMode} disabled={busy}>{creating ? "Sign in" : "Create account"}</button>
    </p>
  );

  return (
    <AccountLayout guide={creating && !challenge ? <SignupGuide /> : undefined} footer={footer}>
      {challenge && <span className="account-step-icon"><KeyRound size={21} aria-hidden="true" /></span>}
      <h1 id="auth-heading">{heading}</h1>
      {(challenge || creating || returnTo) && <p className="account-intro">
        {challenge ? "Enter the code for " + email.trim() + " from your authenticator app, or use a backup code."
          : creating ? "Your username helps teammates find you in Catch Up."
            : "Sign in to continue to the page you were opening."}
      </p>}
      <p className="sr-only" role="status">{busy ? pendingLabel : ""}</p>
      <form onSubmit={onSubmit} className="auth-fields" aria-busy={busy} aria-labelledby="auth-heading">
        {challenge ? (
          <label>
            <span className="auth-label">Verification code</span>
            <input disabled={busy} autoFocus autoComplete="one-time-code" value={code} minLength={6} maxLength={9} required
              onChange={(event) => setCode(event.target.value.replace(/[^A-Za-z0-9-]/g, "").slice(0, 9))}
              className="auth-input font-mono tracking-[0.15em]" placeholder="000 000" />
          </label>
        ) : (
          <>
            {creating && <label>
              <span className="auth-label">Username</span>
              <span className="account-handle">
                <span aria-hidden="true">@</span>
                <input value={username} onChange={(event) => setUsername(event.target.value)} disabled={busy}
                  autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={32} required
                  className="auth-input" placeholder="sam.lee" />
              </span>
            </label>}
            <label>
              <span className="auth-label">Email address</span>
              <input disabled={busy} type="email" value={email} onChange={(event) => setEmail(event.target.value)}
                autoComplete={creating ? "email" : "username"} maxLength={254} required className="auth-input" />
            </label>
            <div>
              <div className="account-label-row">
                <label htmlFor="auth-password" className="auth-label">Password</label>
                {!creating && <Link to="/forgot-password" state={{ email: email.trim(), returnTo }} className="auth-link">Forgot password?</Link>}
              </div>
              <div className="auth-password">
                <input disabled={busy} id="auth-password" type={showPassword ? "text" : "password"}
                  value={password} onChange={(event) => setPassword(event.target.value)}
                  autoComplete={creating ? "new-password" : "current-password"}
                  minLength={creating ? 15 : undefined} maxLength={creating ? 72 : 128} required className="auth-input"
                  aria-describedby={creating ? "auth-password-help" : undefined} />
                <button type="button" disabled={busy} aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-controls="auth-password" onClick={() => setShowPassword((shown) => !shown)} className="icon-btn h-8 w-8">
                  {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                </button>
              </div>
              {creating && <p id="auth-password-help" className="auth-help">Use 15–72 characters. A passphrase works well.</p>}
            </div>
          </>
        )}
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button type="submit" className="btn-primary auth-submit" disabled={busy}>
          {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
          {busy ? pendingLabel : challenge ? "Verify code" : creating ? "Create account" : "Sign in"}
        </button>
      </form>
    </AccountLayout>
  );
}
