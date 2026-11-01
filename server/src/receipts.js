import { prisma } from "./prisma.js";

// SQLite has a hard limit on bound parameters per statement. Large channels
// (backfilled history + many new members) can exceed it with one createMany,
// so insert in bounded batches.
const RECEIPT_CHUNK = 4_000;
async function createReceipts(rows) {
  for (let i = 0; i < rows.length; i += RECEIPT_CHUNK) {
    await prisma.messageReceipt.createMany({ data: rows.slice(i, i + RECEIPT_CHUNK) });
  }
}

// Flip every not-yet-fully-read message in the channel whose receipts now
// cover all other members. Returns the flipped ids (for live broadcast).
// `candidateIds` scopes the scan to messages that just gained receipts —
// only those can have changed state — falling back to the full unread set
// (e.g. when membership itself changed and coverage may have shifted).
export async function refreshFullyRead(channelId, candidateIds = null) {
  const memberCount = await prisma.channelMember.count({ where: { channelId } });
  const need = Math.max(0, memberCount - 1);
  const scoped = Array.isArray(candidateIds) && candidateIds.length > 0;
  const pending = await prisma.message.findMany({
    where: {
      channelId,
      isRead: false,
      ...(scoped ? { id: { in: candidateIds } } : {}),
    },
    include: { _count: { select: { receipts: true } } },
  });
  const fully = pending.filter((m) => m._count.receipts >= need).map((m) => m.id);
  for (let i = 0; i < fully.length; i += RECEIPT_CHUNK) {
    await prisma.message.updateMany({
      where: { id: { in: fully.slice(i, i + RECEIPT_CHUNK) } },
      data: { isRead: true, readAt: new Date() },
    });
  }
  return fully;
}

// Record userId as having read every message in the channel not sent by
// them. Returns ids that became fully-read (seen by EVERYONE) as a result.
export async function markChannelRead(channelId, userId) {
  const unread = await prisma.message.findMany({
    where: { channelId, senderId: { not: userId }, receipts: { none: { userId } } },
    select: { id: true },
  });
  if (unread.length === 0) return [];
  try {
    await createReceipts(unread.map((m) => ({ messageId: m.id, userId })));
  } catch {
    // parallel tabs may race on the same receipts — recount below anyway
  }
  // only the messages that just gained THIS user's receipt can have flipped
  return refreshFullyRead(
    channelId,
    unread.map((m) => m.id)
  );
}

// Give (new) members receipts for existing history — they weren't here,
// so nothing should show unread for them, and coverage keeps pace with
// membership growth (otherwise every join silently breaks Seen math).
export async function grantHistoryReceipts(channelId, userIds) {
  const fresh = [...new Set((userIds ?? []).filter((id) => typeof id === "string"))];
  if (fresh.length === 0) return 0;
  const msgs = await prisma.message.findMany({ where: { channelId }, select: { id: true } });
  if (msgs.length === 0) return 0;
  const ids = msgs.map((m) => m.id);
  const have = await prisma.messageReceipt.findMany({
    where: { messageId: { in: ids }, userId: { in: fresh } },
    select: { messageId: true, userId: true },
  });
  const haveSet = new Set(have.map((h) => `${h.messageId}:${h.userId}`));
  const rows = [];
  for (const m of ids) {
    for (const userId of fresh) {
      if (!haveSet.has(`${m}:${userId}`)) rows.push({ messageId: m, userId });
    }
  }
  if (rows.length > 0) await createReceipts(rows);
  return rows.length;
}

// ONE-TIME cleanup of the migration-era over-claim (do NOT run at boot):
// for 3+ member groups, drop all receipts on currently-Seen messages and
// reset their flags. Real readers re-register by opening the chat, so this
// heals naturally; DMs are untouched (their receipts are exact).
export async function stripGroupFabrications() {
  const groups = await prisma.channel.findMany({
    where: { isGroup: true },
    include: { members: { select: { userId: true } } },
  });
  let msgs = 0;
  let receipts = 0;
  for (const g of groups) {
    if (g.members.length < 3) continue;
    const flagged = await prisma.message.findMany({
      where: { channelId: g.id, isRead: true },
      select: { id: true },
    });
    if (flagged.length === 0) continue;
    const ids = flagged.map((m) => m.id);
    const del = await prisma.messageReceipt.deleteMany({ where: { messageId: { in: ids } } });
    await prisma.message.updateMany({ where: { id: { in: ids } }, data: { isRead: false, readAt: null } });
    msgs += ids.length;
    receipts += del.count;
  }
  return { msgs, receipts };
}

// Boot-safe invariant: reset any Seen flag whose coverage is provably
// incomplete. Idempotent — a clean DB reports 0.
export async function repairFalseSeen() {
  const flagged = await prisma.message.findMany({
    where: { isRead: true },
    select: { id: true, channelId: true },
  });
  if (flagged.length === 0) return 0;
  const byChannel = new Map();
  for (const m of flagged) {
    if (!byChannel.has(m.channelId)) byChannel.set(m.channelId, []);
    byChannel.get(m.channelId).push(m.id);
  }
  let fixed = 0;
  for (const [channelId, ids] of byChannel) {
    const memberCount = await prisma.channelMember.count({ where: { channelId } });
    const need = Math.max(0, memberCount - 1);
    const rows = await prisma.message.findMany({
      where: { id: { in: ids } },
      include: { _count: { select: { receipts: true } } },
    });
    const bad = rows.filter((m) => m._count.receipts < need).map((m) => m.id);
    if (bad.length > 0) {
      await prisma.message.updateMany({
        where: { id: { in: bad } },
        data: { isRead: false, readAt: null },
      });
      fixed += bad.length;
    }
  }
  return fixed;
}

// One-time (idempotent) migration of the old single-flag reads — DMs ONLY,
// where reconstruction is exact (isRead=true ⟺ the one peer read it).
// Groups are deliberately skipped: fabricating receipts there is what
// produced false "Seen" states; repairFalseSeen() recomputes those flags
// truthfully instead, and all new reads are per-user from here on.
export async function backfillReceipts() {
  const dms = await prisma.channel.findMany({
    where: { isGroup: false },
    include: { members: { select: { userId: true } } },
  });
  const dmIds = new Set(dms.filter((c) => c.members.length === 2).map((c) => c.id));
  if (dmIds.size === 0) return 0;
  const read = await prisma.message.findMany({
    where: { isRead: true, channelId: { in: [...dmIds] } },
    select: { id: true, senderId: true, channelId: true },
  });
  if (read.length === 0) return 0;
  const byChannel = new Map();
  for (const m of read) {
    if (!byChannel.has(m.channelId)) byChannel.set(m.channelId, []);
    byChannel.get(m.channelId).push(m);
  }
  let made = 0;
  for (const [channelId, msgs] of byChannel) {
    const members = await prisma.channelMember.findMany({ where: { channelId }, select: { userId: true } });
    const ids = msgs.map((m) => m.id);
    const have = await prisma.messageReceipt.findMany({
      where: { messageId: { in: ids } },
      select: { messageId: true, userId: true },
    });
    const haveSet = new Set(have.map((h) => `${h.messageId}:${h.userId}`));
    const rows = [];
    for (const m of msgs) {
      for (const mem of members) {
        if (mem.userId !== m.senderId && !haveSet.has(`${m.id}:${mem.userId}`)) {
          rows.push({ messageId: m.id, userId: mem.userId });
        }
      }
    }
    if (rows.length > 0) {
      await prisma.messageReceipt.createMany({ data: rows });
      made += rows.length;
    }
  }
  return made;
}
