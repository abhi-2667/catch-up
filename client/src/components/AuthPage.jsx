import { useState } from "react";
import {
  MessageCircleHeart,
  Loader2,
  Eye,
  EyeOff,
  CheckCheck,
  ShieldCheck,
  ArrowRight,
  Wifi,
  SmilePlus,
  Paperclip,
  StickyNote,
  BarChart3,
  Lock,
  Sparkles,
  Zap,
} from "lucide-react";
import { useAuth } from "../context/AuthContext.jsx";

export default function AuthPage() {
  const { login, signup, error, setError } = useAuth();
  const [mode, setMode] = useState("login");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  // 2FA: after the password checks out, `challenge` holds the server's
  // short-lived temp token and we ask for the authenticator code.
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState("");

  const valid =
    (mode === "login" || username.trim().length >= 2) &&
    /.+@.+\..+/.test(email.trim()) &&
    password.length >= 6;

  async function onSubmit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      if (challenge) {
        const res = await login({ tempToken: challenge, code: code.trim() });
        if (res?.requires2FA) setChallenge(res.tempToken);
      } else {
        if (!valid) return;
        const res =
          mode === "login"
            ? await login({ email: email.trim(), password })
            : await signup({ username: username.trim(), email: email.trim(), password });
        if (res?.requires2FA) setChallenge(res.tempToken);
      }
    } catch {
      /* error surfaces via context */
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative grid min-h-screen place-items-center overflow-hidden bg-app px-4 py-8 text-ink selection:bg-blue-600/30 selection:text-white">
      {/* Ambient glowing blue & deep black aura */}
      <span aria-hidden="true" className="animated-blob animated-blob--a -left-20 -top-24 opacity-80" />
      <span aria-hidden="true" className="animated-blob animated-blob--b -right-20 top-1/4 opacity-75" />
      <span
        aria-hidden="true"
        className="animated-blob animated-blob--a -bottom-28 left-1/3 !h-72 !w-72 opacity-60"
      />

      {/* Background subtle grid pattern for tech aesthetic */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.035]"
        style={{
          backgroundImage: `radial-gradient(rgba(59, 130, 246, 0.4) 1px, transparent 1px)`,
          backgroundSize: "28px 28px",
        }}
        aria-hidden="true"
      />

      {/* Main glass card container */}
      <main
        className={`frosted-card relative mx-auto w-full max-w-[920px] rounded-[28px] border border-blue-500/20 p-6 sm:p-8 lg:p-10 ${
          challenge ? "max-w-[460px]" : "lg:grid lg:grid-cols-[1.1fr_1fr] lg:gap-12"
        }`}
      >
        {/* ---- Brand Showcase Column (Desktop) ---- */}
        {!challenge && (
          <section className="hidden flex-col justify-between gap-6 pr-2 lg:flex">
            <div>
              {/* Brand Header */}
              <div className="flex items-center gap-3">
                <span className="grid h-10 w-10 place-items-center rounded-2xl bg-gradient-to-br from-blue-500 to-blue-700 text-white shadow-lg shadow-blue-500/30 glow-accent">
                  <MessageCircleHeart size={21} strokeWidth={2.2} aria-hidden="true" />
                </span>
                <span className="text-[19px] font-bold tracking-tight text-ink">
                  Hearth<span className="text-blue-400">.</span>
                </span>
                <span className="ml-2 inline-flex items-center gap-1 rounded-full border border-blue-500/25 bg-blue-500/10 px-2.5 py-0.5 text-[10px] font-semibold text-blue-300">
                  <Zap size={10} className="text-blue-400" /> Real-time
                </span>
              </div>

              {/* Main Headline */}
              <div className="mt-7">
                <h1 className="text-[32px] font-extrabold leading-[1.15] tracking-tight text-ink">
                  Conversations that feel{" "}
                  <span className="bg-gradient-to-r from-blue-400 via-sky-300 to-blue-500 bg-clip-text text-transparent">
                    alive & fast.
                  </span>
                </h1>
                <p className="mt-3 max-w-[340px] text-[13px] leading-relaxed text-muted">
                  High-speed WebSockets, real-time presence, markdown, polls, and instant search — in an exquisite blue & black workspace.
                </p>
              </div>

              {/* Live Preview Card */}
              <div
                aria-hidden="true"
                className="mt-6 rounded-2xl border border-blue-500/20 bg-shell/80 p-4 shadow-xl backdrop-blur-xl"
              >
                <div className="flex items-center justify-between border-b border-line/60 pb-3">
                  <div className="flex items-center gap-2.5">
                    <span className="relative grid h-8 w-8 place-items-center rounded-full bg-blue-600/20 text-[12px] font-bold text-blue-300 ring-1 ring-blue-500/30">
                      J
                      <span className="presence-dot-live absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-shell bg-emerald-500" />
                    </span>
                    <div>
                      <p className="text-[12px] font-semibold text-ink">Juniper</p>
                      <p className="flex items-center gap-1 text-[10px] text-emerald-400 font-medium">
                        <Wifi size={10} /> Active now
                      </p>
                    </div>
                  </div>
                  <span className="rounded-full bg-blue-500/10 px-2 py-0.5 text-[9px] font-medium text-blue-300">
                    Design Room
                  </span>
                </div>

                <div className="mt-3 space-y-2">
                  <div className="flex justify-start">
                    <p className="max-w-[85%] rounded-2xl rounded-bl-sm border border-line/60 bg-raised/80 px-3.5 py-2 text-[12px] leading-snug text-ink shadow-sm">
                      Did you check the new dark theme? Looks clean 🚀
                    </p>
                  </div>
                  <div className="flex flex-col items-end">
                    <p className="message-bubble--mine max-w-[85%] rounded-2xl rounded-br-sm px-3.5 py-2 text-[12px] leading-snug text-white shadow-md">
                      Love the deep black and royal blue accent! ✨
                    </p>
                    <span className="mt-1 flex items-center gap-1 text-[10px] font-medium text-blue-300">
                      <CheckCheck size={12} className="text-sky-400" /> Seen just now
                    </span>
                  </div>
                </div>

                {/* Micro Poll preview widget */}
                <div className="mt-3 flex items-center justify-between rounded-xl border border-blue-500/25 bg-blue-950/40 px-3 py-2 text-[11px] text-blue-200">
                  <span className="flex items-center gap-2 font-medium">
                    <BarChart3 size={13} className="text-blue-400" />
                    Launch this week?
                  </span>
                  <span className="rounded-full bg-blue-600/30 px-2 py-0.5 text-[10px] font-bold text-blue-300">
                    94% Yes
                  </span>
                </div>
              </div>
            </div>

            {/* Bottom feature badges */}
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-muted">
              <span className="flex items-center gap-1.5 text-ink/80">
                <ShieldCheck size={14} className="text-blue-400" /> End-to-end Session
              </span>
              <span className="text-line">•</span>
              <span className="flex items-center gap-1.5 text-ink/80">
                <StickyNote size={14} className="text-blue-400" /> Quick Notes
              </span>
              <span className="text-line">•</span>
              <span className="flex items-center gap-1.5 text-ink/80">
                <SmilePlus size={14} className="text-blue-400" /> Live Reactions
              </span>
            </div>
          </section>
        )}

        {/* ---- Form Column ---- */}
        <section aria-labelledby="auth-heading" className="flex flex-col justify-center">
          <div className="mx-auto w-full max-w-[360px] lg:max-w-none">
            {/* Header icon */}
            <div className="mb-4 flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className="grid h-10 w-10 place-items-center rounded-2xl border border-blue-500/30 bg-blue-600/10 text-blue-400 shadow-sm shadow-blue-500/20"
              >
                {challenge ? <ShieldCheck size={20} /> : <MessageCircleHeart size={20} />}
              </span>
              <div>
                <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-blue-400">
                  {challenge ? "2FA Security" : mode === "login" ? "Welcome Back" : "Get Started"}
                </span>
                <h2 id="auth-heading" className="text-[24px] font-bold tracking-tight text-ink">
                  {challenge ? "Security Check" : mode === "login" ? "Sign in to Hearth" : "Create your account"}
                </h2>
              </div>
            </div>

            <p className="text-[12.5px] leading-relaxed text-muted">
              {challenge
                ? "Enter the code generated by your authenticator app or backup code."
                : mode === "login"
                  ? "Enter your credentials to enter your real-time chat workspace."
                  : "Join Hearth to connect with friends, collaborate in groups, and share notes."}
            </p>

            {/* Mode Segmented Controls */}
            {!challenge && (
              <div
                className="mt-5 grid grid-cols-2 gap-1 rounded-2xl border border-line/80 bg-shell/80 p-1"
                role="group"
                aria-label="Account access"
              >
                {["login", "signup"].map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={mode === m}
                    onClick={() => {
                      setMode(m);
                      setError("");
                    }}
                    className={`min-h-[40px] rounded-xl px-4 py-1.5 text-[13px] font-semibold transition-all duration-200 ${
                      mode === m
                        ? "bg-gradient-to-r from-blue-600 to-blue-700 text-white shadow-md shadow-blue-600/30 scale-[1.01]"
                        : "text-muted hover:bg-hover hover:text-ink"
                    }`}
                  >
                    {m === "login" ? "Sign In" : "Register"}
                  </button>
                ))}
              </div>
            )}

            {/* Auth Form */}
            <form onSubmit={onSubmit} className="mt-5 space-y-3.5" aria-busy={busy}>
              {challenge ? (
                <label className="block">
                  <span className="text-[12px] font-semibold text-ink">Authenticator Code</span>
                  <input
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/[^A-Za-z0-9-]/g, "").slice(0, 9))}
                    inputMode="text"
                    autoComplete="one-time-code"
                    placeholder="123456 or backup code"
                    maxLength={9}
                    required
                    autoFocus
                    aria-describedby="auth-code-help"
                    className="mt-1.5 min-h-[46px] w-full rounded-xl border border-blue-500/30 bg-shell/90 px-4 py-2.5 text-center font-mono text-[16px] tracking-[0.25em] text-ink outline-none transition placeholder:font-sans placeholder:text-[13px] placeholder:tracking-normal placeholder:text-muted/60 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/20"
                  />
                  <span id="auth-code-help" className="mt-1.5 block text-[11px] text-muted">
                    6-digit authenticator code or one of your saved backup codes.
                  </span>
                </label>
              ) : (
                <>
                  {mode === "signup" && (
                    <label className="block">
                      <span className="text-[12px] font-semibold text-ink">Username</span>
                      <input
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="e.g. alex"
                        autoComplete="username"
                        maxLength={30}
                        required
                        className="mt-1 min-h-[44px] w-full rounded-xl border border-line/80 bg-shell/80 px-4 py-2.5 text-[13.5px] text-ink outline-none transition placeholder:text-muted/60 focus:border-blue-500 focus:bg-shell focus:ring-4 focus:ring-blue-500/20 focus:shadow-[0_0_15px_-2px_rgba(59,130,246,0.3)]"
                      />
                    </label>
                  )}
                  <label className="block">
                    <span className="text-[12px] font-semibold text-ink">Email Address</span>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@domain.com"
                      autoComplete="email"
                      required
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-line/80 bg-shell/80 px-4 py-2.5 text-[13.5px] text-ink outline-none transition placeholder:text-muted/60 focus:border-blue-500 focus:bg-shell focus:ring-4 focus:ring-blue-500/20 focus:shadow-[0_0_15px_-2px_rgba(59,130,246,0.3)]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[12px] font-semibold text-ink">Password</span>
                    <span className="relative mt-1 block">
                      <input
                        id="auth-password"
                        type={showPw ? "text" : "password"}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Minimum 6 characters"
                        autoComplete={mode === "login" ? "current-password" : "new-password"}
                        required
                        className="min-h-[44px] w-full rounded-xl border border-line/80 bg-shell/80 px-4 py-2.5 pr-12 text-[13.5px] text-ink outline-none transition placeholder:text-muted/60 focus:border-blue-500 focus:bg-shell focus:ring-4 focus:ring-blue-500/20 focus:shadow-[0_0_15px_-2px_rgba(59,130,246,0.3)]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPw((s) => !s)}
                        aria-label={showPw ? "Hide password" : "Show password"}
                        aria-pressed={showPw}
                        aria-controls="auth-password"
                        className="absolute right-1 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-lg text-muted transition hover:bg-hover hover:text-ink active:scale-95"
                      >
                        {showPw ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                      </button>
                    </span>
                  </label>
                </>
              )}

              {error && (
                <div
                  className="animate-pop-in rounded-xl border border-red-500/40 bg-red-950/40 px-3.5 py-2.5 text-[12px] leading-relaxed text-red-300"
                  role="alert"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={busy || (challenge ? code.replace(/[\s-]/g, "").length < 6 : !valid)}
                className="btn-primary min-h-[44px] w-full gap-2 px-5 py-2.5 text-[13.5px] font-bold shadow-lg shadow-blue-600/30 hover:shadow-blue-500/50"
              >
                {busy ? (
                  <>
                    <Loader2 size={18} aria-hidden="true" className="animate-spin" />
                    <span>Processing...</span>
                  </>
                ) : (
                  <>
                    <span>{challenge ? "Verify Code" : mode === "login" ? "Sign In" : "Create Account"}</span>
                    <ArrowRight size={17} aria-hidden="true" />
                  </>
                )}
              </button>

              {!challenge && !valid && (email || password || username) && (
                <p className="text-center text-[11px] text-muted/90" aria-live="polite">
                  {mode === "signup" && username.trim().length < 2
                    ? "Username needs at least 2 characters."
                    : !/.+@.+\..+/.test(email.trim())
                      ? "Enter a valid email address."
                      : "Password needs at least 6 characters."}
                </p>
              )}

              {challenge ? (
                <button
                  type="button"
                  onClick={() => {
                    setChallenge(null);
                    setCode("");
                    setError("");
                  }}
                  className="w-full rounded-xl px-4 py-2 text-center text-[12.5px] font-medium text-muted transition hover:bg-hover hover:text-ink"
                >
                  ← Back to login
                </button>
              ) : (
                <p className="border-t border-line/60 pt-3 text-center text-[11px] text-muted">
                  Protected with real-time token authentication & WebSocket privacy.
                </p>
              )}
            </form>
          </div>
        </section>
      </main>
    </div>
  );
}
