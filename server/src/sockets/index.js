import { prisma } from "../prisma.js";
import { verifyTokenWithSession, tokenFromCookieHeader } from "../middleware/auth.js";
import { storedAttachment, ownsUpload } from "../uploads.js";
import { markChannelRead } from "../receipts.js";
import { addSocket, removeSocket, deliverToChannel, getOnlineUserIds } from "../fanout.js";
import { canModerate, syncMentions, validatePoll, createPollForMessage } from "../messageOps.js";
import { notifyNewMessage } from "../push.js";
import { messageInclude, deletedMessageData, notifyMessageDeleted } from "../messageDeletion.js";
import { directConversationBlocked, emitPresenceUpdate } from "../social.js";
import {
  parseSocket,
  socketSendMessage,
  socketEditMessage,
  socketMessageId,
  socketReaction,
  socketChannel,
  socketChannelCreated,
} from "../validation.js";
import { guard } from "./guard.js";

export { getOnlineUserIds };

// Shared gate for every live path (join, react, read receipts, typing): am
// I an ACTIVE member? A declined message request (hiddenAt) reads as "no" —
// that thread is gone from my side entirely.
async function activeMembership(userId, channelId) {
  try {
    const m = await prisma.channelMember.findUnique({
      where: { userId_channelId: { userId, channelId } },
      select: { hiddenAt: true },
    });
    return !!m && !m.hiddenAt;
  } catch {
    return false;
  }
}

// ---- @mentions: see src/messageOps.js (shared with the REST routes) -------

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

// Per-user, per-event flood guard for the cheap high-frequency events
// (typing, reactions, read receipts, joins, room-created relays). The send
// guard above is separate because a dropped message must get an ack error.
const eventBuckets = new Map(); // `${userId}:${event}` -> [timestamps]
function tooManyEvents(userId, event, max, windowMs) {
  const now = Date.now();
  if (eventBuckets.size > 5000) {
    for (const [k, v] of eventBuckets) {
      if (!v.length || now - v[v.length - 1] > windowMs * 10) eventBuckets.delete(k);
    }
  }
  const key = `${userId}:${event}`;
  const arr = (eventBuckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= max) {
    eventBuckets.set(key, arr);
    return true;
  }
  arr.push(now);
  eventBuckets.set(key, arr);
  return false;
}

// Immediate revocation: called by the auth routes when a session row is
// signed out. Without this a revoked device keeps its already-open socket
// (the JWT is only checked at handshake).
export function disconnectSession(io, sid) {
  if (!io || !sid) return;
  for (const s of io.sockets?.sockets?.values?.() ?? []) {
    if (s.data?.sid === sid) s.disconnect(true);
  }
}

export function disconnectUser(io, userId, { exceptSid } = {}) {
  if (!io || !userId) return;
  for (const s of io.sockets?.sockets?.values?.() ?? []) {
    if (s.userId === userId && s.data?.sid !== exceptSid) s.disconnect(true);
  }
}

export function registerSocketHandlers(io) {
  io.use(async (socket, next) => {
    try {
      // Prefer the httpOnly session cookie (browser); Bearer auth remains for
      // API clients and the test suite.
      const token = socket.handshake.auth?.token || tokenFromCookieHeader(socket.handshake.headers?.cookie);
      if (!token) return next(new Error("Missing token"));
      // session-aware: a device signed out remotely fails to connect (and
      // is disconnected on reconnect) instead of holding a stale token
      const payload = await verifyTokenWithSession(token);
      const user = await prisma.user.findUnique({ where: { id: payload.id } });
      if (!user) return next(new Error("Unknown user"));
      socket.userId = user.id;
      socket.username = user.username;
      socket.data.sid = payload.sid ?? null;
      socket.data.exp = payload.exp ?? null;
      next();
    } catch {
      next(new Error("Unauthorized"));
    }
  });

  // One sweep for every connected socket: catches revocation from another
  // device and sockets that outlived the JWT's 7-day expiry.
  const sessionSweep = setInterval(async () => {
    const sockets = [...(io.sockets?.sockets?.values?.() ?? [])];
    if (sockets.length === 0) return;
    const sids = [...new Set(sockets.map((s) => s.data?.sid).filter(Boolean))];
    let valid = new Set();
    if (sids.length > 0) {
      try {
        const rows = await prisma.session.findMany({
          where: { id: { in: sids } },
          select: { id: true, revokedAt: true },
        });
        valid = new Set(rows.filter((r) => !r.revokedAt).map((r) => r.id));
      } catch {
        return; // transient DB error: try again next sweep
      }
    }
    for (const s of sockets) {
      if (s.data?.exp && Date.now() >= s.data.exp * 1000) {
        s.disconnect(true);
        continue;
      }
      if (s.data?.sid && !valid.has(s.data.sid)) s.disconnect(true);
    }
  }, 30_000);
  sessionSweep.unref?.();

  io.on("connection", async (socket) => {
    const { userId, username } = socket;
    addSocket(userId, socket.id);

    // Register every listener SYNCHRONOUSLY, before any await: the client
    // is already connected here and may emit within milliseconds — events
    // arriving before their listener exists would be silently dropped.
    // Membership is required: rooms carry live messages/typing/receipts, so
    // a guessed or stale channel id must not be enough to eavesdrop.
    // (Registered synchronously — the await lives inside the handler.)
    socket.on("join_room", guard("join_room", async (channelId) => {
      if (typeof channelId !== "string" || !channelId) return;
      if (tooManyEvents(userId, "join", 100, 10_000)) return;
      try {
        if (await activeMembership(userId, channelId)) socket.join(channelId);
      } catch (e) {
        console.error("join_room failed", e);
      }
    }));

    socket.on("leave_room", (channelId) => {
      if (typeof channelId === "string") socket.leave(channelId);
    });

    socket.on("send_message", guard("send_message", async (raw, ack) => {
      // every early-return acks an { error } so the client fails fast
      // (instant red "not delivered") instead of waiting out the 8s timeout
      const fail = (error, meta) => {
        if (typeof ack === "function") ack({ error, ...meta });
      };
      let committed = false;
      try {
        if (tooManySends(userId)) return fail("You're sending too fast — slow down.", { retryable: true });
        // one schema for REST and sockets: trims/limits content, validates the
        // channel id, drops unknown keys, and normalizes clientId/attachment
        const parsed = parseSocket(socketSendMessage, raw);
        if (parsed.error) return fail(parsed.error);
        const { channelId, content: text, clientId, attachment, replyToId, poll } = parsed.data;
        const abort = (msg, code) => {
          const e = new Error(msg);
          e.userMessage = msg;
          e.sendCode = code;
          throw e;
        };
        // One transaction for the membership acceptance, message, poll and
        // mention rows: a failure halfway through must not leave a message
        // with no poll or a poll with no message.
        const { message, freshMentions, replayed } = await prisma.$transaction(async (tx) => {
          // Serialize sends in this channel so sequences follow commit order.
          // The retry sees the original commit before checking its key.
          await tx.$queryRaw`SELECT "id" FROM "Channel" WHERE "id" = ${channelId} FOR NO KEY UPDATE`;
          const member = await tx.channelMember.findUnique({
            where: { userId_channelId: { userId, channelId } },
          });
          if (!member) abort("You're not a member of this conversation.");
          if (member.hiddenAt) {
            abort("You declined this message request — open the conversation again to reply.");
          }
          const prior = await tx.message.findUnique({
            where: { senderId_clientId: { senderId: userId, clientId } },
            include: messageInclude,
          });
          if (prior) {
            if (prior.channelId !== channelId) abort("This send ID belongs to another conversation.");
            return { message: prior, replayed: true };
          }
          if (await directConversationBlocked(tx, userId, channelId)) {
            abort("Direct messages are unavailable in this conversation.", "DM_BLOCKED");
          }

          const attRow = await storedAttachment(attachment, tx);
          if (attachment && (!attRow || !(await ownsUpload(userId, attRow.url.split("/").pop(), tx)))) {
            abort("Upload the file again before sending it.", "UPLOAD_UNAVAILABLE");
          }
          const pollData = poll == null ? null : validatePoll(poll);
          if (pollData?.error) abort(pollData.error);
          if (!text && !attRow && !pollData) abort("Empty message.");

          // Replying to a request IS accepting it: the sender's reply takes
          // the thread into their inbox. (The client shows an Accept bar, so
          // this only fires for an accepted reply arriving over the raw API.)
          if (!member.acceptedAt) {
            await tx.channelMember.update({ where: { id: member.id }, data: { acceptedAt: new Date() } });
          }
          // quote-reply target must live in the same channel (or be dropped)
          const reply = replyToId
            ? await tx.message.findFirst({ where: { id: String(replyToId), channelId }, select: { id: true } })
            : null;
          const { lastMessageSequence: sequence } = await tx.channel.update({
            where: { id: channelId },
            data: { lastMessageSequence: { increment: 1 } },
            select: { lastMessageSequence: true },
          });
          let created = await tx.message.create({
            data: {
              channelId,
              senderId: userId,
              content: text,
              clientId,
              sequence,
              ...(attRow ? { attachment: { create: attRow } } : {}),
              ...(reply ? { replyToId: reply.id } : {}),
            },
            include: messageInclude,
          });
          if (pollData) {
            await createPollForMessage(
              {
                channelId,
                messageId: created.id,
                creatorId: userId,
                ...pollData,
              },
              tx
            );
            // re-read so the returned/broadcast object carries the poll
            created = await tx.message.findUnique({ where: { id: created.id }, include: messageInclude });
          }
          const fresh = text ? await syncMentions(created.id, channelId, userId, text, tx) : [];
          return { message: created, freshMentions: fresh };
        });
        committed = true;
        if (typeof ack === "function") ack(message);
        if (replayed) return;

        // Live delivery is best effort. The committed message is available
        // through history even if this process exits before broadcasting.
        await deliverToChannel(io, channelId, "receive_message", message);
        // browser push for members who are offline + unmuted (no-op without
        // VAPID keys, and never in the send's critical path)
        prisma.channel
          .findUnique({ where: { id: channelId }, select: { name: true, isGroup: true } })
          .then((ch) => notifyNewMessage(message, ch))
          .catch(() => {});
        // personal-room ping for @mentions — delivered even to members who
        // muted the conversation, so the client can alert anyway
        for (const u of freshMentions) io.to(`user:${u.id}`).emit("mention", { message, channelId });
      } catch (e) {
        if (e?.userMessage) return fail(e.userMessage, e.sendCode ? { code: e.sendCode } : undefined);
        console.error("send_message failed", e);
        if (!committed) fail("Send failed — try again.", { retryable: true });
      }
    }));

    function fanOutChannel(channelId, event, payload) {
      return deliverToChannel(io, channelId, event, payload);
    }

    socket.on("edit_message", guard("edit_message", async (raw, ack) => {
      // every rejection acks so the client shows an instant error instead of
      // hanging out the 8s timeout wondering what happened
      const fail = (error) => {
        if (typeof ack === "function") ack({ error });
      };
      if (tooManyEvents(userId, "edit", 20, 60_000)) return fail("Too many edits — slow down.");
      try {
        const parsed = parseSocket(socketEditMessage, raw);
        if (parsed.error) return fail(parsed.error);
        const { messageId, content: text } = parsed.data;
        const existing = await prisma.message.findUnique({
          where: { id: messageId },
          include: { attachment: true },
        });
        if (!existing) return fail("Message not found.");
        if (existing.senderId !== userId) return fail("You can only edit your own messages.");
        if (existing.isDeleted) return fail("Cannot edit a deleted message.");
        if (!text && !existing.attachment) return fail("Content required.");
        const member = await prisma.channelMember.findUnique({
          where: { userId_channelId: { userId, channelId: existing.channelId } },
        });
        if (!member) return fail("You're not a member of this conversation.");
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
        fail("Edit failed — try again.");
      }
    }));

    socket.on("delete_message", guard("delete_message", async (raw, ack) => {
      const fail = (error) => {
        if (typeof ack === "function") ack({ error });
      };
      if (tooManyEvents(userId, "delete", 20, 60_000)) return fail("Too many deletes — slow down.");
      try {
        const parsed = parseSocket(socketMessageId, raw);
        if (parsed.error) return fail(parsed.error);
        const { messageId } = parsed.data;
        const existing = await prisma.message.findUnique({ where: { id: messageId }, include: { attachment: true } });
        if (!existing) return fail("Message not found.");
        // moderators may delete too — same rule as the REST route (see
        // messageOps.canModerate); previously the socket path only let the
        // sender through, so an admin's live delete silently did nothing
        const isSender = existing.senderId === userId;
        if (!isSender && !(await canModerate(userId, existing))) {
          return fail("You can only delete your own messages.");
        }
        if (isSender) {
          const member = await prisma.channelMember.findUnique({
            where: { userId_channelId: { userId, channelId: existing.channelId } },
          });
          if (!member) return fail("You're not a member of this conversation.");
        }
        const updated = await prisma.message.update({
          where: { id: messageId },
          data: deletedMessageData(),
          include: messageInclude,
        });
        const payload = await notifyMessageDeleted(io, existing, updated, userId);
        if (typeof ack === "function") ack(payload);
      } catch (e) {
        console.error("delete_message failed", e);
        fail("Delete failed — try again.");
      }
    }));

    socket.on("toggle_reaction", guard("toggle_reaction", async (raw, ack) => {
      if (tooManyEvents(userId, "reaction", 60, 10_000)) {
        if (typeof ack === "function") ack({ error: "Too many reactions — slow down." });
        return;
      }
      try {
        const parsed = parseSocket(socketReaction, raw);
        if (parsed.error) return;
        const { messageId, emoji: clean } = parsed.data;
        const existing = await prisma.message.findUnique({ where: { id: messageId } });
        if (!existing) return;
        const member = await prisma.channelMember.findUnique({
          where: { userId_channelId: { userId, channelId: existing.channelId } },
        });
        if (!member || member.hiddenAt) return;
        if (await directConversationBlocked(prisma, userId, existing.channelId)) {
          if (typeof ack === "function") ack({ error: "Direct messages are unavailable in this conversation." });
          return;
        }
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
    }));

    // Relay typing to every member exactly once. exceptSocketId keeps the
    // sender's own socket out of the room copy (as socket.to() did before);
    // sockets that left the room still get their sidebar "X is typing…".
    function fanOutTyping(channelId, typing) {
      const payload = { channelId, userId, username, typing };
      return deliverToChannel(io, channelId, "typing", payload, { exceptSocketId: socket.id });
    }

    socket.on("typing_start", guard("typing_start", async (raw) => {
      if (tooManyEvents(userId, "typing", 30, 5_000)) return;
      const parsed = parseSocket(socketChannel, raw);
      if (parsed.error) return;
      const { channelId } = parsed.data;
      if (!(await activeMembership(userId, channelId))) return;
      if (await directConversationBlocked(prisma, userId, channelId).catch(() => true)) return;
      fanOutTyping(channelId, true);
    }));

    socket.on("typing_stop", guard("typing_stop", async (raw) => {
      if (tooManyEvents(userId, "typing", 30, 5_000)) return;
      const parsed = parseSocket(socketChannel, raw);
      if (parsed.error) return;
      const { channelId } = parsed.data;
      if (!(await activeMembership(userId, channelId))) return;
      if (await directConversationBlocked(prisma, userId, channelId).catch(() => true)) return;
      fanOutTyping(channelId, false);
    }));

    socket.on("mark_read", guard("mark_read", async (raw) => {
      if (tooManyEvents(userId, "read", 100, 10_000)) return;
      try {
        const parsed = parseSocket(socketChannel, raw);
        if (parsed.error) return;
        const { channelId } = parsed.data;
        // Membership gate: a declined request must not mint receipts (peeking
        // at a PENDING request may — that's the Instagram "they read it"
        // beat) and an outsider must never flip anyone's Seen state.
        if (!(await activeMembership(userId, channelId))) return;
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
    }));

    // Notify members to refresh sidebar / join room when a DM or group is created via REST.
    // SECURITY: the payload must never decide who is notified or which room
    // we join. Membership is the only source of truth — otherwise any client
    // could subscribe to an arbitrary channel's room and read its live
    // messages, or spam `channel:new` at any user id it liked.
    socket.on("channel_created", guard("channel_created", async (raw) => {
      if (tooManyEvents(userId, "channel_created", 5, 60_000)) return;
      try {
        const parsed = parseSocket(socketChannelCreated, raw);
        if (parsed.error) return;
        const { channelId } = parsed.data;
        const members = await prisma.channelMember.findMany({
          where: { channelId, hiddenAt: null },
          select: { userId: true },
        });
        if (!members.some((m) => m.userId === userId)) return;
        socket.join(channelId);
        for (const m of members) {
          if (m.userId !== userId) io.to(`user:${m.userId}`).emit("channel:new", { channelId });
        }
      } catch (e) {
        console.error("channel_created relay failed", e);
      }
    }));

    socket.on("disconnect", guard("disconnect", async () => {
      const wentOffline = removeSocket(userId, socket.id);
      if (wentOffline) {
        const lastSeen = new Date();
        try {
          await prisma.user.update({
            where: { id: userId },
            data: { status: "OFFLINE", lastSeen },
            select: { id: true },
          });
          await emitPresenceUpdate(io, userId);
        } catch {}
      }
    }));

    // ---- async setup, AFTER the listeners are in place ----
    try {
      await prisma.user.update({
        where: { id: userId },
        data: { status: "ONLINE" },
        select: { id: true },
      });
      socket.join(`user:${userId}`);
      // auto-join all ACTIVE member rooms so background messages arrive for
      // badges — declined requests never re-join (their traffic stopped)
      const memberships = await prisma.channelMember.findMany({ where: { userId, hiddenAt: null } });
      memberships.forEach((m) => socket.join(m.channelId));
      // the socket may have disconnected mid-setup — never resurrect it
      if (socket.connected) {
        await emitPresenceUpdate(io, userId);
      }
    } catch (e) {
      console.error("connection setup failed", e);
    }
  });
}
