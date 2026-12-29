import { useEffect } from "react";
import { api } from "../api.js";
import { PRODUCT_NAME } from "../components/Brand.jsx";
import { reconcileMessages } from "./messageDelivery";
import { playReceive } from "./sound.js";

function dedupeMessages(list) {
  const seen = new Set();
  return list.filter((m) => {
    if (seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  });
}

// Live Socket.IO event wiring for the workspace shell. Kept in its own hook
// so App.jsx stays focused on layout/composition instead of event plumbing.
export function useSocketEvents({
  socket,
  userId,
  channelsRef,
  activeIdRef,
  seenIdsRef,
  deliveryCursors,
  scheduleMessageSync,
  typingTimersRef,
  fetchChannel,
  refreshChannels,
  selectChannel,
  applyReadingPoint,
  applyDecision,
  setChannels,
  setMessagesByChannel,
  setTypingByChannel,
  setPresence,
}) {
  useEffect(() => {
    if (!socket) return;

    const onMessage = (msg) => {
      const mine = msg.senderId === userId;
      const cursor = deliveryCursors.current.get(msg.channelId);
      if (cursor && msg.sequence > (cursor.sequence ?? 0)) {
        cursor.received.add(msg.sequence);
        if (cursor.sequence !== null) {
          while (cursor.received.delete(cursor.sequence + 1)) cursor.sequence += 1;
          if (cursor.received.size && msg.channelId === activeIdRef.current) scheduleMessageSync.current?.();
        }
      }
      // The list update is idempotent, but every side effect below (badge,
      // sound, notification, mark-read) must run only on FIRST delivery —
      // a duplicate packet would otherwise double all of them.
      const firstDelivery = !msg.id || !seenIdsRef.current.has(msg.id);
      if (msg.id) {
        seenIdsRef.current.add(msg.id);
        // bound the set: keep the most recent ids (insertion order ≈ recency)
        if (seenIdsRef.current.size > 5000) {
          seenIdsRef.current = new Set([...seenIdsRef.current].slice(-2500));
        }
      }
      setMessagesByChannel((prev) => ({
        ...prev,
        [msg.channelId]: reconcileMessages(prev[msg.channelId] ?? [], [msg]),
      }));
      if (!firstDelivery) return;
      const chan = channelsRef.current.find((c) => c.id === msg.channelId);
      const details = chan ? null : fetchChannel(msg.channelId).catch(() => null);
      setChannels((prev) =>
        prev.map((c) => {
          if (c.id !== msg.channelId) return c;
          const isActive = activeIdRef.current === c.id;
          return {
            ...c,
            lastMessage: (c.lastMessage?.sequence ?? 0) > (msg.sequence ?? 0) ? c.lastMessage : msg,
            latestSequence: Math.max(c.latestSequence ?? 0, msg.sequence ?? 0),
            unread: isActive || mine ? c.unread : (c.unread ?? 0) + 1,
          };
        })
      );
      // An older chat may not have loaded yet. Resolve its mute preference
      // before playing a sound or showing a desktop notification.
      function notify(channel) {
        if (!channel || channel.muted) return;
        playReceive();
        // background ping when the tab is hidden and notifications are on
        try {
          if (
            document.hidden &&
            localStorage.getItem("hearth.notify") === "1" &&
            "Notification" in window &&
            Notification.permission === "granted"
          ) {
            const body = msg.content
              || (msg.poll ? `📊 ${msg.poll.question}` : msg.attachment ? `Sent ${msg.attachment.name}` : "New message");
            new Notification(msg.sender?.username ?? PRODUCT_NAME, { body: body.slice(0, 120) });
          }
        } catch {}
      }
      if (!mine) {
        if (details) void details.then(notify);
        else notify(chan);
      }
      // sender stopped typing the moment their message lands (WhatsApp-like)
      setTypingByChannel((prev) => {
        const cur = prev[msg.channelId];
        if (!cur?.length) return prev;
        return { ...prev, [msg.channelId]: cur.filter((n) => n !== msg.sender?.username) };
      });
      // if it's the open room and not mine, mark read immediately
      // (the REST call broadcasts messages_read itself — no socket emit)
      if (activeIdRef.current === msg.channelId && msg.senderId !== userId) {
        api.markRead(msg.channelId).catch(() => {});
      }
    };

    // @mention ping (separate personal-room event): always bump the badge,
    // but only alert when the room is muted — unmuted chats already made
    // noise via receive_message. A mention cutting through mute is the
    // entire point of the feature.
    const onMention = ({ message, channelId: cid } = {}) => {
      if (!message || !cid || message.senderId === userId) return;
      setChannels((prev) => prev.map((c) => (c.id === cid ? { ...c, mentions: (c.mentions ?? 0) + 1 } : c)));
      const channel = channelsRef.current.find((c) => c.id === cid);
      function notifyMention(details) {
        if (!details?.muted) return;
        playReceive();
        try {
          if (
            document.hidden &&
            localStorage.getItem("hearth.notify") === "1" &&
            "Notification" in window &&
            Notification.permission === "granted"
          ) {
            new Notification(`${message.sender?.username ?? "Someone"} mentioned you`, {
              body: (message.content || "mentioned you").slice(0, 120),
            });
          }
        } catch {}
      }
      if (channel) notifyMention(channel);
      else fetchChannel(cid).then(notifyMention).catch(() => {});
    };

    // pin/unpin fan-out: bubble chips read message.pinnedAt, the sidebar
    // glyph reads c.pins (both patched here); the open pins panel refetches
    // itself — ChatView keeps its own listener for that
    const onPin = ({ channelId: cid, messageId: mid, pinned, message, pins: count }) => {
      if (!cid || !mid) return;
      if (typeof count === "number") {
        setChannels((prev) => prev.map((c) => (c.id === cid ? { ...c, pins: count } : c)));
      }
      setMessagesByChannel((prev) => {
        if (!prev[cid]) return prev;
        return {
          ...prev,
          [cid]: prev[cid].map((m) =>
            m.id === mid
              ? {
                  ...m,
                  pinnedAt: pinned ? message?.pinnedAt ?? new Date().toISOString() : null,
                  pinnedById: pinned ? message?.pinnedById ?? null : null,
                  pinner: pinned ? message?.pinner ?? m.pinner ?? null : null,
                }
              : m
          ),
        };
      });
    };

    const onTyping = ({ channelId, username, typing, userId: who }) => {
      if (who === userId) return;
      const key = `${channelId}:${username}`;
      clearTimeout(typingTimersRef.current[key]);
      setTypingByChannel((prev) => {
        const set = new Set(prev[channelId] ?? []);
        if (typing) set.add(username);
        else set.delete(username);
        return { ...prev, [channelId]: [...set] };
      });
      // safety net: never leave a stale "typing…" if typing_stop is lost
      if (typing) {
        typingTimersRef.current[key] = setTimeout(() => {
          setTypingByChannel((prev) => ({
            ...prev,
            [channelId]: (prev[channelId] ?? []).filter((n) => n !== username),
          }));
        }, 5000);
      } else {
        delete typingTimersRef.current[key];
      }
    };

    const onRead = ({ channelId, readAt, messageIds }) => {
      const stamped = readAt ?? new Date().toISOString();
      // messageIds = newly fully-read (seen by EVERYONE). Without it (legacy
      // payload) fall back to all mine — the server always sends ids now.
      const ids = Array.isArray(messageIds) ? new Set(messageIds) : null;
      setMessagesByChannel((prev) => ({
        ...prev,
        [channelId]: (prev[channelId] ?? []).map((m) =>
          m.senderId === userId && (!ids || ids.has(m.id))
            ? { ...m, isRead: true, readAt: m.readAt ?? stamped }
            : m
        ),
      }));
      // keep the sidebar preview's "Seen …" fresh too — same all-read rule
      setChannels((prev) =>
        prev.map((c) =>
          c.lastMessage?.senderId === userId &&
          c.id === channelId &&
          (!ids || ids.has(c.lastMessage.id))
            ? { ...c, lastMessage: { ...c.lastMessage, isRead: true, readAt: c.lastMessage.readAt ?? stamped } }
            : c
        )
      );
    };

    const onPresence = ({ userId: who, status, lastSeen }) => {
      if (who) setPresence((previous) => ({ ...previous, [who]: { status, lastSeen } }));
    };

    const onChannelNew = ({ channelId } = {}) => {
      if (channelId) fetchChannel(channelId).catch(() => {});
      else refreshChannels();
      // newly added members never joined the room — join it now so live
      // messages arrive without waiting for a reconnect
      if (channelId && socket) socket.emit("join_room", channelId);
    };

    const onChannelUpdated = ({ channel, channelId } = {}) => {
      const id = channel?.id ?? channelId;
      if (id) fetchChannel(id).catch(() => {});
      else refreshChannels();
    };

    const onChannelRemoved = ({ channelId } = {}) => {
      if (!channelId) return;
      socket.emit("leave_room", channelId);
      if (activeIdRef.current === channelId) selectChannel(null);
      setChannels((previous) => previous.filter((channel) => channel.id !== channelId));
      setMessagesByChannel((prev) => {
        if (!prev[channelId]) return prev;
        const next = { ...prev };
        delete next[channelId];
        return next;
      });
      setTypingByChannel((prev) => {
        if (!prev[channelId]) return prev;
        const next = { ...prev };
        delete next[channelId];
        return next;
      });
      refreshChannels();
    };

    // Reconnect resync: anything that happened while we were offline
    // (reads → "Seen", new DMs, presence flips) is pulled fresh, since
    // live broadcasts emitted in that window never reach us.
    let connectedBefore = socket.connected;
    const onConnect = () => {
      refreshChannels({ reset: connectedBefore });
      connectedBefore = true;
    };

    const applyUpdated = (msg) => {
      if (!msg?.id) return;
      setMessagesByChannel((prev) => ({
        ...prev,
        [msg.channelId]: dedupeMessages(
          (prev[msg.channelId] ?? []).map((m) => (m.id === msg.id ? { ...m, ...msg } : m))
        ),
      }));
      setChannels((prev) =>
        prev.map((c) =>
          c.lastMessage?.id === msg.id ? { ...c, lastMessage: { ...c.lastMessage, ...msg } } : c
        )
      );
    };

    const onUpdated = (msg) => applyUpdated(msg);

    const onDeleted = ({ id, channelId, message }) => {
      setChannels((previous) => previous.map((channel) =>
        channel.id === channelId && channel.readingPoint?.messageId === id
          ? { ...channel, readingPoint: null }
          : channel
      ));
      if (message) applyUpdated(message);
      else {
        setMessagesByChannel((prev) => ({
          ...prev,
          [channelId]: (prev[channelId] ?? []).map((m) =>
            m.id === id ? { ...m, isDeleted: true, content: "" } : m
          ),
        }));
      }
    };

    const onReaction = ({ messageId, channelId, reactions }) => {
      if (!messageId) return;
      setMessagesByChannel((prev) => ({
        ...prev,
        [channelId]: (prev[channelId] ?? []).map((m) =>
          m.id === messageId ? { ...m, reactions } : m
        ),
      }));
    };

    // live poll bars — votes and close/reopen broadcast the whole poll
    const onPoll = ({ messageId, channelId, poll }) => {
      if (!messageId || !poll) return;
      setMessagesByChannel((prev) => ({
        ...prev,
        [channelId]: (prev[channelId] ?? []).map((m) =>
          m.id === messageId ? { ...m, poll } : m
        ),
      }));
      // keep the sidebar preview in step (question text doesn't change,
      // but closed polls no longer show vote hints in some previews)
      setChannels((prev) =>
        prev.map((c) =>
          c.lastMessage?.id === messageId && c.lastMessage?.poll
            ? { ...c, lastMessage: { ...c.lastMessage, poll } }
            : c
        )
      );
    };

    socket.on("reading:updated", applyReadingPoint);
    socket.on("receive_message", onMessage);
    socket.on("mention", onMention);
    socket.on("message:pin", onPin);
    socket.on("message_updated", onUpdated);
    socket.on("message_deleted", onDeleted);
    socket.on("message:decision", applyDecision);
    socket.on("reaction_updated", onReaction);
    socket.on("poll_updated", onPoll);
    socket.on("typing", onTyping);
    socket.on("messages_read", onRead);
    socket.on("presence:update", onPresence);
    socket.on("channel:new", onChannelNew);
    socket.on("channel:updated", onChannelUpdated);
    socket.on("channel:removed", onChannelRemoved);
    socket.on("connect", onConnect);
    return () => {
      socket.off("reading:updated", applyReadingPoint);
      socket.off("receive_message", onMessage);
      socket.off("mention", onMention);
      socket.off("message:pin", onPin);
      socket.off("message_updated", onUpdated);
      socket.off("message_deleted", onDeleted);
      socket.off("message:decision", applyDecision);
      socket.off("reaction_updated", onReaction);
      socket.off("poll_updated", onPoll);
      socket.off("typing", onTyping);
      socket.off("messages_read", onRead);
      socket.off("presence:update", onPresence);
      socket.off("channel:new", onChannelNew);
      socket.off("channel:updated", onChannelUpdated);
      socket.off("channel:removed", onChannelRemoved);
      socket.off("connect", onConnect);
    };
  }, [
    socket, userId, channelsRef, activeIdRef, seenIdsRef, deliveryCursors,
    scheduleMessageSync, typingTimersRef, fetchChannel, refreshChannels,
    selectChannel, applyReadingPoint, applyDecision,
    setChannels, setMessagesByChannel, setTypingByChannel, setPresence,
  ]);
}
