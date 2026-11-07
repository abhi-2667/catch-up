import { useEffect, useMemo, useRef, useState } from "react";
import {
  X,
  Bell,
  ShieldCheck,
  Trash2,
  Lock,
  Link2,
  User,
  Camera,
  Volume2,
  VolumeX,
  Moon,
  Sun,
  Ban,
  LogOut,
  ArrowLeft,
} from "lucide-react";
import { useAuth } from "../context/AuthContext.jsx";
import { api } from "../api.js";
import { toast } from "../lib/toast.js";
import { confirmDialog } from "../lib/confirm.js";
import { notificationsState, enableNotifications, disableNotifications } from "../lib/push.js";
import { isMuted, setMuted } from "../lib/sound.js";
import { isDark, setTheme } from "../lib/theme.js";
import Avatar from "./Avatar.jsx";

function NotificationsTab() {
  // one flag + one push subscription drive BOTH surfaces (in-tab alerts and
  // web push) — see lib/push.js; the Sidebar bell flips the same state
  const [state, setState] = useState({ supported: true, permission: "default", subscribed: false, enabled: false });
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    notificationsState()
      .then((s) => alive && setState(s))
      .catch(() => {})
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  async function enable() {
    setBusy(true);
    const r = await enableNotifications();
    setBusy(false);
    if (r.ok) {
      setState((s) => ({ ...s, enabled: true, subscribed: r.push !== false, permission: r.permission }));
      toast(r.push === false ? "Notifications on (in-tab only — push not configured)" : "Notifications on", "success");
    } else if (r.permission === "denied") {
      setState((s) => ({ ...s, permission: "denied" }));
      toast("Notifications are blocked in your browser settings.", "error");
    } else if (r.error) {
      toast(r.error, "error");
    }
  }

  async function disable() {
    setBusy(true);
    await disableNotifications();
    setBusy(false);
    setState((s) => ({ ...s, enabled: false, subscribed: false }));
    toast("Notifications off");
  }

  const { supported, permission, subscribed, enabled } = state;
  const on = enabled || subscribed;

  if (!supported) {
    return (
      <div className="rounded-xl border border-line bg-raised/40 px-4 py-3 text-[11.5px] text-muted  dark:bg-raised/30 dark:text-muted">
        This browser doesn't support web push notifications.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4 rounded-xl border border-line bg-raised/40 px-4 py-3.5  dark:bg-raised/30">
        <div className="min-w-0">
          <p className="text-[11.5px] font-semibold text-ink">Browser notifications</p>
          <p className="mt-0.5 text-[10.5px] leading-relaxed text-muted">
            Get pinged when someone messages you and Hearth isn't in view. Muted conversations stay quiet.
          </p>
          {permission === "denied" && (
            <p className="mt-1.5 text-[10.5px] font-medium text-red-600 dark:text-red-400">
              Blocked in your browser settings — re-enable it there first.
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={on ? disable : enable}
          disabled={busy || loading || permission === "denied"}
          className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
            on ? "bg-ok" : "bg-raised "
          }`}
          role="switch"
          aria-checked={on}
          aria-label="Browser notifications"
        >
          <span
            className={`absolute top-0.5 h-6 w-6 rounded-full bg-panel shadow transition-transform ${
              on ? "translate-x-[22px]" : "translate-x-0.5"
            }`}
          />
        </button>
      </div>
      <p className="text-[10.5px] leading-relaxed text-muted">
        Notifications arrive through a service worker, so they work even when the tab is closed. Turning this
        off unsubscribes this browser immediately.
      </p>
    </div>
  );
}

// ---- Security: device sessions + two-factor auth --------------------------
function deviceLabel(ua) {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

function SecurityTab({ refreshUser }) {
  const { user } = useAuth();
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  // 2FA flow: idle → setup (QR shown) → codes (backup list, shown once) → enabled
  const [twoFA, setTwoFA] = useState(user?.totpEnabled ? "enabled" : "idle");
  const [qr, setQr] = useState("");
  const [secret, setSecret] = useState("");
  const [code, setCode] = useState("");
  const [backupCodes, setBackupCodes] = useState(null);
  const [disableMode, setDisableMode] = useState(false);
  const [disableCode, setDisableCode] = useState("");
  const [disablePw, setDisablePw] = useState("");
  const [setupPw, setSetupPw] = useState("");
  const [pwCurrent, setPwCurrent] = useState("");
  const [pwNew, setPwNew] = useState("");
  const [pwConfirm, setPwConfirm] = useState("");

  async function loadSessions() {
    setLoading(true);
    try {
      const { sessions: list } = await api.sessions();
      setSessions(list);
    } catch {
      /* keep empty */
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    loadSessions();
  }, []);

  async function revoke(id) {
    setBusy(true);
    try {
      const r = await api.revokeSession(id);
      if (r.current) {
        // we just killed our own token — bounce to the login screen
        window.location.reload();
        return;
      }
      toast("Device signed out", "success");
      loadSessions();
    } catch (err) {
      toast(err.message || "Couldn't sign out that device", "error");
    } finally {
      setBusy(false);
    }
  }

  async function revokeOthers() {
    const ok = await confirmDialog({
      title: "Sign out all other devices?",
      message: "Every other signed-in session — phones, laptops, other browsers — will need to log in again.",
      confirmLabel: "Sign out everywhere else",
      cancelLabel: "Cancel",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api.revokeOtherSessions();
      toast(`Signed out ${r.revoked} other device${r.revoked === 1 ? "" : "s"}`, "success");
      loadSessions();
    } catch (err) {
      toast(err.message || "Couldn't sign out other devices", "error");
    } finally {
      setBusy(false);
    }
  }

  async function startSetup() {
    if (!setupPw.trim()) return toast("Enter your current password first", "error");
    setBusy(true);
    try {
      const { secret: s, otpauth } = await api.setup2FA(setupPw);
      setSecret(s);
      const QRCode = (await import("qrcode")).default;
      setQr(await QRCode.toDataURL(otpauth, { margin: 1, width: 200 }));
      setTwoFA("setup");
    } catch (err) {
      toast(err.message || "Couldn't start setup", "error");
    } finally {
      setBusy(false);
    }
  }

  async function confirmEnable() {
    if (code.replace(/\D/g, "").length !== 6) return toast("Enter the 6-digit code", "error");
    setBusy(true);
    try {
      const { backupCodes: codes } = await api.enable2FA(code.replace(/\D/g, ""), setupPw);
      setBackupCodes(codes);
      setTwoFA("codes");
      setCode("");
      setSetupPw("");
      await refreshUser();
    } catch (err) {
      toast(err.message || "Couldn't enable 2FA", "error");
    } finally {
      setBusy(false);
    }
  }

  async function confirmDisable() {
    setBusy(true);
    try {
      await api.disable2FA({
        ...(disableCode.trim() ? { code: disableCode.replace(/\D/g, "") } : {}),
        ...(disablePw.trim() ? { password: disablePw } : {}),
      });
      await refreshUser();
      setTwoFA("idle");
      setDisableMode(false);
      setDisableCode("");
      setDisablePw("");
      toast("Two-factor turned off", "success");
    } catch (err) {
      toast(err.message || "Couldn't disable 2FA", "error");
    } finally {
      setBusy(false);
    }
  }

  async function changePassword() {
    if (!pwCurrent.trim()) return toast("Enter your current password", "error");
    if (pwNew.length < 6) return toast("New password must be at least 6 characters", "error");
    if (pwNew !== pwConfirm) return toast("New passwords don't match", "error");
    setBusy(true);
    try {
      await api.changePassword(pwCurrent, pwNew);
      setPwCurrent("");
      setPwNew("");
      setPwConfirm("");
      await loadSessions();
      toast("Password changed — other devices were signed out", "success");
    } catch (err) {
      toast(err.message || "Couldn't change password", "error");
    } finally {
      setBusy(false);
    }
  }

  const others = sessions.filter((s) => !s.current);

  return (
    <div className="space-y-6">
      {/* ---- device sessions ---- */}
      <section>
        <div className="flex items-center justify-between">
          <h3 className="text-[11.5px] font-semibold text-ink">Signed-in devices</h3>
          {others.length > 0 && (
            <button
              type="button"
              onClick={revokeOthers}
              disabled={busy}
              className="rounded-lg px-2.5 py-1 text-[10.5px] font-medium text-red-600 transition hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-500/10"
            >
              Sign out all others
            </button>
          )}
        </div>
        <div className="mt-2 space-y-1.5">
          {loading ? (
            <div className="grid place-items-center py-6">
              <span className="h-5 w-5 animate-spin rounded-full border-2 border-line border-t-accent" />
            </div>
          ) : sessions.length === 0 ? (
            <p className="rounded-xl border border-line bg-raised/40 px-4 py-3 text-[11.5px] text-muted  dark:bg-raised/30 dark:text-muted">
              No active sessions found.
            </p>
          ) : (
            sessions.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-line bg-raised/40 px-3.5 py-2.5  dark:bg-raised/30"
              >
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink">
                    <span className="truncate">{deviceLabel(s.userAgent)}</span>
                    {s.current && (
                      <span className="rounded-full bg-emerald-100 px-1.5 py-px text-[10px] font-semibold text-emerald-700 dark:bg-ok/15 dark:text-emerald-300">
                        This device
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 text-[9.5px] text-muted">
                    Active {timeAgoShort(s.lastSeenAt)} · joined {new Date(s.createdAt).toLocaleDateString()}
                  </p>
                </div>
                {!s.current && (
                  <button
                    type="button"
                    onClick={() => revoke(s.id)}
                    disabled={busy}
                    className="shrink-0 rounded-lg px-2.5 py-1.5 text-[10.5px] font-medium text-red-600 transition hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-500/10"
                  >
                    Sign out
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      {/* ---- password ---- */}
      <section>
        <h3 className="text-[11.5px] font-semibold text-ink">Password</h3>
        <div className="mt-2 space-y-2 rounded-xl border border-line bg-raised/40 px-4 py-3.5  dark:bg-raised/30">
          <p className="text-[11.5px] leading-relaxed text-muted">
            Changing it signs out every other device.
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            <input
              type="password"
              value={pwCurrent}
              onChange={(e) => setPwCurrent(e.target.value)}
              placeholder="Current password"
              autoComplete="current-password"
              className="rounded-xl border border-line bg-panel px-3 py-2 text-[11.5px] outline-none transition focus:border-accent/50 focus:ring-4 focus:ring-accent/10   dark:focus:border-accent/50"
            />
            <input
              type="password"
              value={pwNew}
              onChange={(e) => setPwNew(e.target.value)}
              placeholder="New password"
              autoComplete="new-password"
              className="rounded-xl border border-line bg-panel px-3 py-2 text-[11.5px] outline-none transition focus:border-accent/50 focus:ring-4 focus:ring-accent/10   dark:focus:border-accent/50"
            />
            <input
              type="password"
              value={pwConfirm}
              onChange={(e) => setPwConfirm(e.target.value)}
              placeholder="Repeat new password"
              autoComplete="new-password"
              className="rounded-xl border border-line bg-panel px-3 py-2 text-[11.5px] outline-none transition focus:border-accent/50 focus:ring-4 focus:ring-accent/10   dark:focus:border-accent/50"
            />
          </div>
          <button
            type="button"
            onClick={changePassword}
            disabled={busy || !pwCurrent || !pwNew || !pwConfirm}
            className="inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2 text-[11.5px] font-semibold text-white transition hover:bg-accent-hover disabled:opacity-50"
          >
            {busy && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
            Update password
          </button>
        </div>
      </section>

      {/* ---- two-factor auth ---- */}
      <section>
        <h3 className="text-[11.5px] font-semibold text-ink">Two-factor authentication</h3>

        {twoFA === "idle" && (
          <div className="mt-2 rounded-xl border border-line bg-raised/40 px-4 py-3.5  dark:bg-raised/30">
            <p className="text-[11.5px] leading-relaxed text-muted">
              Add a one-time code from an authenticator app (Google Authenticator, 1Password, Authy…) as a
              second step at login.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input
                type="password"
                value={setupPw}
                onChange={(e) => setSetupPw(e.target.value)}
                placeholder="Current password"
                autoComplete="current-password"
                className="min-w-0 flex-1 rounded-xl border border-line bg-panel px-3 py-2 text-[11.5px] outline-none transition focus:border-accent/50 focus:ring-4 focus:ring-accent/10 sm:max-w-[220px]   dark:focus:border-accent/50"
              />
              <button
                type="button"
                onClick={startSetup}
                disabled={busy || !setupPw}
                className="inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2 text-[11.5px] font-semibold text-white transition hover:bg-accent-hover disabled:opacity-50"
              >
                {busy && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
                Set up 2FA
              </button>
            </div>
          </div>
        )}

        {twoFA === "setup" && (
          <div className="mt-2 space-y-3 rounded-xl border border-line bg-raised/40 px-4 py-3.5  dark:bg-raised/30">
            <p className="text-[11.5px] leading-relaxed text-muted">
              Scan this QR code with your authenticator app, then enter the 6-digit code it shows.
            </p>
            {qr && (
              <div className="grid place-items-center rounded-xl bg-white p-3">
                <img src={qr} alt="2FA QR code" className="h-[200px] w-[200px]" />
              </div>
            )}
            <div>
              <p className="text-[9.5px] font-medium text-muted">Can't scan? Enter this key:</p>
              <code className="mt-1 block break-all rounded-lg bg-panel px-2.5 py-1.5 font-mono text-[10.5px] text-ink dark:bg-accent dark:text-ink">
                {secret}
              </code>
            </div>
            <div className="flex items-center gap-2">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                placeholder="123456"
                className="w-32 rounded-xl border border-line bg-panel px-3 py-2 text-center font-mono text-[11.5px] tracking-[0.3em] outline-none transition focus:border-accent/50 focus:ring-4 focus:ring-accent/10   dark:focus:border-accent/50"
              />
              <button
                type="button"
                onClick={confirmEnable}
                disabled={busy || code.length !== 6}
                className="rounded-xl bg-accent px-4 py-2 text-[11.5px] font-semibold text-white transition hover:bg-accent-hover disabled:opacity-50"
              >
                {busy ? "Verifying…" : "Verify & enable"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTwoFA("idle");
                  setQr("");
                  setCode("");
                  setSetupPw("");
                }}
                className="ml-auto rounded-xl px-3 py-2 text-[11.5px] font-medium text-muted transition hover:bg-raised dark:hover:bg-hover"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {twoFA === "codes" && backupCodes && (
          <div className="mt-2 space-y-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3.5 dark:border-amber-500/30 dark:bg-amber-500/10">
            <p className="text-[11.5px] leading-relaxed text-amber-800 dark:text-amber-200">
              Save these backup codes somewhere safe — each works once if you lose your authenticator. They
              won't be shown again.
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {backupCodes.map((c) => (
                <code key={c} className="rounded-lg bg-panel px-2 py-1.5 text-center font-mono text-[10.5px] text-ink dark:bg-accent dark:text-ink">
                  {c}
                </code>
              ))}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(backupCodes.join("\n")).then(
                    () => toast("Backup codes copied", "success"),
                    () => toast("Couldn't copy — select and copy manually", "error")
                  );
                }}
                className="rounded-xl bg-amber-600 px-3.5 py-2 text-[11.5px] font-semibold text-white transition hover:bg-amber-500"
              >
                Copy all
              </button>
              <button
                type="button"
                onClick={() => {
                  setBackupCodes(null);
                  setTwoFA("enabled");
                }}
                className="rounded-xl bg-accent px-3.5 py-2 text-[11.5px] font-semibold text-white transition hover:bg-accent-hover"
              >
                I saved them
              </button>
            </div>
          </div>
        )}

        {twoFA === "enabled" && (
          <div className="mt-2 space-y-3 rounded-xl border border-line bg-raised/40 px-4 py-3.5  dark:bg-raised/30">
            <p className="flex items-center gap-2 text-[11.5px] font-medium text-emerald-700 dark:text-emerald-300">
              <ShieldCheck size={16} /> Two-factor is on
            </p>
            {!disableMode ? (
              <button
                type="button"
                onClick={() => setDisableMode(true)}
                className="rounded-xl border border-line px-3.5 py-2 text-[11.5px] font-medium text-muted transition hover:bg-raised dark:border-line dark:text-muted dark:hover:bg-hover"
              >
                Turn off 2FA
              </button>
            ) : (
              <div className="space-y-2">
                <p className="text-[10.5px] text-muted">
                  Confirm with your authenticator code or your password.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={disableCode}
                    onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    inputMode="numeric"
                    placeholder="Code"
                    className="w-28 rounded-xl border border-line bg-panel px-3 py-2 text-center font-mono text-[11.5px] outline-none transition focus:border-accent/50  "
                  />
                  <span className="text-[10.5px] text-muted">or</span>
                  <input
                    type="password"
                    value={disablePw}
                    onChange={(e) => setDisablePw(e.target.value)}
                    placeholder="Password"
                    className="w-40 rounded-xl border border-line bg-panel px-3 py-2 text-[11.5px] outline-none transition focus:border-accent/50  "
                  />
                  <button
                    type="button"
                    onClick={confirmDisable}
                    disabled={busy || (!disableCode && !disablePw)}
                    className="rounded-xl bg-red-600 px-3.5 py-2 text-[11.5px] font-semibold text-white transition hover:bg-red-500 disabled:opacity-50"
                  >
                    {busy ? "Turning off…" : "Turn off"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDisableMode(false);
                      setDisableCode("");
                      setDisablePw("");
                    }}
                    className="rounded-xl px-3 py-2 text-[11.5px] font-medium text-muted transition hover:bg-raised dark:hover:bg-hover"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

// tiny relative-time helper (avoids importing the whole MessageBubble module)
function timeAgoShort(iso) {
  if (!iso) return "just now";
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

// Instagram-style privacy: a private account hides presence (online/last
// seen/note) from everyone but accepted followers, and only shows
// up in discovery for people it has a follow edge with. Messages still get
// through — they land in the recipient's message requests.
function PrivacyTab({ user, refreshUser }) {
  const [busy, setBusy] = useState(false);
  const isPrivate = !!user.isPrivate;

  async function togglePrivate() {
    if (busy) return;
    setBusy(true);
    try {
      const next = !isPrivate;
      await api.updateMe({ isPrivate: next });
      await refreshUser();
      toast(next ? "Account is now private" : "Account is now public", "success");
    } catch (e) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-[10.5px] leading-relaxed text-muted">
        Control who can see your activity. Your messages always get through either way —
        people you don't follow back receive them as <span className="font-semibold text-ink/85">message requests</span>.
      </p>
      <div className="rounded-xl border border-line/70 bg-panel p-3">
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-raised text-muted  dark:text-muted">
            <Lock size={16} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[11.5px] font-semibold text-ink">Private account</span>
            <span className="block text-[10.5px] text-muted">
              {isPrivate
                ? "Only followers you've accepted see your presence."
                : "Anyone here can see when you're online."}
            </span>
          </span>
          <button
            role="switch"
            aria-checked={isPrivate}
            aria-label="Private account"
            onClick={togglePrivate}
            disabled={busy}
            className={`relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-60 ${
              isPrivate ? "bg-accent" : "bg-raised "
            }`}
          >
            <span
              className={`absolute top-0.5 h-5 w-5 rounded-full bg-panel shadow transition-all ${
                isPrivate ? "left-[22px]" : "left-0.5"
              }`}
            />
          </button>
        </div>
        <p className="mt-2 rounded-xl bg-raised/40 px-2.5 py-2 text-[9.5px] leading-relaxed text-muted dark:bg-panel/50 dark:text-muted">
          {isPrivate
            ? "Private: your online state, last seen and note stay hidden from everyone but accepted followers — you appear offline and out of search to strangers."
            : "Public: your note and last seen are visible to everyone, and you're findable by @handle in search."}
        </p>
      </div>
    </div>
  );
}

// ---- Profile: photo, identity, sound/appearance prefs, blocked users ------
// Everything that used to live in the sidebar's ad-hoc "my profile" popup,
// now wired into the one Settings surface.
function ProfileTab({ user, refreshUser, connected, blockedUsers = [], onUnblock }) {
  const { logout } = useAuth();
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState("");
  const [muted, setMutedUI] = useState(() => isMuted());
  const [dark, setDarkUI] = useState(() => isDark());
  const avatarFileRef = useRef(null);

  // the command palette can flip the theme too — stay in sync
  useEffect(() => {
    function onTheme() {
      setDarkUI(isDark());
    }
    window.addEventListener("hearth:theme", onTheme);
    return () => window.removeEventListener("hearth:theme", onTheme);
  }, []);

  function flipMute() {
    const next = !muted;
    setMuted(next);
    setMutedUI(next);
    toast(next ? "Sounds off" : "Sounds on", "success");
  }

  function flipTheme() {
    const next = !dark;
    setTheme(next);
    setDarkUI(next);
    window.dispatchEvent(new CustomEvent("hearth:theme"));
  }

  async function onPickAvatar(e) {
    const f = e.target.files?.[0];
    if (avatarFileRef.current) avatarFileRef.current.value = "";
    if (!f) return;
    if (!["image/jpeg", "image/png", "image/gif", "image/webp"].includes(f.type)) {
      setAvatarError("Please choose a JPG, PNG, GIF or WebP image.");
      return;
    }
    if (f.size > 10 * 1024 * 1024) {
      setAvatarError("Image is too big (max 10 MB).");
      return;
    }
    setAvatarBusy(true);
    setAvatarError("");
    try {
      const { attachment } = await api.upload(f);
      await api.updateMe({ avatarUrl: attachment.url });
      await refreshUser();
      toast("Profile photo updated", "success");
    } catch (err) {
      setAvatarError(err.message || "Upload failed.");
    } finally {
      setAvatarBusy(false);
    }
  }

  async function onRemoveAvatar() {
    setAvatarBusy(true);
    setAvatarError("");
    try {
      await api.updateMe({ avatarUrl: null });
      await refreshUser();
      toast("Profile photo removed", "success");
    } catch (err) {
      setAvatarError(err.message || "Couldn't remove photo.");
    } finally {
      setAvatarBusy(false);
    }
  }

  async function copyLink() {
    const url = `${window.location.origin}/u/${user.username}`;
    try {
      await navigator.clipboard.writeText(url);
      toast("Profile link copied", "success");
    } catch {
      toast(url, "success");
    }
  }

  const rowBtn =
    "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[12px] font-semibold text-ink transition hover:bg-hover hover:text-ink";

  return (
    <div className="space-y-4">
      {/* identity header */}
      <div className="flex items-center gap-4 rounded-2xl border border-line/80 bg-raised/50 p-4 shadow-sm">
        <Avatar user={user} size={64} ringClass="ring-2 ring-blue-500/30" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[16px] font-bold tracking-tight text-ink">
            {user?.username}
          </p>
          <p className="truncate text-[11.5px] text-muted">{user?.email}</p>
          <span
            className={`mt-1.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
              connected
                ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/25"
                : "bg-amber-500/15 text-amber-300 border border-amber-500/25"
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${connected ? "bg-emerald-400" : "bg-amber-400"}`} />
            {connected ? "Connected Live" : "Reconnecting…"}
          </span>
        </div>
      </div>

      {/* photo */}
      <div className="flex flex-wrap gap-2">
        <input
          ref={avatarFileRef}
          type="file"
          accept="image/jpeg,image/png,image/gif,image/webp"
          className="hidden"
          onChange={onPickAvatar}
        />
        <button
          onClick={() => avatarFileRef.current?.click()}
          disabled={avatarBusy}
          className="btn-primary px-4 py-2 text-[12px] font-bold"
        >
          <Camera size={15} /> {avatarBusy ? "Uploading…" : user?.avatarUrl ? "Change avatar" : "Upload avatar"}
        </button>
        {user?.avatarUrl && (
          <button
            onClick={onRemoveAvatar}
            disabled={avatarBusy}
            className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-950/20 px-4 py-2 text-[12px] font-bold text-red-400 transition hover:bg-red-900/30 disabled:opacity-50"
          >
            <Trash2 size={15} /> Remove avatar
          </button>
        )}
      </div>
      {avatarError && <p className="text-[11px] text-red-400 font-medium">{avatarError}</p>}

      {/* quick prefs: sound + appearance */}
      <div className="space-y-1 rounded-2xl border border-line/80 bg-shell/80 p-1.5 shadow-sm">
        <button onClick={flipMute} className={rowBtn}>
          {muted ? <VolumeX size={17} className="text-muted" /> : <Volume2 size={17} className="text-blue-400" />}
          <span className="flex-1 text-left">Message Sound Effects</span>
          <span className="text-[10px] font-bold text-muted">{muted ? "Off" : "On"}</span>
        </button>
        <button onClick={flipTheme} title="Switch appearance" className={rowBtn}>
          {dark ? <Moon size={17} className="text-blue-400" /> : <Sun size={17} className="text-amber-400" />}
          <span className="flex-1 text-left">App Theme</span>
          <span className="text-[10px] font-bold text-muted">{dark ? "Deep Obsidian" : "Light"}</span>
        </button>
      </div>

      {/* profile link */}
      <div className="rounded-2xl border border-line/80 bg-shell/80 p-3.5 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-600/15 text-blue-400 border border-blue-500/20">
            <Link2 size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <span className="block text-[12px] font-bold text-ink">Public Profile Handle</span>
            <span className="block truncate text-[11px] text-muted">/u/{user.username}</span>
          </div>
          <button
            onClick={copyLink}
            className="btn-ghost px-3.5 py-1.5 text-[11px] font-bold text-ink"
          >
            Copy Link
          </button>
        </div>
      </div>

      {/* blocked users */}
      {blockedUsers.length > 0 && (
        <div className="rounded-2xl border border-line/80 bg-shell/80 p-4 shadow-sm">
          <p className="flex items-center gap-2 text-[12px] font-bold text-ink">
            <Ban size={16} className="text-red-400" />
            <span className="flex-1">Blocked Users</span>
            <span className="rounded-full bg-red-500/20 px-2 py-0.5 text-[10px] font-bold text-red-300">
              {blockedUsers.length}
            </span>
          </p>
          <ul className="mt-3 space-y-1.5">
            {blockedUsers.map((u) => (
              <li
                key={u.id}
                className="flex items-center gap-2.5 rounded-xl bg-raised/50 px-3 py-2"
              >
                <Avatar user={u} size={28} online={u.status === "ONLINE" ? true : u.status === "OFFLINE" ? false : undefined} />
                <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-white">
                  {u.username ?? "Unknown"}
                </span>
                <button
                  onClick={() => onUnblock?.(u.id)}
                  className="shrink-0 rounded-lg bg-panel px-2.5 py-1 text-[10.5px] font-bold text-blue-400 border border-line transition hover:border-blue-500/40 hover:bg-hover"
                >
                  Unblock
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* log out */}
      <button
        onClick={logout}
        className="flex w-full items-center justify-center gap-2 rounded-2xl border border-red-500/25 bg-red-950/20 py-2.5 text-[12px] font-bold text-red-400 transition hover:bg-red-900/30 active:scale-[0.98]"
      >
        <LogOut size={16} /> Sign out of Hearth
      </button>
    </div>
  );
}

const TABS = [
  { key: "profile", label: "Profile", icon: User },
  { key: "notifications", label: "Notifications", icon: Bell },
  { key: "privacy", label: "Privacy", icon: Lock },
  { key: "security", label: "Security", icon: ShieldCheck },
];

export default function SettingsModal({
  onClose,
  initialTab = "profile",
  connected,
  blockedUsers = [],
  onUnblock,
  page = false,
}) {
  const { user, refreshUser } = useAuth();
  const [tab, setTab] = useState(() => (TABS.some((t) => t.key === initialTab) ? initialTab : "profile"));

  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const tabs = useMemo(() => TABS, []);

  const tabBar = (
    <div className="flex flex-wrap gap-1 border-b border-line/70 px-4 py-2.5 bg-shell/50" role="tablist">
      {tabs.map((t) => {
        const Icon = t.icon;
        const on = tab === t.key;
        return (
          <button
            key={t.key}
            role="tab"
            aria-selected={on}
            onClick={() => setTab(t.key)}
            className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-[12px] font-bold transition-all duration-150 ${
              on
                ? "bg-gradient-to-r from-blue-600 to-blue-700 text-white shadow-md shadow-blue-600/30"
                : "text-muted hover:bg-hover hover:text-white"
            }`}
          >
            <Icon size={15} />
            {t.label}
          </button>
        );
      })}
    </div>
  );

  const body = (
    <>
      {tab === "profile" && (
        <ProfileTab
          user={user}
          refreshUser={refreshUser}
          connected={connected}
          blockedUsers={blockedUsers}
          onUnblock={onUnblock}
        />
      )}
      {tab === "notifications" && <NotificationsTab />}
      {tab === "privacy" && <PrivacyTab user={user} refreshUser={refreshUser} />}
      {tab === "security" && <SecurityTab refreshUser={refreshUser} />}
    </>
  );

  if (page) {
    return (
      <div className="slim-scroll h-full overflow-y-auto bg-app">
        <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-8">
          <div className="mb-5 flex items-center gap-3">
            <button
              onClick={onClose}
              aria-label="Back to chats"
              className="icon-btn border border-line/80 bg-panel text-white hover:border-blue-500/40"
            >
              <ArrowLeft size={18} />
            </button>
            <div>
              <h1 className="text-[17px] font-bold tracking-tight text-white">App Preferences</h1>
              <p className="text-[11px] text-muted">Manage profile, notifications, privacy and session security.</p>
            </div>
          </div>

          <div className="frosted-card overflow-hidden rounded-[26px] border border-blue-500/25 shadow-2xl">
            {tabBar}
            <div className="px-6 py-6 sm:px-8">{body}</div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[90] grid animate-fade-in place-items-center p-4 bg-black/75 backdrop-blur-md" role="dialog" aria-modal="true" aria-label="Settings">
      <div className="absolute inset-0" onClick={onClose} />
      <div className="frosted-card relative flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-[26px] border border-blue-500/25 shadow-2xl animate-pop-in">
        <div className="flex items-center justify-between border-b border-line/70 px-6 py-4">
          <h2 className="text-[15px] font-bold text-white">Settings & Preferences</h2>
          <button
            onClick={onClose}
            aria-label="Close settings"
            className="icon-btn-sm"
          >
            <X size={18} />
          </button>
        </div>

        {tabBar}

        <div className="slim-scroll overflow-y-auto px-6 py-5">{body}</div>
      </div>
    </div>
  );
}
