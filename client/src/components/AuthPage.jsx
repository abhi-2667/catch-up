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
        // wrong code → login() throws via context; success lands us in the app
        if (res?.requires2FA) setChallenge(res.tempToken); // refreshed challenge, keep going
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
    <div className="relative grid h-full place-items-center overflow-hidden overflow-y-auto bg-app px-4 py-8 text-ink">
      {/* ambient field the glass sits on */}
      <span aria-hidden="true" className="animated-blob animated-blob--a -left-24 -top-20" />
      <span aria-hidden="true" className="animated-blob animated-blob--b -right-16 top-1/3" />
      <span
        aria-hidden="true"
        className="animated-blob animated-blob--a -bottom-24 left-1/3 !h-56 !w-56 opacity-60"
      />

      {/* one compact frosted card — brand + form side by side */}
      <main
        className={`frosted-card relative mx-auto w-full max-w-[820px] rounded-[26px] p-5 sm:p-7 lg:min-h-[480px] lg:p-8 ${
          challenge ? "" : "lg:grid lg:grid-cols-[1.05fr_1fr] lg:gap-9"
        }`}
      >
        {/* ---- brand column (desktop only) ---- */}
        {!challenge && (
          <section className="hidden flex-col justify-between gap-5 pr-1 lg:flex">
            <div className="flex items-center gap-2.5 animate-slide-up" style={{ animationDelay: "40ms" }}>
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-accent text-white shadow-sm glow-accent">
                <MessageCircleHeart size={19} aria-hidden="true" />
              </span>
              <span className="text-[17px] font-semibold tracking-tight">
                Hearth<span className="text-accent-text">.</span>
              </span>
            </div>

            <div>
              <h1
                className="text-[27px] font-semibold leading-[1.15] tracking-tight animate-slide-up"
                style={{ animationDelay: "120ms" }}
              >
                The people you text,
                <br />
                <span className="bg-gradient-to-r from-accent to-accent-text bg-clip-text text-transparent">
                  the place it happens.
                </span>
              </h1>
              <p
                className="mt-2.5 max-w-[320px] text-[12.5px] leading-5 text-muted animate-slide-up"
                style={{ animationDelay: "200ms" }}
              >
                Live presence, honest read receipts, reactions, polls and notes —
                one quiet app for the people who actually matter.
              </p>

              {/* miniature live chat — the product in a pill of glass */}
              <div
                aria-hidden="true"
                className="frosted-pill mt-4 rounded-2xl p-3.5 animate-slide-up"
                style={{ animationDelay: "300ms" }}
              >
                <div className="flex items-center gap-2.5 border-b border-line/50 pb-2.5">
                  <span className="relative grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent/10 text-[12px] font-semibold text-accent-text">
                    J
                    <span className="presence-dot-live absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border-2 border-shell bg-ok" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[12px] font-semibold text-ink">Juniper</p>
                    <p className="flex items-center gap-1 text-[10px] text-ok">
                      <Wifi size={10} /> Online
                    </p>
                  </div>
                </div>

                <p
                  className="mt-2.5 inline-block max-w-[88%] animate-bubble-in rounded-2xl rounded-bl-md bg-raised/80 px-3 py-2 text-[11.5px] leading-snug text-ink"
                  style={{ animationDelay: "450ms" }}
                >
                  coffee tomorrow? 10:30, usual spot ☕
                </p>
                <div className="mt-2 flex flex-col items-end">
                  <p
                    className="message-bubble--mine animate-bubble-in inline-block max-w-[88%] rounded-2xl rounded-br-md px-3 py-2 text-[11.5px] leading-snug text-white"
                    style={{ animationDelay: "700ms" }}
                  >
                    Wouldn't miss it. saving us a table 🍀
                  </p>
                  <span
                    className="animate-pop-in mt-1 flex items-center gap-1 text-[10px] text-accent-text"
                    style={{ animationDelay: "950ms" }}
                  >
                    <CheckCheck size={11} /> Seen
                  </span>
                </div>
                <div className="mt-2 flex items-center gap-2 pl-8">
                  <div className="flex items-center gap-1.5 rounded-2xl rounded-bl-md bg-raised/70 px-2.5 py-1.5">
                    <span className="flex gap-1">
                      {[0, 1, 2].map((i) => (
                        <span
                          key={i}
                          className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted/70"
                          style={{ animationDelay: `${i * 130}ms` }}
                        />
                      ))}
                    </span>
                    <span className="text-[10px] text-muted">typing…</span>
                  </div>
                </div>
              </div>

              {/* floating extras — compact and low-key */}
              <div
                aria-hidden="true"
                className="hero-float frosted-pill mt-3 ml-auto flex w-max items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[10.5px] font-medium text-ink"
              >
                <BarChart3 size={12} className="text-accent-text" /> Poll · movie night?
                <span className="rounded-full bg-accent/10 px-1.5 text-[9px] font-bold text-accent-text">3</span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-muted animate-slide-up" style={{ animationDelay: "420ms" }}>
              <Paperclip size={11} className="text-accent-text" /> files
              <span className="text-line">·</span>
              <StickyNote size={11} className="text-accent-text" /> notes
              <span className="text-line">·</span>
              <SmilePlus size={11} className="text-accent-text" /> reactions
              <span className="text-line">·</span>
              <Wifi size={11} className="text-accent-text" /> live
            </div>
          </section>
        )}

        {/* ---- form column ---- */}
        <section aria-labelledby="auth-heading" className="flex flex-col justify-center">
          <div className="mx-auto w-full max-w-[340px] lg:max-w-none animate-slide-up" style={{ animationDelay: "80ms" }}>
            <span
              aria-hidden="true"
              className="mb-3 grid h-9 w-9 place-items-center rounded-xl border border-line/70 bg-shell/60 text-accent-text"
            >
              {challenge ? <ShieldCheck size={18} /> : <MessageCircleHeart size={18} />}
            </span>
            <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-muted">
              {challenge ? "One more step" : mode === "login" ? "Pick up right where you left off" : "Your circle is waiting"}
            </p>
            <h2 id="auth-heading" className="text-[22px] font-semibold leading-tight tracking-tight">
              {challenge ? "A quick security check" : mode === "login" ? "Welcome back" : "Make yourself at home"}
            </h2>
            <p className="mt-1.5 text-[12.5px] leading-5 text-muted">
              {challenge
                ? "Enter the code from your authenticator app."
                : mode === "login"
                  ? "Your people haven't moved a muscle."
                  : "One hello is all it takes."}
            </p>

            {!challenge && (
              <div
                className="mt-4 grid grid-cols-2 gap-1 rounded-xl border border-line/70 bg-shell/50 p-1 animate-slide-up"
                style={{ animationDelay: "160ms" }}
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
                    className={`min-h-[38px] rounded-lg px-4 py-1.5 text-[12.5px] font-semibold transition-all duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                      mode === m ? "bg-shell text-ink shadow-sm scale-[1.02]" : "text-muted hover:bg-hover hover:text-ink"
                    }`}
                  >
                    {m === "login" ? "Log in" : "Sign up"}
                  </button>
                ))}
              </div>
            )}

            <form onSubmit={onSubmit} className="mt-4 space-y-3 animate-slide-up" style={{ animationDelay: "240ms" }} aria-busy={busy}>
              {challenge ? (
                <label className="block">
                  <span className="text-[12.5px] font-medium text-ink">Authentication code</span>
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
                    className="frosted-input mt-1.5 min-h-[42px] w-full rounded-xl border border-line/70 px-3.5 py-2 text-center font-mono text-[15px] tracking-[0.22em] text-ink outline-none transition placeholder:font-sans placeholder:text-[12.5px] placeholder:tracking-normal placeholder:text-muted focus:border-accent focus:ring-4 focus:ring-accent/10"
                  />
                  <span id="auth-code-help" className="mt-1.5 block text-[11px] leading-4 text-muted">
                    6-digit code, or one of your backup codes.
                  </span>
                </label>
              ) : (
                <>
                  {mode === "signup" && (
                    <label className="block">
                      <span className="text-[12.5px] font-medium text-ink">Username</span>
                      <input
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="e.g. juniper"
                        autoComplete="username"
                        maxLength={30}
                        required
                        className="frosted-input mt-1 min-h-[42px] w-full rounded-xl border border-line/70 px-3.5 py-2 text-[13.5px] text-ink outline-none transition placeholder:text-muted focus:border-accent focus:ring-4 focus:ring-accent/10"
                      />
                    </label>
                  )}
                  <label className="block">
                    <span className="text-[12.5px] font-medium text-ink">Email</span>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      autoComplete="email"
                      required
                      className="frosted-input mt-1 min-h-[42px] w-full rounded-xl border border-line/70 px-3.5 py-2 text-[13.5px] text-ink outline-none transition placeholder:text-muted focus:border-accent focus:ring-4 focus:ring-accent/10"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[12.5px] font-medium text-ink">Password</span>
                    <span className="relative mt-1 block">
                      <input
                        id="auth-password"
                        type={showPw ? "text" : "password"}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Minimum 6 characters"
                        autoComplete={mode === "login" ? "current-password" : "new-password"}
                        required
                        className="frosted-input min-h-[42px] w-full rounded-xl border border-line/70 px-3.5 py-2 pr-12 text-[13.5px] text-ink outline-none transition placeholder:text-muted focus:border-accent focus:ring-4 focus:ring-accent/10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPw((s) => !s)}
                        aria-label={showPw ? "Hide password" : "Show password"}
                        aria-pressed={showPw}
                        aria-controls="auth-password"
                        className="absolute right-1 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-lg text-muted transition hover:bg-hover hover:text-ink"
                      >
                        {showPw ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                      </button>
                    </span>
                  </label>
                </>
              )}
              {error && (
                <p
                  className="animate-pop-in rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] leading-5 text-red-700 dark:text-red-300"
                  role="alert"
                >
                  {error}
                </p>
              )}
              <button
                type="submit"
                disabled={busy || (challenge ? code.replace(/[\s-]/g, "").length < 6 : !valid)}
                className="btn-primary min-h-[42px] w-full px-4 py-2 text-[13px] shadow-accent-glow transition active:scale-[0.99]"
              >
                {busy && <Loader2 size={16} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />}
                {challenge ? "Verify code" : mode === "login" ? "Log in" : "Create account"}
                {!busy && <ArrowRight size={16} aria-hidden="true" />}
              </button>
              {!challenge && !valid && (email || password || username) && (
                <p className="text-center text-[11px] leading-4 text-muted" aria-live="polite">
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
                <p className="border-t border-line/60 pt-2.5 text-center text-[10.5px] text-muted">
                  Your conversations stay between the people in them.
                </p>
              )}
            </form>
          </div>
        </section>
      </main>
    </div>
  );
}
