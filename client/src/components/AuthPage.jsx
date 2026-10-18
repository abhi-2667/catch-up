import { useState } from "react";
import { MessageCircleHeart, Loader2, Eye, EyeOff, Check } from "lucide-react";
import { useAuth } from "../context/AuthContext.jsx";

export default function AuthPage() {
  const { login, signup, error } = useAuth();
  const [mode, setMode] = useState("login");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);

  const valid =
    (mode === "login" || username.trim().length >= 2) &&
    /.+@.+\..+/.test(email.trim()) &&
    password.length >= 6;

  async function onSubmit(e) {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    try {
      if (mode === "login") await login({ email: email.trim(), password });
      else await signup({ username: username.trim(), email: email.trim(), password });
    } catch {
      /* error surfaces via context */
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-full place-items-center bg-zinc-100 px-4 py-10 dark:bg-zinc-950">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border border-zinc-200 bg-white shadow-card animate-pop-in dark:border-zinc-800 dark:bg-zinc-900 md:grid-cols-[1.05fr_1fr]">
        {/* Brand panel */}
        <div className="relative hidden flex-col justify-between overflow-hidden bg-zinc-900 p-8 text-white md:flex">
          <div
            className="pointer-events-none absolute inset-0 opacity-60"
            style={{
              background:
                "radial-gradient(420px 220px at 20% 0%, rgba(99,102,241,0.45), transparent 60%), radial-gradient(380px 240px at 90% 100%, rgba(52,211,153,0.25), transparent 60%)",
            }}
          />
          <div className="relative flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-2xl bg-indigo-500 text-white">
              <MessageCircleHeart size={20} />
            </span>
            <span className="text-lg font-semibold tracking-tight">Hearth</span>
          </div>
          <div className="relative">
            <h1 className="text-[32px] font-semibold leading-[1.15] tracking-tight">
              A calmer place
              <br />
              to talk in real time.
            </h1>
            <p className="mt-3 max-w-sm text-sm leading-relaxed text-zinc-400">
              Direct messages and group rooms with typing indicators, read receipts, presence and
              markdown — all live over websockets.
            </p>
            <ul className="mt-6 space-y-2 text-[13px] text-zinc-300">
              {["Live presence and typing indicators", "Read receipts and reactions", "Markdown, emoji and file sharing"].map(
                (t) => (
                  <li key={t} className="flex items-center gap-2">
                    <span className="grid h-5 w-5 place-items-center rounded-full bg-emerald-400/15 text-emerald-300">
                      <Check size={13} />
                    </span>
                    {t}
                  </li>
                )
              )}
            </ul>
          </div>
          <p className="relative text-[11px] text-zinc-500">Local-first build · Express + Socket.io + SQLite</p>
        </div>

        {/* Form panel */}
        <div className="p-6 sm:p-8">
          <div className="flex items-center gap-2 md:hidden">
            <span className="grid h-9 w-9 place-items-center rounded-2xl bg-indigo-600 text-white">
              <MessageCircleHeart size={19} />
            </span>
            <span className="text-[17px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">Hearth</span>
          </div>
          <h2 className="mt-4 text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50 md:mt-0">
            {mode === "login" ? "Welcome back" : "Create your account"}
          </h2>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            {mode === "login"
              ? "Pick up right where the conversation left off."
              : "Two fields and a password — you're in."}
          </p>

          <div className="mt-5 grid grid-cols-2 gap-1 rounded-2xl bg-zinc-100 p-1 text-sm font-medium dark:bg-zinc-800" role="tablist">
            {(["login", "signup"]).map((m) => (
              <button
                key={m}
                role="tab"
                aria-selected={mode === m}
                onClick={() => setMode(m)}
                className={`rounded-xl py-2 transition ${
                  mode === m
                    ? "bg-white text-zinc-900 shadow-bubble dark:bg-zinc-700 dark:text-zinc-50"
                    : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                }`}
              >
                {m === "login" ? "Log in" : "Sign up"}
              </button>
            ))}
          </div>

          <form onSubmit={onSubmit} className="mt-5 space-y-3.5">
            {mode === "signup" && (
              <label className="block">
                <span className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Username</span>
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. juniper"
                  autoComplete="username"
                  maxLength={30}
                  className="mt-1.5 w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-sm text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-indigo-300 focus:bg-white focus:ring-4 focus:ring-indigo-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-indigo-500 dark:focus:bg-zinc-800"
                />
              </label>
            )}
            <label className="block">
              <span className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Email</span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                className="mt-1.5 w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-sm text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-indigo-300 focus:bg-white focus:ring-4 focus:ring-indigo-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-indigo-500 dark:focus:bg-zinc-800"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Password</span>
              <span className="relative mt-1.5 block">
                <input
                  type={showPw ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 pr-11 text-sm text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-indigo-300 focus:bg-white focus:ring-4 focus:ring-indigo-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-indigo-500 dark:focus:bg-zinc-800"
                />
                <button
                  type="button"
                  onClick={() => setShowPw((s) => !s)}
                  aria-label={showPw ? "Hide password" : "Show password"}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-700"
                >
                  {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </span>
            </label>
            {error && (
              <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700 animate-fade-in dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300" role="alert">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={busy || !valid}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-zinc-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
            >
              {busy && <Loader2 size={18} className="animate-spin" />}
              {mode === "login" ? "Log in to Hearth" : "Create account"}
            </button>
            {!valid && (email || password || username) && (
              <p className="text-center text-xs text-zinc-400">
                {mode === "signup" && username.trim().length < 2
                  ? "Username needs at least 2 characters."
                  : !/.+@.+\..+/.test(email.trim())
                    ? "Enter a valid email address."
                    : "Password needs at least 6 characters."}
              </p>
            )}
            <p className="text-center text-xs leading-relaxed text-zinc-400">
              Tip: open a second window (or incognito) and log in as another user to see live sync.
            </p>
          </form>
        </div>
      </div>
    </div>
  );
}
