import jwt from "jsonwebtoken";
import { prisma } from "../prisma.js";
import { requireVerifiedEmail } from "../accountEmail.js";

// No hardcoded fallback — a default secret shipped in source lets anyone
// forge valid tokens. Refuse to boot without one (see .env.example).
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.error(
    'FATAL: JWT_SECRET is not set. Add it to server/.env — generate one with:\n' +
      '  node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"'
  );
  process.exit(1);
}

// Cookie name for the httpOnly uploads-session cookie (path-scoped to
// /uploads so it never rides along on API calls). Exported so both the auth
// routes (which set/clear it) and the static uploads gate (which reads it)
// agree on one name.
export const UPLOADS_COOKIE = "uploads_session";

// httpOnly session cookie. The browser never hands this token to JS, so an
// XSS can't exfiltrate a long-lived Bearer token from localStorage.
export const AUTH_COOKIE = "hearth_session";

export function parseCookieHeader(header, name) {
  if (!header || !name) return null;
  for (const part of String(header).split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1).trim()) || null;
    } catch {
      return null;
    }
  }
  return null;
}

export function tokenFromCookieHeader(header, name = AUTH_COOKIE) {
  return parseCookieHeader(header, name) || parseCookieHeader(header, UPLOADS_COOKIE);
}

// Bearer is preferred for non-browser clients; the browser rides the
// httpOnly cookie. `viaCookie` lets the CSRF check know which one it was.
export function readAuthToken(req) {
  const header = req.headers.authorization || "";
  if (header.startsWith("Bearer ")) return { token: header.slice(7), viaCookie: false };
  const cookie = tokenFromCookieHeader(req.headers.cookie);
  return cookie ? { token: cookie, viaCookie: true } : { token: null, viaCookie: false };
}

// The token embeds the Session row id (`sid`); revoking the row therefore
// kills that device's token on its next use instead of waiting out the 7d
// expiry. Tokens minted before sessions existed have no sid and stay
// valid until they expire (they can't be revoked — accepted trade-off).
export function signToken(user, sessionId) {
  return jwt.sign(
    { id: user.id, username: user.username, ...(sessionId ? { sid: sessionId } : {}) },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
}

// Verify the JWT AND (when it names a session) that the session is still
// alive. One indexed lookup per request — fine for SQLite at this scale,
// and the only way "sign out this device" can be enforced everywhere.
// Also throttles lastSeenAt updates (max one write per 5 min per device)
// so the "devices" list shows roughly-when each was active.
const SEEN_STALE_MS = 5 * 60 * 1000;
export async function verifyTokenWithSession(token) {
  const payload = jwt.verify(token, JWT_SECRET);
  if (!payload.sid && requireVerifiedEmail) throw new Error("Session required");
  if (payload.sid) {
    const session = await prisma.session.findUnique({
      where: { id: payload.sid },
      select: { userId: true, revokedAt: true, lastSeenAt: true, user: { select: { emailVerifiedAt: true } } },
    });
    if (!session || session.userId !== payload.id || session.revokedAt ||
        (requireVerifiedEmail && !session.user.emailVerifiedAt)) {
      const err = new Error("Session revoked");
      err.code = "SESSION_REVOKED";
      throw err;
    }
    const now = Date.now();
    if (now - new Date(session.lastSeenAt).getTime() > SEEN_STALE_MS) {
      // fire-and-forget: staleness of a "last active" hint never matters
      prisma.session
        .update({ where: { id: payload.sid }, data: { lastSeenAt: new Date(now) } })
        .catch(() => {});
    }
  }
  return payload;
}

const CLIENT_ORIGIN = (process.env.CLIENT_URL || "http://localhost:5173").replace(/\/$/, "");
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export async function authMiddleware(req, res, next) {
  const { token, viaCookie } = readAuthToken(req);
  if (!token) return res.status(401).json({ error: "Missing token" });
  // Cookies are sent automatically, so a mutating request must prove it came
  // from our own origin (SameSite=Lax is the first line of defence).
  if (viaCookie && !SAFE_METHODS.has(req.method)) {
    const origin = req.headers.origin;
    if (origin !== CLIENT_ORIGIN) {
      return res.status(403).json({ error: "Cross-origin request blocked." });
    }
  }
  try {
    req.user = await verifyTokenWithSession(token);
    req.token = token; // raw token, for minting the uploads cookie on /me
    next();
  } catch (e) {
    if (e?.code === "SESSION_REVOKED") {
      return res.status(401).json({ error: "Session signed out." });
    }
    return res.status(401).json({ error: "Invalid token" });
  }
}

// Raw signature check only — for callers that manage sessions themselves.
export function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}
