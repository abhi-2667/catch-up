import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api } from "../api.js";
import { disableNotifications } from "../lib/push.js";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // The session token is an httpOnly cookie, so boot means "ask the server
  // who I am" rather than reading a token from localStorage.
  useEffect(() => {
    let alive = true;
    api
      .me()
      .then(({ user }) => {
        if (!alive) return;
        setUser(user);
        setError("");
      })
      .catch(() => {
        if (!alive) return;
        setUser(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  // Any API call can discover that the session was revoked (logout on another
  // device, password change, expiry). Drop straight back to the auth screen.
  useEffect(() => {
    const onUnauthorized = () => setUser(null);
    window.addEventListener("hearth:unauthorized", onUnauthorized);
    return () => window.removeEventListener("hearth:unauthorized", onUnauthorized);
  }, []);

  const signup = useCallback(async (payload) => {
    setError("");
    const data = await api.signup(payload).catch((e) => {
      setError(e.message);
      throw e;
    });
    setUser(data.user);
    setLoading(false);
    return data;
  }, []);

  const login = useCallback(async (payload) => {
    setError("");
    const data = await api.login(payload).catch((e) => {
      setError(e.message);
      throw e;
    });
    // 2FA in play: password was right but we still need the one-time code.
    // Hand the challenge back to the page; nothing to store yet.
    if (data.requires2FA) return data;
    setUser(data.user);
    setLoading(false);
    return data;
  }, []);

  const logout = useCallback(() => {
    // Best-effort: stop push delivery locally before the session goes away.
    disableNotifications().catch(() => {});
    api.logout().catch(() => {});
    setUser(null);
    setError("");
  }, []);

  const refreshUser = useCallback(async () => {
    if (!user) return;
    try {
      const { user: fresh } = await api.me();
      setUser(fresh);
    } catch {
      /* keep stale user on failure */
    }
  }, [user]);

  const value = useMemo(
    () => ({ user, loading, error, setError, signup, login, logout, refreshUser }),
    [user, loading, error, signup, login, logout, refreshUser]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
