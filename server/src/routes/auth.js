import { Router } from "express";
import bcrypt from "bcryptjs";
import { prisma } from "../prisma.js";
import { signToken, authMiddleware } from "../middleware/auth.js";
import { grantHistoryReceipts } from "../receipts.js";
import { resolveUploadUrl } from "../uploads.js";

const router = Router();

const publicUser = { id: true, username: true, email: true, status: true, lastSeen: true, avatarUrl: true, isAdmin: true };

router.post("/signup", async (req, res) => {
  try {
    const { username, email, password } = req.body ?? {};
    if (!username?.trim() || !email?.trim() || !password) {
      return res.status(400).json({ error: "Username, email and password are required." });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: "Password must be at least 6 characters." });
    }
    const existing = await prisma.user.findFirst({
      where: { OR: [{ email }, { username }] },
    });
    if (existing) {
      return res.status(409).json({ error: "Username or email already taken." });
    }
    const passwordHash = await bcrypt.hash(password, 10);
    const user = await prisma.user.create({
      data: { username: username.trim(), email: email.trim().toLowerCase(), passwordHash },
      select: publicUser,
    });
    // Auto-join every public group (e.g. #general) so new users land with content
    try {
      const groups = await prisma.channel.findMany({ where: { isGroup: true }, select: { id: true } });
      for (const g of groups) {
        const exists = await prisma.channelMember.findUnique({
          where: { userId_channelId: { userId: user.id, channelId: g.id } },
        });
        if (!exists) await prisma.channelMember.create({ data: { userId: user.id, channelId: g.id } });
        // history receipts keep Seen math consistent as groups grow
        await grantHistoryReceipts(g.id, [user.id]);
      }
    } catch (e) {
      console.error("auto-join groups failed", e);
    }
    const token = signToken(user);
    res.status(201).json({ token, user });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Signup failed." });
  }
});

router.post("/login", async (req, res) => {
  try {
    const { email, password } = req.body ?? {};
    if (!email || !password) return res.status(400).json({ error: "Email and password required." });
    const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    if (!user) return res.status(401).json({ error: "Invalid credentials." });
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) return res.status(401).json({ error: "Invalid credentials." });
    const token = signToken({ id: user.id, username: user.username });
    res.json({
      token,
      user: { id: user.id, username: user.username, email: user.email, status: user.status, lastSeen: user.lastSeen, avatarUrl: user.avatarUrl ?? null, isAdmin: !!user.isAdmin },
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Login failed." });
  }
});

router.get("/me", authMiddleware, async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: publicUser,
  });
  if (!user) return res.status(404).json({ error: "User not found." });
  res.json({ user });
});

// PATCH /api/auth/me — update profile (avatar; must be an uploaded image)
router.patch("/me", authMiddleware, async (req, res) => {
  const data = {};
  if (req.body?.avatarUrl !== undefined) {
    const raw = req.body.avatarUrl;
    if (raw === null || raw === "") {
      data.avatarUrl = null;
    } else {
      const filename = resolveUploadUrl(raw);
      const ext = (filename?.split(".").pop() ?? "").toLowerCase();
      if (!filename || !["jpg", "jpeg", "png", "gif", "webp"].includes(ext)) {
        return res.status(400).json({ error: "Avatar must be an uploaded image." });
      }
      data.avatarUrl = `/uploads/${filename}`;
    }
  }
  if (Object.keys(data).length === 0) return res.status(400).json({ error: "Nothing to update." });
  const user = await prisma.user.update({ where: { id: req.user.id }, data, select: publicUser });
  res.json({ user });
});

// Directory of users (for starting DMs) — excludes self, includes presence.
// Blocked pairs (either direction) are invisible here; createDM enforces
// the same rule server-side.
router.get("/users", authMiddleware, async (req, res) => {
  const blocks = await prisma.userBlock.findMany({
    where: { OR: [{ blockerId: req.user.id }, { blockedId: req.user.id }] },
    select: { blockerId: true, blockedId: true },
  });
  const hidden = new Set();
  for (const b of blocks) hidden.add(b.blockerId === req.user.id ? b.blockedId : b.blockerId);
  const users = await prisma.user.findMany({
    where: { id: { not: req.user.id, notIn: [...hidden] } },
    select: publicUser,
    orderBy: { username: "asc" },
  });
  res.json({ users });
});

export default router;
