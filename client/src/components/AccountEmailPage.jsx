import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Check, Eye, EyeOff, Mail } from "lucide-react";
import { api } from "../api.js";
import { useAuth } from "../context/AuthContext.jsx";
import AccountLayout from "./AccountLayout.jsx";
import { authDestination } from "../lib/authDestination.js";

export default function AccountEmailPage() {
  const { pathname, hash, state } = useLocation();
  const { refreshUser } = useAuth();
  const token = new URLSearchParams(hash.slice(1)).get("token");
  const verification = pathname === "/verify-email";
  const confirming = pathname === "/reset-password" || (verification && !!token);
  const [email, setEmail] = useState(state?.email ?? "");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const signInState = { email, returnTo: authDestination(state?.returnTo) };

  const title = done && confirming ? (verification ? "Email verified" : "Password updated")
    : done || (state?.linkRequested && verification && !confirming) ? "Check your email"
    : verification ? "Verify your email"
    : confirming ? "Choose a new password" : "Reset your password";
  const action = confirming ? (verification ? "Verify my email" : "Save new password") : "Send email";
  const confirmation = confirming
    ? (verification ? "Your email is verified. You can sign in." : "Password updated. Sign in again on each device.")
    : (verification ? "If this address needs verification, we’ll send a link." : "If this address has a verified account, we’ll send a reset link.");

  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    if (confirming && !verification && password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setPending(true);
    setError("");
    try {
      if (confirming) {
        if (verification) await api.verifyEmail(token);
        else {
          await api.resetPassword(token, password);
          setPassword("");
          setConfirmPassword("");
          setShowPassword(false);
          setShowConfirmPassword(false);
        }
        window.history.replaceState(window.history.state, "", pathname);
        void refreshUser();
      } else {
        await (verification ? api.requestVerification(email) : api.requestPasswordReset(email));
      }
      setDone(true);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <AccountLayout footer={!(done && confirming) && <div className="flex flex-wrap items-center justify-between gap-3">
        <Link className="auth-link" to="/signin" state={signInState}>Return to sign in</Link>
        {confirming && !done && <Link className="auth-link" to={verification ? "/verify-email" : "/forgot-password"}
          state={signInState} onClick={() => setError("")}>Request a new link</Link>}
        {done && !confirming && <button type="button" className="auth-link" onClick={() => setDone(false)}>Use a different email</button>}
      </div>}>
        <span className="account-step-icon">{done && confirming ? <Check size={21} aria-hidden="true" /> : <Mail size={21} aria-hidden="true" />}</span>
        <h1 id="auth-heading">{title}</h1>
        {!done && <p className="account-intro">{confirming ? (verification ? "Confirm that this email address belongs to you." : "Use a passphrase of at least 15 characters.")
          : state?.linkRequested && verification ? "Open the verification link from Catch Up. You can request another below."
            : "Enter the email address you use for Catch Up."}</p>}
        {done ? <>
          <p role="status" className="account-intro">{confirmation}</p>
          {done && confirming && <Link to="/signin" state={signInState} className="btn-primary auth-submit mt-5 w-full">Sign in</Link>}
        </> : (
          <form className="auth-fields" onSubmit={submit} aria-busy={pending}>
            {!confirming && <label className="grid gap-2">
              <span className="auth-label">Email address</span>
              <input className="auth-input" type="email" autoComplete="email" required value={email}
                onChange={(event) => setEmail(event.target.value)} disabled={pending} />
            </label>}
            {confirming && !verification && token && <>
              <div>
                <label htmlFor="reset-password" className="auth-label">New password</label>
                <div className="auth-password">
                  <input id="reset-password" className="auth-input" type={showPassword ? "text" : "password"}
                    autoComplete="new-password" minLength={15} maxLength={72} required value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      if (error === "Passwords do not match.") setError("");
                    }} disabled={pending} />
                  <button type="button" disabled={pending}
                    aria-label={showPassword ? "Hide new password" : "Show new password"}
                    aria-controls="reset-password" onClick={() => setShowPassword((shown) => !shown)}
                    className="icon-btn h-8 w-8">
                    {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                  </button>
                </div>
              </div>
              <div>
                <label htmlFor="reset-password-confirm" className="auth-label">Confirm new password</label>
                <div className="auth-password">
                  <input id="reset-password-confirm" className="auth-input"
                    type={showConfirmPassword ? "text" : "password"} autoComplete="new-password"
                    minLength={15} maxLength={72} required value={confirmPassword}
                    aria-invalid={confirmPassword.length > 0 && password !== confirmPassword ? true : undefined}
                    onChange={(event) => {
                      setConfirmPassword(event.target.value);
                      if (error === "Passwords do not match.") setError("");
                    }} disabled={pending} />
                  <button type="button" disabled={pending}
                    aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
                    aria-controls="reset-password-confirm"
                    onClick={() => setShowConfirmPassword((shown) => !shown)}
                    className="icon-btn h-8 w-8">
                    {showConfirmPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                  </button>
                </div>
              </div>
            </>}
            {confirming && !token && <p role="alert" className="auth-error">Open the link in your email or request a new one.</p>}
            {error && <p role="alert" className="auth-error">{error}</p>}
            {(!confirming || token) && <button type="submit" className="btn-primary auth-submit" disabled={pending}>
              {pending ? "Please wait…" : state?.linkRequested && verification && !confirming ? "Resend verification email" : action}
            </button>}
          </form>
        )}
    </AccountLayout>
  );
}
