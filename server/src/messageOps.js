import { prisma } from "./prisma.js";

// Shared message-level rules used by BOTH the REST routes and the socket
// handlers — one source of truth so the two paths can't drift apart.
// (Previously: REST let group admins delete but the socket handler only
// let the sender, so a moderator's delete silently did nothing live.)

// Moderation rights over someone else's message: server admins anywhere,
// group admins inside their own groups (membership role implies membership).
export async function canModerate(meId, message) {
  const me = await prisma.user.findUnique({ where: { id: meId }, select: { isAdmin: true } });
  if (me?.isAdmin) return true;
  const ch = await prisma.channel.findUnique({ where: { id: message.channelId }, select: { isGroup: true } });
  if (!ch?.isGroup) return false;
  const mine = await prisma.channelMember.findUnique({
    where: { userId_channelId: { userId: meId, channelId: message.channelId } },
    select: { role: true },
  });
  return mine?.role === "ADMIN";
}

// ---- @mentions ------------------------------------------------------------
// Tokens are resolved against the room's members at send time (case-
// insensitive, sender excluded, unknown names ignored). The rows feed the
// sidebar's "mentions you" count; a personal-room "mention" event lets the
// client alert through a muted conversation.
// Unicode-aware: usernames accept \p{L}\p{N}, so @josé must notify too.
const MENTION_RE = /@([\p{L}\p{N}_.-]{1,32})/gu;

function mentionedUsernames(text) {
  const names = new Set();
  for (const m of String(text ?? "").matchAll(MENTION_RE)) names.add(m[1].toLowerCase());
  return names;
}

// Sync a message's Mention rows to its current text. Returns the users
// NEWLY mentioned (not mentioned before this call) so the caller pings
// exactly them — an edit that keeps the same mentions stays silent.
export async function syncMentions(messageId, channelId, senderId, text, db = prisma) {
  const wanted = mentionedUsernames(text);
  const before = await db.mention.findMany({ where: { messageId }, select: { userId: true } });
  const beforeSet = new Set(before.map((r) => r.userId));
  let targets = [];
  if (wanted.size > 0) {
    const members = await db.channelMember.findMany({
      where: { channelId },
      select: { userId: true, user: { select: { id: true, username: true } } },
    });
    targets = members.filter((m) => m.userId !== senderId && wanted.has((m.user.username ?? "").toLowerCase()));
  }
  const keep = targets.map((t) => t.userId);
  // SQLite Prisma has no createMany(skipDuplicates) — but `fresh` already
  // excludes rows that exist, so a plain createMany can't collide
  const fresh = targets.filter((t) => !beforeSet.has(t.userId));
  if (fresh.length > 0) {
    await db.mention.createMany({ data: fresh.map((t) => ({ messageId, userId: t.userId })) });
  }
  // notIn [] matches every row — an edit that drops its mentions clears them
  await db.mention.deleteMany({ where: { messageId, userId: { notIn: keep } } });
  return fresh.map((t) => t.user);
}

// ---- polls -----------------------------------------------------------------
// Attached to every message object (history, acks, fan-out, sidebar preview)
// so results never need a second fetch.
export const pollInclude = {
  include: {
    options: { orderBy: { order: "asc" } },
    votes: { select: { userId: true, optionId: true, createdAt: true } },
  },
};

// Validate an incoming poll draft. Returns { question, options } or { error }.
export function validatePoll(poll) {
  const question = String(poll?.question ?? "").trim().slice(0, 200);
  const options = (Array.isArray(poll?.options) ? poll.options : [])
    .map((o) => String(o ?? "").trim().slice(0, 100))
    .filter(Boolean);
  if (!question) return { error: "The poll needs a question." };
  if (options.length < 2) return { error: "A poll needs at least 2 options." };
  if (options.length > 10) return { error: "A poll can have at most 10 options." };
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) {
    return { error: "Poll options must be different." };
  }
  return { question, options };
}

// Create the poll row (+ ordered options) for a freshly created message.
export async function createPollForMessage({ channelId, messageId, creatorId, question, options }, db = prisma) {
  return db.poll.create({
    data: {
      channelId,
      messageId,
      creatorId,
      question,
      options: { create: options.map((text, i) => ({ text, order: i })) },
    },
    ...pollInclude,
  });
}
