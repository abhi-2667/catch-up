import { Router } from "express";
import { prisma } from "../prisma.js";
import { authMiddleware } from "../middleware/auth.js";
import { viewerContext } from "../social.js";
import { validate, userSearchQuery, profileParams } from "../validation.js";

const router = Router();
router.use(authMiddleware);

const personSelect = {
  id: true,
  username: true,
  avatarUrl: true,
  isPrivate: true,
};

const userUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function findHandle(handle) {
  // Profile deep links accept a user id as well as a @handle.
  if (userUuid.test(handle)) {
    const byId = await prisma.user.findUnique({ where: { id: handle.toLowerCase() }, select: personSelect });
    if (byId) return byId;
  }
  if (!/^[\p{L}\p{N}_.-]{1,32}$/u.test(handle)) return null;
  const exact = await prisma.user.findUnique({ where: { username: handle }, select: personSelect });
  if (exact) return exact;
  const matches = await prisma.$queryRaw`
    SELECT "id" FROM "User" WHERE LOWER("username") = LOWER(${handle}) LIMIT 2
  `;
  return matches.length === 1 ? prisma.user.findUnique({ where: { id: matches[0].id }, select: personSelect }) : null;
}

router.get("/search", validate({ query: userSearchQuery }), async (req, res) => {
  const target = await findHandle(req.validatedQuery.q);
  if (!target || target.id === req.user.id) return res.json({ users: [] });
  const ctx = await viewerContext(req.user.id);
  const visible = !ctx.hidden.has(target.id);
  const users = visible ? [target] : [];
  res.json({ users });
});

router.get("/suggested", (_req, res) => res.json({ users: [] }));

router.get("/:userId/profile", validate({ params: profileParams }), async (req, res) => {
  const meId = req.user.id;
  const target = await findHandle(req.params.userId.replace(/^@/, ""));
  if (!target) return res.status(404).json({ error: "User not found." });
  const ctx = await viewerContext(meId);
  if (ctx.hidden.has(target.id)) return res.status(404).json({ error: "User not found." });
  res.json({ user: target });
});

export default router;
