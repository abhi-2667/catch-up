import { prisma } from "./prisma.js";

// ---- connected-socket registry: userId -> Set(socketId) ----
const socketsByUser = new Map();

export function addSocket(userId, socketId) {
  if (!socketsByUser.has(userId)) socketsByUser.set(userId, new Set());
  socketsByUser.get(userId).add(socketId);
}

// Returns true when the user has no sockets left (fully offline).
export function removeSocket(userId, socketId) {
  const set = socketsByUser.get(userId);
  if (!set) return false;
  set.delete(socketId);
  if (set.size === 0) {
    socketsByUser.delete(userId);
    return true;
  }
  return false;
}

export function getUserSocketIds(userId) {
  return [...(socketsByUser.get(userId) ?? [])];
}

export function getOnlineUserIds() {
  return [...socketsByUser.keys()];
}

// ---- exact-once delivery to a channel ----
//
// The old pattern emitted to the channel room AND to every member's personal
// room. Sockets auto-join all their channel rooms at connect, so anyone
// already in the room received TWO copies of every event — double unread
// badges, double sounds, double browser notifications (the message list
// deduped, but the side effects didn't).
//
// Each member socket is now delivered to exactly once: sockets currently in
// the channel room get the room broadcast; every other socket of every member
// (other tabs, chats the user navigated away from, members added after they
// connected) gets a direct copy instead.
export async function deliverToChannel(io, channelId, event, payload, { exceptSocketId } = {}) {
  if (!io) return;
  try {
    // Snapshot membership BEFORE the room emit: anyone in the room now is
    // about to receive the broadcast, everyone else gets a direct copy.
    const [inRoom, members] = await Promise.all([
      io.in(channelId).allSockets(),
      // declined requests (hiddenAt) are out of the conversation — no room
      // broadcast reaches them (they left) and no direct copy either
      prisma.channelMember.findMany({ where: { channelId, hiddenAt: null }, select: { userId: true } }),
    ]);
    if (exceptSocketId) io.to(channelId).except(exceptSocketId).emit(event, payload);
    else io.to(channelId).emit(event, payload);
    for (const m of members) {
      for (const sid of socketsByUser.get(m.userId) ?? []) {
        if (sid === exceptSocketId || inRoom.has(sid)) continue;
        io.to(sid).emit(event, payload);
      }
    }
  } catch (e) {
    console.error(`${event} fan-out failed`, e);
  }
}
