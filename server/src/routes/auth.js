import { Router } from "express";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { prisma } from "../prisma.js";
import { signToken, authMiddleware, UPLOADS_COOKIE, AUTH_COOKIE } from "../middleware/auth.js";
import { disconnectSession, disconnectUser } from "../sockets/index.js";
import { grantHistoryReceipts } from "../receipts.js";
import { resolveUploadUrl, ownsUpload } from "../uploads.js";
import {
  generateTotpSecret,
  verifyTotp,
  otpauthUri,
  encryptTotpSecret,
  decryptTotpSecret,
} from "../totp.js";
import { viewerContext, visibleWhere, maskPresence, emitPresenceUpdate, emitPresenceScopeChange } from "../social.js";
import {
  validate,
  signupBody,
  loginBody,
  twoFactorSetupBody,
  twoFactorEnableBody,
  twoFactorDisableBody,
  passwordChangeBody,
  updateProfileBody,
  sessionParams,
  unsupportedClearAt,
} from "../validation.js";

const router = Router();

// JWT secret, for the short-lived "password ok, 2FA pending" temp tokens.
const JWT_SECRET = process.env.JWT_SECRET;

// ---- device sessions -------------------------------------------------------
// Every login/signup mints a Session row and embeds its id in the JWT
// (`sid`). authMiddleware rejects tokens whose row was revoked, so
// "sign out this device" (or "everywhere else") takes effect immediately.

function uaTruncate(req) {
  return String(req.headers["user-agent"] ?? "").slice(0, 200) || null;
}
function ipTruncate(req) {
  // ip is stored to help RECOGNIZE your own devices; never shown to others
  return String(req.ip ?? "").slice(0, 45) || null;
}

async function createSession(req, userId) {
  // Keep the table bounded: expired/revoked rows are dead weight, and a
  // single account shouldn't accumulate hundreds of active devices.
  const now = Date.now();
  await prisma.session
    .deleteMany({
      where: {
        userId,
        OR: [
          { revokedAt: { not: null } },
          { lastSeenAt: { lt: new Date(now - 7 * 24 * 60 * 60 * 1000) } },
        ],
      },
    })
    .catch(() => {});
  const session = await prisma.session.create({
    data: { userId, userAgent: uaTruncate(req), ip: ipTruncate(req) },
  });
  const extra = await prisma.session
    .findMany({
      where: { userId, revokedAt: null },
      orderBy: { lastSeenAt: "desc" },
      skip: 10,
      select: { id: true },
    })
    .catch(() => []);
  if (extra.length > 0) {
    await prisma.session
      .updateMany({ where: { id: { in: extra.map((s) => s.id) } }, data: { revokedAt: new Date() } })
      .catch(() => {});
    for (const s of extra) disconnectSession(req.app.get("io"), s.id);
  }
  return session;
}

// Kick off a session: create the row, sign the token with its id, set the
// uploads cookie. Shared by signup, login and the 2FA second step.
async function startSession(req, res, user, status = 200) {
  const session = await createSession(req, user.id);
  const token = signToken(user, session.id);
  setAuthCookie(res, token);
  setUploadsCookie(res, token);
  const body = {
    token,
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      status: user.status,
      lastSeen: user.lastSeen,
      avatarUrl: user.avatarUrl ?? null,
      isAdmin: !!user.isAdmin,
      statusEmoji: user.statusEmoji ?? null,
      statusText: user.statusText ?? null,
      statusClearAt: user.statusClearAt ?? null,
      totpEnabled: !!user.totpEnabled,
    },
  };
  if (status === 201) res.status(201).json(body);
  else res.json(body);
}

const publicUser = {
  id: true,
  username: true,
  email: true,
  status: true,
  lastSeen: true,
  avatarUrl: true,
  isAdmin: true,
  isPrivate: true,
  statusEmoji: true,
  statusText: true,
  statusClearAt: true,
};

// httpOnly cookie carrying the same JWT, scoped to /uploads only. Lets
// <img>/<a> tags load private files WITHOUT putting the token in the URL
// (a `?t=` query leaks into server logs, browser history and Referer
// headers). The client's api.assetUrl now returns the bare path and the
// browser attaches this cookie automatically.
const COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000; // matches the JWT's 7d
function setAuthCookie(res, token) {
  res.cookie(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: COOKIE_MAX_AGE,
    path: "/",
  });
}
function clearAuthCookie(res) {
  res.clearCookie(AUTH_COOKIE, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });
}
function setUploadsCookie(res, token) {
  res.cookie(UPLOADS_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: COOKIE_MAX_AGE,
    path: "/uploads",
  });
}
function clearUploadsCookie(res) {
  res.clearCookie(UPLOADS_COOKIE, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/uploads",
  });
}

router.post("/signup", validate({ body: signupBody }), async (req, res) => {
  try {
    // validation.js has already trimmed the username, lower-cased the email
    // and enforced the password rules — use the transformed copy as-is.
    const { username, email, password } = req.body;
    const existing = await prisma.user.findFirst({
      where: { OR: [{ email }, { username }] },
    });
    if (existing) {
      return res.status(409).json({ error: "Username or email already taken." });
    }
    const passwordHash = await bcrypt.hash(password, 10);
    const user = await prisma.user.create({
      data: { username, email, passwordHash },
      select: publicUser,
    });
    // Auto-join PUBLIC rooms only (the seeded #general) so new users land
    // with content. Joining every group was a privacy bug: a brand-new
    // account could read the history of every private group ever created.
    try {
      const groups = await prisma.channel.findMany({
        where: { isGroup: true, isPublic: true },
        select: { id: true },
      });
      for (const g of groups) {
        const exists = await prisma.channelMember.findUnique({
          where: { userId_channelId: { userId: user.id, channelId: g.id } },
        });
        if (!exists) await prisma.channelMember.create({ data: { userId: user.id, channelId: g.id, acceptedAt: new Date() } });
        // history receipts keep Seen math consistent as groups grow
        await grantHistoryReceipts(g.id, [user.id]);
      }
    } catch (e) {
      console.error("auto-join groups failed", e);
    }
    await startSession(req, res, user, 201);
  } catch (e) {
    // a concurrent signup can win the unique race after our findFirst —
    // report it as the conflict it is instead of a 500
    if (e?.code === "P2002") {
      return res.status(409).json({ error: "Username or email already taken." });
    }
    console.error(e);
    res.status(500).json({ error: "Signup failed." });
  }
});

router.post("/login", validate({ body: loginBody }), async (req, res) => {
  try {
    const { email, password, tempToken, code } = req.body;

    // ---- second step of a 2FA login: temp token + TOTP/backup code ----
    if (tempToken !== undefined) {
      let payload;
      try {
        payload = jwt.verify(String(tempToken), JWT_SECRET);
      } catch {
        return res.status(401).json({ error: "Sign-in expired — try again." });
      }
      if (payload.step !== "2fa") return res.status(401).json({ error: "Invalid sign-in token." });
      const user = await prisma.user.findUnique({ where: { id: payload.id } });
      if (!user?.totpEnabled) return res.status(401).json({ error: "Two-factor is no longer enabled." });
      const ok = await verifySecondFactor(user, code);
      if (!ok) return res.status(401).json({ error: "Wrong code." });
      return startSession(req, res, user);
    }

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) return res.status(401).json({ error: "Invalid credentials." });
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) return res.status(401).json({ error: "Invalid credentials." });

    // 2FA enabled → password alone isn't enough; hand back a short-lived
    // temp token and let the client ask for the authenticator code.
    if (user.totpEnabled) {
      const temp = jwt.sign({ id: user.id, username: user.username, step: "2fa" }, JWT_SECRET, {
        expiresIn: "10m",
      });
      return res.json({ requires2FA: true, tempToken: temp });
    }
    await startSession(req, res, user);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Login failed." });
  }
});

// Accept a 6-digit TOTP code or any unused backup code (stored bcrypt-
// hashed; a match burns that code so a stolen list can't be replayed).
async function verifySecondFactor(user, code) {
  const raw = String(code ?? "").replace(/[\s-]/g, "");
  if (!raw) return false;
  if (verifyTotp(decryptTotpSecret(user.totpSecret), raw)) return true;
  if (!user.backupCodes) return false;
  // Backup codes are single-use. Re-read and consume inside one transaction
  // so two simultaneous logins with the same code can't both succeed.
  try {
    return await prisma.$transaction(async (tx) => {
      const fresh = await tx.user.findUnique({ where: { id: user.id }, select: { backupCodes: true } });
      if (!fresh?.backupCodes) return false;
      let hashed;
      try {
        hashed = JSON.parse(fresh.backupCodes);
      } catch {
        return false;
      }
      for (let i = 0; i < hashed.length; i++) {
        if (await bcrypt.compare(raw, hashed[i])) {
          hashed.splice(i, 1);
          await tx.user.update({
            where: { id: user.id },
            data: { backupCodes: hashed.length ? JSON.stringify(hashed) : null },
          });
          return true;
        }
      }
      return false;
    });
  } catch {
    return false;
  }
}

router.get("/me", authMiddleware, async (req, res) => {
  let user = await prisma.user.findUnique({
    where: { id: req.user.id },
    // totpEnabled is only ever returned on /me (own account) — the public
    // directory keeps using `publicUser` and never sees it
    select: { ...publicUser, totpEnabled: true },
  });
  if (!user) return res.status(404).json({ error: "User not found." });
  // lazily expire a custom status whose clear-time has passed (no cron
  // needed — first viewer after the deadline wipes it)
  if (user.statusClearAt && user.statusClearAt <= new Date()) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: { statusEmoji: null, statusText: null, statusClearAt: null },
      select: { ...publicUser, totpEnabled: true },
    });
  }
  // refresh the uploads cookie on every session check — an existing
  // logged-in user (valid localStorage token) silently picks it up here
  if (req.token) setUploadsCookie(res, req.token);
  res.json({ user: { ...user, totpEnabled: user.totpEnabled ?? false } });
});

// POST /api/auth/logout — revoke THIS device's session (if the token names
// one) and clear the uploads cookie. The JWT copy on the client is simply
// discarded; with its session revoked it would 401 on next use anyway.
router.post("/logout", authMiddleware, async (req, res) => {
  if (req.user.sid) {
    try {
      await prisma.session.update({
        where: { id: req.user.sid },
        data: { revokedAt: new Date() },
      });
    } catch {
      /* already revoked/gone — nothing to do */
    }
    disconnectSession(req.app.get("io"), req.user.sid);
  }
  clearAuthCookie(res);
  clearUploadsCookie(res);
  res.json({ ok: true });
});

// ---- device sessions ------------------------------------------------------
// GET /api/auth/sessions — my signed-in devices, newest activity first.
router.get("/sessions", authMiddleware, async (req, res) => {
  const rows = await prisma.session.findMany({
    where: { userId: req.user.id, revokedAt: null },
    orderBy: { lastSeenAt: "desc" },
  });
  res.json({
    sessions: rows.map((s) => ({
      id: s.id,
      current: s.id === req.user.sid,
      userAgent: s.userAgent,
      ip: s.ip,
      createdAt: s.createdAt,
      lastSeenAt: s.lastSeenAt,
    })),
  });
});

// DELETE /api/auth/sessions — sign out everywhere EXCEPT this device.
router.delete("/sessions", authMiddleware, async (req, res) => {
  const result = await prisma.session.updateMany({
    where: { userId: req.user.id, revokedAt: null, ...(req.user.sid ? { id: { not: req.user.sid } } : {}) },
    data: { revokedAt: new Date() },
  });
  disconnectUser(req.app.get("io"), req.user.id, { exceptSid: req.user.sid });
  res.json({ revoked: result.count });
});

// DELETE /api/auth/sessions/:id — sign out one device (must be mine).
router.delete("/sessions/:id", authMiddleware, validate({ params: sessionParams }), async (req, res) => {
  const session = await prisma.session.findUnique({ where: { id: req.params.id } });
  if (!session || session.userId !== req.user.id) {
    return res.status(404).json({ error: "Session not found." });
  }
  if (session.revokedAt) return res.json({ ok: true, alreadyRevoked: true });
  await prisma.session.update({
    where: { id: session.id },
    data: { revokedAt: new Date() },
  });
  disconnectSession(req.app.get("io"), session.id);
  const current = session.id === req.user.sid;
  if (current) clearAuthCookie(res);
  res.json({ ok: true, current });
});

// ---- two-factor auth (TOTP) ----------------------------------------------
// POST /api/auth/2fa/setup — generate (but don't enable) a secret. Called
// again on re-setup, which invalidates any pending secret.
router.post("/2fa/setup", authMiddleware, validate({ body: twoFactorSetupBody }), async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!user) return res.status(404).json({ error: "User not found." });
  // A stolen session must not be able to replace (and thereby break) the
  // authenticator on an account that already has 2FA enabled.
  if (user.totpEnabled) return res.status(400).json({ error: "Turn off two-factor first." });
  if (!(await bcrypt.compare(req.body.password, user.passwordHash))) {
    return res.status(403).json({ error: "Wrong password." });
  }
  const secret = generateTotpSecret();
  await prisma.user.update({ where: { id: req.user.id }, data: { totpSecret: encryptTotpSecret(secret) } });
  res.json({ secret, otpauth: otpauthUri(user.username, secret) });
});

// POST /api/auth/2fa/enable — verify a live code, flip it on, hand back
// one-time backup codes (plaintext here, bcrypt-hashed at rest).
router.post("/2fa/enable", authMiddleware, validate({ body: twoFactorEnableBody }), async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!user.totpSecret) return res.status(400).json({ error: "Start setup first." });
  if (user.totpEnabled) return res.status(400).json({ error: "Two-factor is already on." });
  if (!(await bcrypt.compare(req.body.password, user.passwordHash))) {
    return res.status(403).json({ error: "Wrong password." });
  }
  if (!verifyTotp(decryptTotpSecret(user.totpSecret), req.body.code)) {
    return res.status(400).json({ error: "Wrong code — check your authenticator app." });
  }
  // readable in groups of 4; crypto-random over an unambiguous alphabet
  const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const backupCodes = Array.from({ length: 10 }, () => {
    const bytes = crypto.randomBytes(8);
    let out = "";
    for (let i = 0; i < 8; i++) {
      out += ALPHA[bytes[i] % ALPHA.length];
      if (i === 3) out += "-";
    }
    return out;
  });
  const hashed = await Promise.all(
    // hash the DASHLESS form: verifySecondFactor strips separators before
    // comparing, so "ABCD-EFGH" and "ABCDEFGH" both land on one hash
    backupCodes.map((c) => bcrypt.hash(c.replace(/-/g, ""), 10))
  );
  await prisma.user.update({
    where: { id: user.id },
    data: { totpEnabled: true, backupCodes: JSON.stringify(hashed) },
  });
  res.json({ ok: true, backupCodes });
});

// POST /api/auth/2fa/disable — require a live code (or password) to undo,
// so a stolen unlocked laptop can't strip 2FA off the account.
router.post("/2fa/disable", authMiddleware, validate({ body: twoFactorDisableBody }), async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!user.totpEnabled) return res.status(400).json({ error: "Two-factor isn't on." });
  const { code, password } = req.body;
  const codeOk = verifyTotp(decryptTotpSecret(user.totpSecret), code);
  const passwordOk = password ? await bcrypt.compare(password, user.passwordHash) : false;
  if (!codeOk && !passwordOk) {
    return res.status(400).json({ error: "Enter your authenticator code or password." });
  }
  await prisma.user.update({
    where: { id: user.id },
    data: { totpEnabled: false, totpSecret: null, backupCodes: null },
  });
  res.json({ ok: true });
});

// POST /api/auth/password — change the password. Requires the current one,
// then revokes every OTHER device so a forgotten session can't stay alive.
router.post("/password", authMiddleware, validate({ body: passwordChangeBody }), async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!user) return res.status(404).json({ error: "User not found." });
  if (!(await bcrypt.compare(req.body.currentPassword, user.passwordHash))) {
    return res.status(403).json({ error: "Current password is wrong." });
  }
  if (req.body.currentPassword === req.body.newPassword) {
    return res.status(400).json({ error: "Choose a different password." });
  }
  const passwordHash = await bcrypt.hash(req.body.newPassword, 10);
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash } });
  await prisma.session.updateMany({
    where: {
      userId: user.id,
      revokedAt: null,
      ...(req.user.sid ? { id: { not: req.user.sid } } : {}),
    },
    data: { revokedAt: new Date() },
  });
  disconnectUser(req.app.get("io"), user.id, { exceptSid: req.user.sid });
  res.json({ ok: true });
});

// PATCH /api/auth/me — update profile (avatar must be an uploaded image;
// status is the Slack-style emoji+text custom status)
router.patch("/me", authMiddleware, validate({ body: updateProfileBody }), async (req, res) => {
  const body = req.body;
  const data = {};
  if (body.avatarUrl !== undefined) {
    const raw = body.avatarUrl;
    if (raw === null || raw === "") {
      data.avatarUrl = null;
    } else {
      const filename = resolveUploadUrl(raw);
      const ext = (filename?.split(".").pop() ?? "").toLowerCase();
      if (!filename || !["jpg", "jpeg", "png", "gif", "webp"].includes(ext)) {
        return res.status(400).json({ error: "Avatar must be an uploaded image." });
      }
      if (!(await ownsUpload(req.user.id, filename))) {
        return res.status(403).json({ error: "Upload the image first." });
      }
      data.avatarUrl = `/uploads/${filename}`;
    }
  }
  if (body.statusEmoji !== undefined || body.statusText !== undefined || body.statusClearAt !== undefined) {
    // the schema already trimmed/limited emoji and text
    const emoji = body.statusEmoji ?? "";
    const text = body.statusText ?? "";
    // a deadline was explicitly requested (null means "no deadline")
    const deadlineRequested = body.statusClearAt !== undefined && body.statusClearAt !== null;
    let clearAt = null;
    if (deadlineRequested && body.statusClearAt !== unsupportedClearAt) {
      const d = new Date(body.statusClearAt);
      clearAt = Number.isNaN(d.getTime()) || d <= new Date() ? null : d; // past/invalid → already expired
    }
    if (!emoji && !text) {
      // no content → clear the status outright
      data.statusEmoji = null;
      data.statusText = null;
      data.statusClearAt = null;
    } else if (deadlineRequested && !clearAt) {
      // a deadline was asked for but is invalid/already past → clear now
      data.statusEmoji = null;
      data.statusText = null;
      data.statusClearAt = null;
    } else {
      data.statusEmoji = emoji || null;
      data.statusText = text || null;
      data.statusClearAt = clearAt;
    }
  }
  // Instagram-style privacy toggle — strangers stop seeing presence/status
  // the moment this lands (the emit below masks their cached copies too).
  // `booleanish` means the string "false" can no longer flip this to true.
  if (body.isPrivate !== undefined) data.isPrivate = body.isPrivate;
  if (Object.keys(data).length === 0) return res.status(400).json({ error: "Nothing to update." });
  const user = await prisma.user.update({ where: { id: req.user.id }, data, select: publicUser });
  // Live presence/status change: public accounts broadcast to everyone,
  // private accounts only to themselves + accepted followers/following.
  // Going private additionally pushes a masked beat to the whole world
  // first, so no stale "online" dot survives on a stranger's sidebar.
  const io = req.app.get("io");
  if (io) {
    if ("isPrivate" in data && data.isPrivate) {
      await emitPresenceScopeChange(io, user);
    } else if ("isPrivate" in data || "statusEmoji" in data || "statusText" in data) {
      await emitPresenceUpdate(io, user);
    }
  }
  res.json({ user });
});

// Directory of users (for starting DMs / adding to rooms) — excludes self
// and blocked pairs, hides private accounts you have no follow edge with,
// masks their presence, and NEVER exposes emails (handles are the identity).
const { email: _directoryEmail, ...directorySelect } = publicUser;
router.get("/users", authMiddleware, async (req, res) => {
  const ctx = await viewerContext(req.user.id);
  const users = await prisma.user.findMany({
    where: visibleWhere(ctx),
    select: directorySelect,
    orderBy: { username: "asc" },
  });
  res.json({ users: maskPresence(users, ctx) });
});

export default router;
