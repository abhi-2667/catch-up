import webpush from "web-push";
import { prisma } from "./prisma.js";
import { getOnlineUserIds } from "./fanout.js";

// Web push for offline members. VAPID keys live in server/.env
// (npx web-push generate-vapid-keys). Without them the whole subsystem
// stays silent instead of failing loudly — push is an enhancement.
const VAPID_PUBLIC = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY;
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || "mailto:admin@localhost";

let configured = false;
if (VAPID_PUBLIC && VAPID_PRIVATE) {
  try {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
    configured = true;
  } catch (e) {
    console.error("web-push setup failed — notifications disabled:", e.message);
  }
} else {
  console.warn("VAPID keys not set — web push notifications are disabled.");
}

export function pushConfigured() {
  return configured;
}

export function vapidPublicKey() {
  return VAPID_PUBLIC || null;
}

// One row per browser endpoint (re-subscribing overwrites the keys).
export async function saveSubscription(userId, subscription) {
  const { endpoint, keys } = subscription ?? {};
  if (!endpoint || !keys?.p256dh || !keys?.auth) throw new Error("Invalid subscription.");
  await prisma.pushSubscription.upsert({
    where: { endpoint },
    create: { userId, endpoint, p256dh: keys.p256dh, auth: keys.auth },
    update: { userId, p256dh: keys.p256dh, auth: keys.auth },
  });
}

export async function removeSubscription(userId, endpoint) {
  await prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
}

// Build a human title/body for a fresh message and fan it out. Called
// fire-and-forget from the socket send path.
export async function notifyNewMessage(message, channel) {
  if (!configured || !channel) return;
  const isGroup = !!channel.isGroup;
  // for DMs the channel has no name — use the recipient's view: sender
  const title = isGroup ? `#${channel.name ?? "group"} — ${message.sender?.username ?? "someone"}` : message.sender?.username ?? "New message";
  let body = message.content?.trim() || "";
  if (!body && message.attachment) body = `📎 ${message.attachment.name ?? "file"}`;
  if (!body && message.poll) body = `📊 ${message.poll.question ?? "New poll"}`;
  if (!body) body = "Sent a message";
  // tag = channel id so a burst in one room collapses into one notification
  await notifyChannelMembers({
    channelId: message.channelId,
    senderId: message.senderId,
    title,
    body,
    tag: `chan:${message.channelId}`,
  });
}

// Fan a new message out as browser notifications to members who should be
// pinged: NOT the sender, NOT currently connected (they see it live), and
// NOT muted on this conversation. Fire-and-forget — never blocks the send.
export async function notifyChannelMembers({ channelId, senderId, title, body, tag }) {
  if (!configured) return;
  try {
    const online = new Set(getOnlineUserIds());
    const members = await prisma.channelMember.findMany({
      // hiddenAt = a declined message request: that thread is gone from their
      // side, so a browser push would leak it back in
      where: { channelId, hiddenAt: null, userId: { not: senderId }, muted: false },
      select: { userId: true },
    });
    const targets = members.map((m) => m.userId).filter((id) => !online.has(id));
    if (targets.length === 0) return;
    const subs = await prisma.pushSubscription.findMany({
      where: { userId: { in: targets } },
    });
    if (subs.length === 0) return;
    const payload = JSON.stringify({ title, body: body.slice(0, 140), channelId, tag });
    await Promise.all(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            payload
          );
        } catch (e) {
          // 404/410 = the browser revoked this subscription for good
          if (e?.statusCode === 404 || e?.statusCode === 410) {
            await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
          }
        }
      })
    );
  } catch (e) {
    console.error("push fan-out failed:", e.message);
  }
}
