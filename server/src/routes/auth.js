import { Router } from "express";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { prisma } from "../prisma.js";
import { readAuthToken, signToken, authMiddleware, UPLOADS_COOKIE, AUTH_COOKIE } from "../middleware/auth.js";
import { disconnectSession, disconnectUser } from "../sockets/index.js";
import { resolveStoredUpload, ownsUpload } from "../uploads.js";
import {
  generateTotpSecret,
  verifyTotp,
  otpauthUri,
  encryptTotpSecret,
  decryptTotpSecret,
} from "../totp.js";
import { emitPresenceUpdate } from "../social.js";
import { accountMailEnabled, digestToken, issueAccountLink, lockAccount, requireVerifiedEmail } from "../accountEmail.js";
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
  accountEmailBody,
  verifyEmailBody,
  resetPasswordBody,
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

async function createSession(req, user) {
  const userId = user.id;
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
  const session = await prisma.$transaction(async (tx) => {
    await lockAccount(tx, userId);
    const current = await tx.user.findUnique({ where: { id: userId } });
    if (!current || current.passwordHash !== user.passwordHash ||
        (requireVerifiedEmail && !current.emailVerifiedAt)) return null;
    return tx.session.create({ data: { userId, userAgent: uaTruncate(req), ip: ipTruncate(req) } });
  });
  if (!session) return null;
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
  const session = await createSession(req, user);
  if (!session) return res.status(401).json({ error: "Sign-in expired. Please try again." });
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
      totpEnabled: !!user.totpEnabled,
      emailVerifiedAt: user.emailVerifiedAt,
      accountEmailAvailable: accountMailEnabled,
    },
  };
  if (status === 201) res.status(201).json(body);
  else res.json(body);
}

const publicUser = {
  id: true,
  username: true,
  email: true,
  emailVerifiedAt: true,
  status: true,
  lastSeen: true,
  avatarUrl: true,
  isAdmin: true,
  isPrivate: true,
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
    const passwordHash = await bcrypt.hash(password, 10);
    const user = await prisma.$transaction(async (tx) => {
      // Serialize same-handle signups, including case variants, without
      // renaming handles already stored by earlier versions.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(LOWER(${username}), 0))`;
      const matches = await tx.$queryRaw`
        SELECT "id" FROM "User" WHERE "email" = ${email} OR LOWER("username") = LOWER(${username}) LIMIT 1
      `;
      if (matches.length) return null;
      return tx.user.create({ data: { username, email, passwordHash } });
    });
    if (!user) return res.status(409).json({ error: "Username or email already taken." });
    if (accountMailEnabled) queueAccountEmail("verify", email);
    if (requireVerifiedEmail) return res.status(201).json({ requiresEmailVerification: true });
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
      if (payload.credential !== credentialVersion(user)) return res.status(401).json({ error: "Sign-in expired. Please try again." });
      const ok = await verifySecondFactor(user, code);
      if (!ok) return res.status(401).json({ error: "Wrong code." });
      return startSession(req, res, user);
    }

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) return res.status(401).json({ error: "Invalid credentials." });
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) return res.status(401).json({ error: "Invalid credentials." });
    if (requireVerifiedEmail && !user.emailVerifiedAt) {
      queueAccountEmail("verify", user.email);
      return res.json({ requiresEmailVerification: true });
    }

    // 2FA enabled → password alone isn't enough; hand back a short-lived
    // temp token and let the client ask for the authenticator code.
    if (user.totpEnabled) {
      const temp = jwt.sign({ id: user.id, step: "2fa", credential: credentialVersion(user) }, JWT_SECRET, {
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

function credentialVersion(user) {
  return crypto.createHmac("sha256", JWT_SECRET).update(user.passwordHash).digest("hex");
}

function queueAccountEmail(purpose, email) {
  issueAccountLink(purpose, email).catch(() => console.error("Account email delivery failed."));
}

for (const [path, purpose] of [["/verification-email", "verify"], ["/forgot-password", "reset"]]) {
  router.post(path, validate({ body: accountEmailBody }), (req, res) => {
    if (!accountMailEnabled) return res.status(503).json({ error: "Account email is unavailable on this server." });
    queueAccountEmail(purpose, req.body.email);
    res.status(202).json({ ok: true });
  });
}

async function consumeAccountLink(purpose, token, updateAccount) {
  const digest = digestToken(token);
  const link = await prisma.accountLink.findUnique({ where: { digest } });
  if (!link || link.purpose !== purpose || link.expiresAt <= new Date()) return null;
  return prisma.$transaction(async (tx) => {
    await lockAccount(tx, link.userId);
    const result = await tx.accountLink.deleteMany({ where: { digest, purpose, expiresAt: { gt: new Date() } } });
    if (!result.count) return null;
    await updateAccount(tx, link.userId);
    return link.userId;
  });
}

router.post("/verify-email", validate({ body: verifyEmailBody }), async (req, res) => {
  const userId = await consumeAccountLink("verify", req.body.token, (tx, id) =>
    tx.user.update({ where: { id }, data: { emailVerifiedAt: new Date() } }));
  if (!userId) return res.status(400).json({ error: "This verification link is invalid or expired. Request a new one." });
  res.json({ ok: true });
});

router.post("/reset-password", validate({ body: resetPasswordBody }), async (req, res) => {
  const { token, password } = req.body;
  const userId = await consumeAccountLink("reset", token, async (tx, id) => {
    await tx.user.update({ where: { id }, data: { passwordHash: await bcrypt.hash(password, 10) } });
    await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
  });
  if (!userId) return res.status(400).json({ error: "This reset link is invalid or expired. Request a new one." });
  disconnectUser(req.app.get("io"), userId);
  if (tokenFromRequestForAccount(req, userId)) {
    clearAuthCookie(res);
    clearUploadsCookie(res);
  }
  res.json({ ok: true });
});

function tokenFromRequestForAccount(req, userId) {
  try {
    const token = readAuthToken(req).token;
    return !!token && jwt.verify(token, JWT_SECRET).id === userId;
  } catch {
    return false;
  }
}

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
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    // Only the signed-in account sees its authenticator setting.
    select: { ...publicUser, totpEnabled: true },
  });
  if (!user) return res.status(404).json({ error: "User not found." });
  // refresh the uploads cookie on every session check — an existing
  // logged-in user (valid localStorage token) silently picks it up here
  if (req.token) setUploadsCookie(res, req.token);
  res.json({ user: { ...user, totpEnabled: user.totpEnabled ?? false, accountEmailAvailable: accountMailEnabled } });
});

// POST /api/auth/logout — revoke THIS device's session (if the token names
// one) and clear the uploads cookie. The JWT copy on the client is simply
// discarded; with its session revoked it would 401 on next use anyway.
router.post("/logout", authMiddleware, async (req, res) => {
  if (req.user.sid) {
    await prisma.session.updateMany({
      where: { id: req.user.sid, revokedAt: null },
      data: { revokedAt: new Date() },
    });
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
      const filename = await resolveStoredUpload(raw);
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
  if (body.isPrivate !== undefined) data.isPrivate = body.isPrivate;
  if (Object.keys(data).length === 0) return res.status(400).json({ error: "Nothing to update." });
  const user = await prisma.user.update({ where: { id: req.user.id }, data, select: publicUser });
  if ("isPrivate" in data) await emitPresenceUpdate(req.app.get("io"), user.id);
  res.json({ user });
});


// Retain the old response shape for installed clients without exposing a directory.
router.get("/users", authMiddleware, (_req, res) => res.json({ users: [] }));

export default router;
