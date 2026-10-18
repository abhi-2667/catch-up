import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, setTokenGetter } from "../api.js";

const AuthContext = createContext(null);
const TOKEN_KEY = "hearth.token";

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || "");
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    setTokenGetter(() => token);
  }, [token]);

  useEffect(() => {
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }
    localStorage.setItem(TOKEN_KEY, token);
    setLoading(true);
    api
      .me()
      .then(({ user }) => {
        setUser(user);
        setError("");
      })
      .catch(() => {
        setToken("");
        localStorage.removeItem(TOKEN_KEY);
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, [token]);

  const signup = useCallback(async (payload) => {
    setError("");
    const data = await api.signup(payload).catch((e) => {
      setError(e.message);
      throw e;
    });
    setToken(data.token);
    localStorage.setItem(TOKEN_KEY, data.token);
    setUser(data.user);
  }, []);

  const login = useCallback(async (payload) => {
    setError("");
    const data = await api.login(payload).catch((e) => {
      setError(e.message);
      throw e;
    });
    setToken(data.token);
    localStorage.setItem(TOKEN_KEY, data.token);
    setUser(data.user);
  }, []);

  const logout = useCallback(() => {
    setToken("");
    setUser(null);
    localStorage.removeItem(TOKEN_KEY);
  }, []);

  const refreshUser = useCallback(async () => {
    if (!token) return;
    try {
      const { user } = await api.me();
      setUser(user);
    } catch {
      /* keep stale user on failure */
    }
  }, [token]);

  const value = useMemo(
    () => ({ token, user, loading, error, setError, signup, login, logout, refreshUser }),
    [token, user, loading, error, signup, login, logout, refreshUser]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
