import { prisma } from "../prisma.js";
import { verifyToken } from "../middleware/auth.js";
import { toAttachmentRow, removeUploadFile } from "../uploads.js";
import { markChannelRead } from "../receipts.js";
import { addSocket, removeSocket, deliverToChannel, getOnlineUserIds } from "../fanout.js";

export { getOnlineUserIds };

const messageInclude = {
  sender: { select: { id: true, username: true, avatarUrl: true } },
  reactions: { include: { user: { select: { id: true, username: true } } } },
  attachment: true,
  replyTo: {
    select: {
      id: true,
      content: true,
      senderId: true,
      createdAt: true,
      isDeleted: true,
      sender: { select: { id: true, username: true } },
    },
  },
};

// ---- @mentions ------------------------------------------------------------
// Tokens are resolved against the room's members at send time (case-
// insensitive, sender excluded, unknown names ignored). The rows feed the
// sidebar's "mentions you" count; a personal-room "mention" event lets the
// client alert through a muted conversation.
const MENTION_RE = /@([A-Za-z0-9_.-]{1,32})/g;

function mentionedUsernames(text) {
  const names = new Set();
  for (const m of String(text ?? "").matchAll(MENTION_RE)) names.add(m[1].toLowerCase());
  return names;
}

// Sync a message's Mention rows to its current text. Returns the users
// NEWLY mentioned (not mentioned before this call) so the caller pings
// exactly them — an edit that keeps the same mentions stays silent.
async function syncMentions(messageId, channelId, senderId, text) {
  const wanted = mentionedUsernames(text);
  const before = await prisma.mention.findMany({ where: { messageId }, select: { userId: true } });
  const beforeSet = new Set(before.map((r) => r.userId));
  let targets = [];
  if (wanted.size > 0) {
    const members = await prisma.channelMember.findMany({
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
    await prisma.mention.createMany({ data: fresh.map((t) => ({ messageId, userId: t.userId })) });
  }
  // notIn [] matches every row — an edit that drops its mentions clears them
  await prisma.mention.deleteMany({ where: { messageId, userId: { notIn: keep } } });
  return fresh.map((t) => t.user);
}

// per-user send flood guard: bursts are fine, sustained flooding isn't.
// (the REST rate limiter can't see socket traffic, so this is its twin)
const SEND_WINDOW_MS = 5_000;
const SEND_MAX = 20;
const sendBuckets = new Map(); // userId -> [timestamps]
function tooManySends(userId) {
  const now = Date.now();
  if (sendBuckets.size > 5000) {
    // sweep entries for users gone quiet (any user not in the map is re-added on use)
    for (const [k, v] of sendBuckets) {
      if (!v.length || now - v[v.length - 1] > SEND_WINDOW_MS * 10) sendBuckets.delete(k);
    }
  }
  const arr = (sendBuckets.get(userId) ?? []).filter((t) => now - t < SEND_WINDOW_MS);
  arr.push(now);
  const over = arr.length > SEND_MAX;
  // keep only the newest stamps when over — bounded memory, still flagged
  sendBuckets.set(userId, over ? arr.slice(-SEND_MAX) : arr);
  return over;
}

export function registerSocketHandlers(io) {
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error("Missing token"));
      const payload = verifyToken(token);
      const user = await prisma.user.findUnique({ where: { id: payload.id } });
      if (!user) return next(new Error("Unknown user"));
      socket.userId = user.id;
      socket.username = user.username;
      next();
    } catch {
      next(new Error("Unauthorized"));
    }
  });

  io.on("connection", async (socket) => {
    const { userId, username } = socket;
    addSocket(userId, socket.id);

    // Register every listener SYNCHRONOUSLY, before any await: the client
    // is already connected here and may emit within milliseconds — events
    // arriving before their listener exists would be silently dropped.
    socket.on("join_room", (channelId) => {
      if (typeof channelId === "string") socket.join(channelId);
    });

    socket.on("leave_room", (channelId) => {
      if (typeof channelId === "string") socket.leave(channelId);
    });

    socket.on("send_message", async ({ channelId, content, clientId, attachment, replyToId }, ack) => {
      // every early-return acks an { error } so the client fails fast
      // (instant red "not delivered") instead of waiting out the 8s timeout
      const fail = (error) => {
        if (typeof ack === "function") ack({ error });
      };
      try {
        if (tooManySends(userId)) return fail("You're sending too fast — slow down.");
        const text = (content ?? "").trim();
        const attRow = toAttachmentRow(attachment);
        if (!channelId || (!text && !attRow)) return fail("Empty message.");
        if (text.length > 2000) return fail("Message too long (max 2000).");
        // opaque sender-side id for optimistic-UI reconciliation (never persisted)
        const echoId = typeof clientId === "string" ? clientId.slice(0, 64) : undefined;
        const member = await prisma.channelMember.findUnique({
          where: { userId_channelId: { userId, channelId } },
        });
        if (!member) return fail("You're not a member of this conversation.");
        // quote-reply target must live in the same channel (or be dropped)
        const reply = replyToId
          ? await prisma.message.findFirst({ where: { id: String(replyToId), channelId }, select: { id: true } })
          : null;
        const message = await prisma.message.create({
          data: {
            channelId,
            senderId: userId,
            content: text,
            ...(attRow ? { attachment: { create: attRow } } : {}),
            ...(reply ? { replyToId: reply.id } : {}),
          },
          include: messageInclude,
        });
        const freshMentions = text ? await syncMentions(message.id, channelId, userId, text) : [];
        const out = echoId ? { ...message, clientId: echoId } : message;
        // exact-once: room broadcast for sockets in the room, direct copy
        // for member sockets that aren't (see fanout.js)
        await deliverToChannel(io, channelId, "receive_message", out);
        // personal-room ping for @mentions — delivered even to members who
        // muted the conversation, so the client can alert anyway
        for (const u of freshMentions) io.to(`user:${u.id}`).emit("mention", { message: out, channelId });
        if (typeof ack === "function") ack(out);
      } catch (e) {
        console.error("send_message failed", e);
        fail("Send failed — try again.");
      }
    });

    function fanOutChannel(channelId, event, payload) {
      return deliverToChannel(io, channelId, event, payload);
    }

    socket.on("edit_message", async ({ messageId, content }, ack) => {
      try {
        const text = (content ?? "").trim();
        if (!messageId || text.length > 2000) return;
        const existing = await prisma.message.findUnique({
          where: { id: messageId },
          include: { attachment: true },
        });
        if (!existing || existing.senderId !== userId || existing.isDeleted) return;
        if (!text && !existing.attachment) return;
        const member = await prisma.channelMember.findUnique({
          where: { userId_channelId: { userId, channelId: existing.channelId } },
        });
        if (!member) return;
        const updated = await prisma.message.update({
          where: { id: messageId },
          data: { content: text, isEdited: true, updatedAt: new Date() },
          include: messageInclude,
        });
        // re-resolve mentions: added names get pinged, dropped names lose
        // their rows (and thus their sidebar counts)
        const freshMentions = await syncMentions(messageId, existing.channelId, userId, text);
        await fanOutChannel(updated.channelId, "message_updated", updated);
        for (const u of freshMentions) io.to(`user:${u.id}`).emit("mention", { message: updated, channelId: updated.channelId });
        if (typeof ack === "function") ack(updated);
      } catch (e) {
        console.error("edit_message failed", e);
      }
    });

    socket.on("delete_message", async ({ messageId }, ack) => {
      try {
        if (!messageId) return;
        const existing = await prisma.message.findUnique({ where: { id: messageId }, include: { attachment: true } });
        if (!existing || existing.senderId !== userId) return;
        const member = await prisma.channelMember.findUnique({
          where: { userId_channelId: { userId, channelId: existing.channelId } },
        });
        if (!member) return;
        const updated = await prisma.message.update({
          where: { id: messageId },
          data: { isDeleted: true, content: "", updatedAt: new Date(), pinnedAt: null, pinnedById: null },
          include: messageInclude,
        });
        // the bytes shouldn't outlive the message
        if (existing.attachment) removeUploadFile(existing.attachment.url);
        const payload = { id: updated.id, channelId: updated.channelId, message: updated };
        await fanOutChannel(updated.channelId, "message_deleted", payload);
        // retell the room's pin count when the deleted message was pinned —
        // the pins panel and sidebar glyph must both drop it
        if (existing.pinnedAt) {
          const pins = await prisma.message.count({ where: { channelId: updated.channelId, pinnedAt: { not: null } } });
          await fanOutChannel(updated.channelId, "message:pin", {
            channelId: updated.channelId,
            messageId,
            pinned: false,
            message: updated,
            pins,
          });
        }
        if (typeof ack === "function") ack(payload);
      } catch (e) {
        console.error("delete_message failed", e);
      }
    });

    socket.on("toggle_reaction", async ({ messageId, emoji }, ack) => {
      try {
        const clean = (emoji ?? "").trim().slice(0, 16);
        if (!messageId || !clean) return;
        const existing = await prisma.message.findUnique({ where: { id: messageId } });
        if (!existing) return;
        const member = await prisma.channelMember.findUnique({
          where: { userId_channelId: { userId, channelId: existing.channelId } },
        });
        if (!member) return;
        const prev = await prisma.reaction.findUnique({
          where: { messageId_userId_emoji: { messageId, userId, emoji: clean } },
        });
        let added;
        if (prev) {
          await prisma.reaction.delete({ where: { id: prev.id } });
          added = false;
        } else {
          await prisma.reaction.create({ data: { messageId, userId, emoji: clean } });
          added = true;
        }
        const reactions = await prisma.reaction.findMany({
          where: { messageId },
          include: { user: { select: { id: true, username: true } } },
        });
        const payload = { messageId, channelId: existing.channelId, reactions, added, emoji: clean, userId };
        await fanOutChannel(existing.channelId, "reaction_updated", payload);
        if (typeof ack === "function") ack(payload);
      } catch (e) {
        console.error("toggle_reaction failed", e);
      }
    });

    // Relay typing to every member exactly once. exceptSocketId keeps the
    // sender's own socket out of the room copy (as socket.to() did before);
    // sockets that left the room still get their sidebar "X is typing…".
    function fanOutTyping(channelId, typing) {
      const payload = { channelId, userId, username, typing };
      return deliverToChannel(io, channelId, "typing", payload, { exceptSocketId: socket.id });
    }

    socket.on("typing_start", ({ channelId }) => {
      if (!channelId) return;
      fanOutTyping(channelId, true);
    });

    socket.on("typing_stop", ({ channelId }) => {
      if (!channelId) return;
      fanOutTyping(channelId, false);
    });

    socket.on("mark_read", async ({ channelId }) => {
      try {
        if (!channelId) return;
        const readAt = new Date();
        // per-user receipts; newly fully-read ids go out so senders flip to
        // Seen only when everyone has read (usually [] here — the REST call
        // paired with this emit already broadcast the flips)
        const fullyRead = await markChannelRead(channelId, userId);
        const payload = { channelId, readerId: userId, readAt: readAt.toISOString(), messageIds: fullyRead };
        await deliverToChannel(io, channelId, "messages_read", payload);
      } catch (e) {
        console.error("mark_read failed", e);
      }
    });

    // Notify members to refresh sidebar / join room when a DM or group is created via REST
    socket.on("channel_created", async ({ channelId, memberIds }) => {
      try {
        if (!channelId || !Array.isArray(memberIds)) return;
        for (const mid of memberIds) {
          if (mid !== userId) io.to(`user:${mid}`).emit("channel:new", { channelId });
        }
        socket.join(channelId);
      } catch (e) {
        console.error("channel_created relay failed", e);
      }
    });

    socket.on("disconnect", async () => {
      const wentOffline = removeSocket(userId, socket.id);
      if (wentOffline) {
        const lastSeen = new Date();
        try {
          await prisma.user.update({ where: { id: userId }, data: { status: "OFFLINE", lastSeen } });
        } catch {}
        io.emit("presence:update", { userId, status: "OFFLINE", lastSeen: lastSeen.toISOString() });
      }
    });

    // ---- async setup, AFTER the listeners are in place ----
    try {
      await prisma.user.update({
        where: { id: userId },
        data: { status: "ONLINE" },
      });
      socket.join(`user:${userId}`);
      // auto-join all member rooms so background messages arrive for badges
      const memberships = await prisma.channelMember.findMany({ where: { userId } });
      memberships.forEach((m) => socket.join(m.channelId));
      // the socket may have disconnected mid-setup — never resurrect it
      if (socket.connected) {
        io.emit("presence:update", { userId, status: "ONLINE", lastSeen: new Date().toISOString() });
      }
    } catch (e) {
      console.error("connection setup failed", e);
    }
  });
}
