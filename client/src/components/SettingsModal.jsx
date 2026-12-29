import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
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
  Monitor,
  Ban,
  LogOut,
  ArrowLeft,
  Loader2,
} from "lucide-react";
import { useAuth } from "../context/AuthContext.jsx";
import { api } from "../api.js";
import { toast } from "../lib/toast.js";
import { confirmDialog } from "../lib/confirm.js";
import { notificationsState, enableNotifications, disableNotifications } from "../lib/push.js";
import { profileLink } from "../lib/profileLink.js";
import { isMuted, setMuted } from "../lib/sound.js";
import { getTheme, setTheme } from "../lib/theme.js";
import AppFooter from "./AppFooter.jsx";
import Avatar from "./Avatar.jsx";

/* ------------------------------------------------------------------ */
/* Shared bits                                                         */
/* ------------------------------------------------------------------ */

function Section({ title, hint, action, children }) {
  return (
    <section>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-display text-sm font-semibold text-ink">{title}</h3>
        {action}
      </div>
      {hint && <p className="mt-1.5 text-sm leading-relaxed text-muted">{hint}</p>}
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

function Toggle({ on, onChange, disabled, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors disabled:opacity-50 ${
        on ? "bg-accent" : "bg-line"
      }`}
    >
      <span
        className={`absolute top-[3px] h-4 w-4 rounded-full bg-panel shadow-sm transition-all ${
          on ? "left-[19px]" : "left-[3px]"
        }`}
      />
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Notifications                                                       */
/* ------------------------------------------------------------------ */

function NotificationsTab() {
  // one flag + one push subscription drive BOTH surfaces (in-tab alerts and
  // web push) — see lib/push.js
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
      <p className="rounded-lg border border-line bg-app px-4 py-3 text-[11.5px] text-muted">
        This browser doesn’t support web push notifications.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-4 rounded-lg border border-line bg-panel px-4 py-3.5">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink">Browser notifications</p>
          <p className="mt-1 text-[11px] leading-relaxed text-muted">
            Get a ping for new messages while Catch Up is in the background.
          </p>
          {permission === "denied" && (
            <p className="mt-1.5 text-[11px] font-medium text-danger">
              Blocked in your browser settings — re-enable it there first.
            </p>
          )}
        </div>
        <Toggle on={on} onChange={(next) => (next ? enable() : disable())} disabled={busy || loading || permission === "denied"} label="Browser notifications" />
      </div>
      <p className="text-[11px] leading-relaxed text-muted">
        {subscribed ? "This browser can receive notifications with Catch Up closed." : "Background delivery needs browser notification permission and push enabled on the server."}
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Security: device sessions + two-factor auth + password              */
/* ------------------------------------------------------------------ */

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
  const [loadError, setLoadError] = useState(false);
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
      setLoadError(false);
    } catch {
      setLoadError(true);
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
    if ([...pwNew].length < 15) return toast("Use at least 15 characters.", "error");
    if (new TextEncoder().encode(pwNew).length > 72) return toast("Password exceeds 72 bytes. Use fewer characters.", "error");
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
    <div className="space-y-7">
      {/* ---- devices ---- */}
      <Section
        title="Signed-in devices"
        hint="Each session is a browser or phone with an active login."
        action={
          others.length > 0 && (
            <button
              type="button"
              onClick={revokeOthers}
              disabled={busy}
              className="text-[11px] font-medium text-danger transition hover:underline disabled:opacity-50"
            >
              Sign out all others
            </button>
          )
        }
      >
        <div className="space-y-1.5">
          {loading ? (
            <div className="grid place-items-center py-6">
              <span className="h-5 w-5 animate-spin rounded-full border border-line border-t-accent" />
            </div>
          ) : loadError ? (
            <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-warn/35 bg-shell px-3 py-2 text-sm text-muted">
              <span>Couldn’t load signed-in devices.</span>
              <button type="button" className="font-medium text-accent-text" onClick={loadSessions}>
                Try again
              </button>
            </div>
          ) : sessions.length === 0 ? (
            <p className="rounded-lg border border-line bg-app px-4 py-3 text-[11.5px] text-muted">
              No active sessions found.
            </p>
          ) : (
            sessions.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-line bg-panel px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-[12px] font-medium text-ink">
                    <span className="truncate">{deviceLabel(s.userAgent)}</span>
                    {s.current && (
                      <span className="rounded-full bg-accent-surface px-1.5 py-px font-mono text-[8.5px] uppercase tracking-[0.08em] text-accent-text">
                        This device
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.06em] text-muted">
                    Active {timeAgoShort(s.lastSeenAt)} · joined {new Date(s.createdAt).toLocaleDateString()}
                  </p>
                </div>
                {!s.current && (
                  <button
                    type="button"
                    onClick={() => revoke(s.id)}
                    disabled={busy}
                    className="shrink-0 rounded-md px-2 py-1 text-[11px] font-medium text-danger transition hover:bg-danger/10 disabled:opacity-50"
                  >
                    Sign out
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </Section>

      {/* ---- password ---- */}
      <Section title="Password" hint="Changing it signs out every other device.">
        <div className="space-y-2 rounded-lg border border-line bg-panel p-3.5">
          <div className="grid gap-2 sm:grid-cols-3">
            <input
              type="password"
              value={pwCurrent}
              onChange={(e) => setPwCurrent(e.target.value)}
              placeholder="Current"
              aria-label="Current password"
              autoComplete="current-password"
              maxLength={128}
              className="field py-2 text-[12px]"
            />
            <input
              type="password"
              value={pwNew}
              onChange={(e) => setPwNew(e.target.value)}
              placeholder="New"
              aria-label="New password"
              autoComplete="new-password"
              maxLength={72}
              className="field py-2 text-[12px]"
            />
            <input
              type="password"
              value={pwConfirm}
              onChange={(e) => setPwConfirm(e.target.value)}
              placeholder="Repeat new"
              aria-label="Repeat new password"
              autoComplete="new-password"
              maxLength={72}
              className="field py-2 text-[12px]"
            />
          </div>
          <button
            type="button"
            onClick={changePassword}
            disabled={busy || !pwCurrent || !pwNew || !pwConfirm}
            className="btn-primary min-h-9 px-3.5 text-[11.5px]"
          >
            {busy && <Loader2 size={13} className="animate-spin" />}
            Update password
          </button>
        </div>
      </Section>

      {/* ---- two-factor auth ---- */}
      <Section title="Two-factor authentication">
        {twoFA === "idle" && (
          <div className="rounded-lg border border-line bg-panel p-3.5">
            <p className="text-sm leading-relaxed text-muted">
              Add a one-time code from an authenticator app (1Password, Authy, Google Authenticator) as a second step
              at login.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input
                type="password"
                value={setupPw}
                onChange={(e) => setSetupPw(e.target.value)}
                placeholder="Current password"
                aria-label="Current password for 2FA setup"
                autoComplete="current-password"
                className="field min-w-0 flex-1 py-2 text-[12px] sm:max-w-[220px]"
              />
              <button
                type="button"
                onClick={startSetup}
                disabled={busy || !setupPw}
                className="btn-primary min-h-9 px-3.5 text-[11.5px]"
              >
                {busy && <Loader2 size={13} className="animate-spin" />}
                Set up 2FA
              </button>
            </div>
          </div>
        )}

        {twoFA === "setup" && (
          <div className="space-y-3 rounded-lg border border-line bg-panel p-3.5">
            <p className="text-sm leading-relaxed text-muted">
              Scan this with your authenticator app, then enter the 6-digit code it shows.
            </p>
            {qr && (
              // keep a true-white tile: QR scanners need the contrast
              <div className="grid place-items-center rounded-lg bg-white p-3">
                <img src={qr} alt="2FA QR code" className="h-[196px] w-[196px]" />
              </div>
            )}
            <div>
              <p className="eyebrow">Can’t scan? Enter this key</p>
              <code className="mt-1 block break-all rounded-md border border-line bg-app px-2.5 py-1.5 font-mono text-[10.5px] text-ink">
                {secret}
              </code>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                placeholder="000000"
                aria-label="Verification code"
                className="field w-32 py-2 text-center font-mono text-[12px] tracking-[0.3em]"
              />
              <button
                type="button"
                onClick={confirmEnable}
                disabled={busy || code.length !== 6}
                className="btn-primary min-h-9 px-3.5 text-[11.5px]"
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
                className="btn-quiet ml-auto"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {twoFA === "codes" && backupCodes && (
          <div className="space-y-3 rounded-lg border border-warn/30 bg-warn/[0.06] p-3.5">
            <p className="text-sm leading-relaxed text-warn">
              Save these somewhere safe — each works once if you lose your authenticator. They won’t be shown again.
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {backupCodes.map((c) => (
                <code
                  key={c}
                  className="rounded-md border border-line bg-panel px-2 py-1.5 text-center font-mono text-[10.5px] text-ink"
                >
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
                    () => toast("Copy failed", "error")
                  );
                }}
                className="btn-ghost min-h-9 px-3 text-[11.5px]"
              >
                Copy all
              </button>
              <button
                type="button"
                onClick={() => {
                  setBackupCodes(null);
                  setTwoFA("enabled");
                }}
                className="btn-primary min-h-9 px-3 text-[11.5px]"
              >
                I saved them
              </button>
            </div>
          </div>
        )}

        {twoFA === "enabled" && (
          <div className="space-y-3 rounded-lg border border-line bg-panel p-3.5">
            <p className="flex items-center gap-2 text-[11.5px] font-medium text-ok">
              <ShieldCheck size={15} /> Two-factor is on
            </p>
            {!disableMode ? (
              <button
                type="button"
                onClick={() => setDisableMode(true)}
                className="btn-ghost min-h-9 px-3 text-[11.5px]"
              >
                Turn off 2FA
              </button>
            ) : (
              <div className="space-y-2">
                <p className="text-[11px] text-muted">Confirm with your authenticator code or your password.</p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={disableCode}
                    onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    inputMode="numeric"
                    placeholder="Code"
                    aria-label="Authenticator code"
                    className="field w-28 py-2 text-center font-mono text-[12px]"
                  />
                  <span className="text-[10.5px] text-muted">or</span>
                  <input
                    type="password"
                    value={disablePw}
                    onChange={(e) => setDisablePw(e.target.value)}
                    placeholder="Password"
                    aria-label="Password"
                    className="field w-40 py-2 text-[12px]"
                  />
                  <button
                    type="button"
                    onClick={confirmDisable}
                    disabled={busy || (!disableCode && !disablePw)}
                    className="btn-danger min-h-9 px-3 text-[11.5px]"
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
                    className="btn-quiet"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </Section>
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

/* ------------------------------------------------------------------ */
/* Privacy                                                             */
/* ------------------------------------------------------------------ */

function PrivacyTab({ user, refreshUser, blockedUsers, onUnblock }) {
  const [busy, setBusy] = useState(false);
  const isPrivate = !!user.isPrivate;

  async function togglePrivate() {
    if (busy) return;
    setBusy(true);
    try {
      const next = !isPrivate;
      await api.updateMe({ isPrivate: next });
      await refreshUser();
      toast(next ? "Activity hidden" : "Activity shared with conversations", "success");
    } catch (e) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm leading-relaxed text-muted">
        People can find you with your exact @username or profile link. New direct chats can arrive as message requests.
      </p>
      <div className="rounded-lg border border-line bg-panel p-3.5">
        <div className="flex items-center gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-accent-surface text-accent-text">
            <Lock size={15} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-ink">Hide activity</span>
            <span className="mt-0.5 block text-sm text-muted">Keep your online and last active status private.</span>
          </span>
          <Toggle on={isPrivate} onChange={togglePrivate} disabled={busy} label="Hide activity" />
        </div>

      </div>
      {blockedUsers.length ? (
        <Section
          title="Blocked"
          action={
            <span className="inline-flex items-center gap-1 font-mono text-[9.5px] text-muted">
              <Ban size={11} /> {blockedUsers.length}
            </span>
          }
        >
          <ul className="space-y-1">
            {blockedUsers.map((u) => (
              <li key={u.id} className="flex items-center gap-2.5 rounded-lg border border-line bg-panel px-3 py-2">
                <Avatar user={u} size={26} online={u.status === "ONLINE" ? true : u.status === "OFFLINE" ? false : undefined} />
                <span className="min-w-0 flex-1 truncate text-[12px] text-ink">{u.username ?? "Unknown"}</span>
                <button
                  onClick={() => onUnblock?.(u.id)}
                  className="shrink-0 rounded-md border border-line px-2 py-1 text-[10.5px] font-medium text-accent-text transition hover:bg-hover"
                >
                  Unblock
                </button>
              </li>
            ))}
          </ul>
        </Section>
      ) : <Section title="Blocked accounts"><p className="rounded-lg border border-line bg-app p-3 text-sm text-muted">You haven’t blocked anyone.</p></Section>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Profile                                                             */
/* ------------------------------------------------------------------ */

function ProfileTab({ user, refreshUser }) {
  const { logout } = useAuth();
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState("");
  const avatarFileRef = useRef(null);

  async function onPickAvatar(e) {
    const f = e.target.files?.[0];
    if (avatarFileRef.current) avatarFileRef.current.value = "";
    if (!f) return;
    if (!["image/jpeg", "image/png", "image/gif", "image/webp"].includes(f.type)) {
      setAvatarError("Use a JPG, PNG, GIF, or WebP image.");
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
    const url = profileLink(user.username);
    try {
      await navigator.clipboard.writeText(url);
      toast("Profile link copied", "success");
    } catch {
      toast(url, "success");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4 rounded-xl border border-line bg-shell p-4 sm:p-5">
        <Avatar user={user} size={60} ringClass="ring-1 ring-line" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-[24px] leading-none tracking-[-0.015em] text-ink">
            @{user?.username}
          </p>
          <p className="mt-1 truncate text-[11.5px] text-muted">{user?.email}</p>
          {user?.emailVerifiedAt ? <p className="text-xs text-ok">Email verified</p>
            : user?.accountEmailAvailable && <Link to="/verify-email" state={{ email: user.email }} className="auth-link text-xs">
              Verify email
            </Link>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={avatarFileRef}
            type="file"
            accept="image/jpeg,image/png,image/gif,image/webp"
            className="hidden"
            onChange={onPickAvatar}
          />
          <button onClick={() => avatarFileRef.current?.click()} disabled={avatarBusy} className="btn-primary">
            <Camera size={15} /> {avatarBusy ? "Uploading…" : user?.avatarUrl ? "Change photo" : "Upload photo"}
          </button>
          {user?.avatarUrl && (
            <button onClick={onRemoveAvatar} disabled={avatarBusy} className="btn-ghost text-danger hover:bg-danger/[0.07]">
              <Trash2 size={14} /> Remove
            </button>
          )}
        </div>
        {avatarError && <p className="w-full text-sm font-medium text-danger" role="alert">{avatarError}</p>}
      </div>

      {/* profile link */}
      <Section title="Public profile">
        <div className="flex items-center gap-3 rounded-lg border border-line bg-panel p-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-app text-accent-text">
            <Link2 size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <span className="block truncate font-mono text-[10.5px] text-muted">/u/{user.username}</span>
          </div>
          <button onClick={copyLink} className="btn-ghost min-h-8 shrink-0 px-3 text-[11px]">
            Copy link
          </button>
        </div>
      </Section>

      {/* log out */}
      <button
        onClick={logout}
        className="flex w-full items-center justify-center gap-2 rounded-lg border border-line py-2.5 text-[11.5px] font-medium text-muted transition hover:border-danger/25 hover:bg-danger/[0.05] hover:text-danger"
      >
        <LogOut size={15} /> Sign out
      </button>
    </div>
  );
}

function SoundSetting() {
  const [muted, setMutedUI] = useState(isMuted);
  return (
    <div className="flex items-center gap-3 rounded-lg border border-line bg-app p-4">
      {muted ? <VolumeX size={17} className="text-muted" /> : <Volume2 size={17} className="text-accent-text" />}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-ink">Message sounds</p>
        <p className="text-sm text-muted">Play a chime for new messages on this device.</p>
      </div>
      <Toggle on={!muted} onChange={(enabled) => { setMuted(!enabled); setMutedUI(!enabled); }} label="Message sounds" />
    </div>
  );
}

function AppearanceTab() {
  const [theme, setThemeUI] = useState(getTheme);
  useEffect(() => {
    const sync = () => setThemeUI(getTheme());
    window.addEventListener("hearth:theme", sync);
    return () => window.removeEventListener("hearth:theme", sync);
  }, []);
  const choices = [["system", "System", Monitor], ["light", "Light", Sun], ["dark", "Dark", Moon]];
  return (
    <div role="group" aria-label="Color theme" className="grid grid-cols-3 gap-2 sm:gap-3">
      {choices.map(([value, label, Icon]) => (
        <button type="button" key={value} className="settings-theme" data-theme={value} aria-pressed={theme === value}
          onClick={() => { setTheme(value); setThemeUI(value); }}>
          <span className="settings-theme-sample" aria-hidden="true"><i /><i /></span>
          <span className="flex items-center gap-1.5 px-2 py-2 text-xs font-semibold sm:px-3"><Icon size={14} /> {label}</span>
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Shell                                                               */
/* ------------------------------------------------------------------ */

const TABS = [
  { key: "profile", label: "Profile", icon: User, description: "Manage your profile photo and the link people use to find you." },
  { key: "appearance", label: "Appearance", icon: Sun, description: "Set the color theme for this browser." },
  { key: "notifications", label: "Notifications", icon: Bell, description: "Control message sounds and browser alerts on this device." },
  { key: "privacy", label: "Privacy", icon: Lock, description: "Manage who can see your activity and who you’ve blocked." },
  { key: "security", label: "Security", icon: ShieldCheck, description: "Manage your password, two-factor authentication, and signed-in devices." },
];

export default function SettingsModal({
  onClose,
  initialTab = "profile",
  blockedUsers = [],
  onUnblock,
}) {
  const { user, refreshUser } = useAuth();
  const [params, setParams] = useSearchParams();
  const requested = params.get("section") ?? initialTab;
  const activeTab = TABS.find((item) => item.key === requested) ?? TABS[0];
  const tab = activeTab.key;

  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector('[aria-modal="true"]')) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const tabBar = (
    <nav className="flex flex-wrap content-start gap-1.5 border-b border-line bg-shell px-3 py-3 md:flex-col md:border-b-0 md:border-r md:p-3" aria-label="Settings sections">
      {TABS.map(({ key, label, icon: Icon }) => (
        <button type="button" key={key} aria-current={tab === key ? "true" : undefined} onClick={() => setParams({ section: key })}
          className={"flex min-h-10 shrink-0 items-center gap-2 rounded-md px-2.5 text-left text-sm font-medium md:w-full md:px-3 " +
            (tab === key ? "bg-accent-surface text-accent-text" : "text-muted hover:bg-hover hover:text-ink")}>
          <Icon size={16} aria-hidden="true" />
          {label}
        </button>
      ))}
    </nav>
  );

  const body = (
    <>
      {tab === "profile" && (
        <ProfileTab
          user={user}
          refreshUser={refreshUser}
        />
      )}
      {tab === "appearance" && <AppearanceTab />}
      {tab === "notifications" && <div className="space-y-4"><SoundSetting /><NotificationsTab /></div>}
      {tab === "privacy" && <PrivacyTab user={user} refreshUser={refreshUser} blockedUsers={blockedUsers} onUnblock={onUnblock} />}
      {tab === "security" && <SecurityTab refreshUser={refreshUser} />}
    </>
  );

  return (
    <div className="slim-scroll flex h-full flex-col overflow-y-auto bg-app">
      <main className="mx-auto w-full max-w-5xl flex-1 px-3 py-5 sm:px-8 sm:py-9" aria-labelledby="settings-title">
        <button type="button" onClick={onClose} aria-label="Back to chats" className="btn-quiet -ml-2 mb-3">
          <ArrowLeft size={16} aria-hidden="true" /> Back to inbox
        </button>
        <h1 id="settings-title" className="mb-5 font-display text-[30px] font-semibold tracking-[-0.035em] text-ink">Settings</h1>

        <div className="overflow-hidden rounded-xl border border-line bg-panel md:grid md:grid-cols-[190px_minmax(0,1fr)]">
          {tabBar}
          <section aria-labelledby="settings-section-title" className="min-w-0 px-4 py-5 sm:px-7 sm:py-7">
            <h2 id="settings-section-title" className="font-display text-2xl font-semibold tracking-tight text-ink">{activeTab.label}</h2>
            <p className="mb-5 mt-1 border-b border-line pb-4 text-sm text-muted">{activeTab.description}</p>
            {body}
          </section>
        </div>
      </main>
      <AppFooter innerClassName="max-w-5xl px-3 sm:px-8" />
    </div>
  );
}
