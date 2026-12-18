import type { Socket } from "socket.io-client";

type SendPayload = {
  channelId: string;
  clientId: string;
  content: string;
  replyToId?: string;
  attachment?: { url: string; name: string; mimeType: string; size: number };
  poll?: { question: string; options: string[] };
};

type Message = {
  id: string;
  channelId: string;
  senderId: string;
  clientId?: string | null;
  sequence?: number;
  createdAt: string;
  pending?: boolean;
  failed?: boolean;
};

type SendReply = (Message & { sequence: number }) | { error: string; retryable?: boolean; code?: string };
type ChatSocket = Socket<{}, { send_message: (payload: SendPayload, ack: (reply: SendReply) => void) => void }>;

export function sendMessage(socket: ChatSocket | null, payload: SendPayload) {
  if (!socket?.connected) return Promise.resolve(undefined);
  return new Promise<SendReply>((resolve, reject) => {
    socket.timeout(8000).emit("send_message", payload, (error, reply) => {
      if (error) reject(error);
      else resolve(reply);
    });
  });
}

export function reconcileMessages<T extends Message>(existing: T[], incoming: T[]) {
  const messages = new Map(existing.map((message) => [message.id, message]));
  const optimistic = new Map(
    existing.filter((message) => message.clientId && (message.pending || message.failed))
      .map((message) => [JSON.stringify([message.senderId, message.clientId]), message.id]),
  );

  for (const message of incoming) {
    if (message.clientId) {
      const placeholder = optimistic.get(JSON.stringify([message.senderId, message.clientId]));
      if (placeholder) messages.delete(placeholder);
    }
    messages.set(message.id, message);
  }

  return [...messages.values()].sort((left, right) => {
    const leftPending = Number(Boolean(left.pending || left.failed));
    const rightPending = Number(Boolean(right.pending || right.failed));
    return leftPending - rightPending || left.createdAt.localeCompare(right.createdAt) ||
      (left.id < right.id ? -1 : Number(left.id > right.id));
  });
}
