import { useCallback, useEffect, useRef } from "react";
import { api } from "../api.js";
import { listOutbox, saveOutbox, removeOutbox } from "./outbox.js";
import { sendMessage } from "./messageDelivery";

function placeholder(entry) {
  const { ownerId, clientId, channelId, content, replyTo, createdAt, file, attachment, poll, failure } = entry;
  const pendingPoll = poll
    ? {
        question: poll.question,
        closedAt: null,
        options: (poll.options ?? []).map((text, index) => ({
          id: `temp-option:${clientId}:${index}`,
          text,
          order: index,
        })),
        votes: [],
      }
    : undefined;
  return {
    id: "temp:" + clientId, clientId, channelId, content, replyTo, createdAt, updatedAt: createdAt,
    senderId: ownerId, sender: { id: ownerId }, reactions: [],
    pending: !failure, failed: !!failure, attachment, poll: pendingPoll,
    queuedFileName: !attachment ? file?.name : null, outboxError: failure,
  };
}

export function useOutbox(ownerId, socket, connected, onQueued, onAcked, onDiscard) {
  const schedule = useRef(() => {});

  useEffect(() => {
    if (!ownerId) return;
    let alive = true;
    let running = false;
    const uploads = new AbortController();

    async function drain() {
      const entries = await listOutbox(ownerId);
      if (!alive) return;
      entries.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.clientId.localeCompare(b.clientId));
      // Restore drafts for every conversation before the first network attempt.
      entries.forEach((entry) => onQueued(placeholder(entry)));
      for (const entry of entries) {
        if (!alive) break;
        if (!socket?.connected || entry.failure) continue;
        let { attachment, file } = entry;
        if (file && !attachment) {
          try {
            ({ attachment } = await api.upload(file, uploads.signal, ownerId));
            if (!alive) break;
            await saveOutbox({ ...entry, attachment });
          } catch (error) {
            if (!alive || !error.status || error.status >= 500 || error.status === 429) break;
            const failed = { ...entry, failure: error.message };
            await saveOutbox(failed);
            onQueued(placeholder(failed));
            continue;
          }
        }
        const result = await sendMessage(socket, {
          channelId: entry.channelId,
          clientId: entry.clientId,
          content: entry.content,
          replyToId: entry.replyTo?.id,
          attachment,
          ...(entry.poll ? { poll: entry.poll } : {}),
        }).catch(() => undefined);
        if (!alive || !result || result.retryable) break;
        if ("error" in result) {
          // The uploaded file may have expired server-side during an extended outage.
          if (file && result.code === "UPLOAD_UNAVAILABLE") {
            await saveOutbox({ ...entry, attachment: undefined });
            break;
          }
          const failed = { ...entry, attachment, failure: result.error };
          await saveOutbox(failed);
          onQueued(placeholder(failed));
          continue;
        }
        await removeOutbox(ownerId, entry.clientId);
        if (alive) onAcked(entry.clientId, result);
      }
    }

    function tick() {
      if (!alive || running) return;
      running = true;
      // Multiple tabs share the queue. The server's stable send ID remains the final deduplication guard.
      const work = navigator.locks
        ? navigator.locks.request("catch-up-outbox:" + ownerId, { ifAvailable: true }, (lock) => lock && alive ? drain() : undefined)
        : drain();
      work.catch((error) => console.error("Could not process the outbox:", error.name))
        .finally(() => { running = false; });
    }

    schedule.current = tick;
    tick();
    const timer = window.setInterval(tick, 4000);
    return () => {
      alive = false;
      uploads.abort();
      window.clearInterval(timer);
      schedule.current = () => {};
    };
  }, [ownerId, socket, connected, onQueued, onAcked]);

  const queue = useCallback(async (message, file) => {
    const { clientId, channelId, content, replyTo, createdAt, poll } = message;
    const entry = {
      ownerId, clientId, channelId, content, replyTo, createdAt, file,
      ...(poll ? { poll } : {}),
    };
    await saveOutbox(entry);
    onQueued(placeholder(entry));
    schedule.current();
  }, [ownerId, onQueued]);

  const retry = useCallback(async (message) => {
    const entry = (await listOutbox(ownerId)).find((item) => item.clientId === message.clientId);
    if (!entry) return;
    await saveOutbox({ ...entry, failure: undefined });
    onQueued(placeholder({ ...entry, failure: undefined }));
    schedule.current();
  }, [ownerId, onQueued]);

  const discard = useCallback(async (clientId) => {
    await removeOutbox(ownerId, clientId);
    onDiscard(clientId);
  }, [ownerId, onDiscard]);

  return { queue, retry, discard };
}
