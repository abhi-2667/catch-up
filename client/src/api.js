const API = import.meta.env.VITE_API_URL || "";

let tokenGetter = () => localStorage.getItem("hearth.token") || "";

export function setTokenGetter(fn) {
  tokenGetter = fn;
}

async function req(path, { method = "GET", body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(tokenGetter() ? { Authorization: `Bearer ${tokenGetter()}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const api = {
  // /uploads requires auth; <img>/<a> tags can't send headers, so asset
  // URLs get the JWT appended as a ?t= query param (server verifies it)
  assetUrl: (url) => {
    if (!url || typeof url !== "string" || !url.startsWith("/uploads/")) return url;
    const t = tokenGetter();
    if (!t) return url;
    return `${url}${url.includes("?") ? "&" : "?"}t=${encodeURIComponent(t)}`;
  },
  signup: (p) => req("/api/auth/signup", { method: "POST", body: p }),
  login: (p) => req("/api/auth/login", { method: "POST", body: p }),
  me: () => req("/api/auth/me"),
  users: () => req("/api/auth/users"),
  channels: () => req("/api/channels"),
  createDM: (userId) => req("/api/channels/dm", { method: "POST", body: { userId } }),
  createGroup: (name, memberIds) => req("/api/channels/group", { method: "POST", body: { name, memberIds } }),
  renameChannel: (channelId, name) => req(`/api/channels/${channelId}`, { method: "PATCH", body: { name } }),
  setChannelSettings: (channelId, patch) => req(`/api/channels/${channelId}`, { method: "PATCH", body: patch }),
  deleteChannel: (channelId) => req(`/api/channels/${channelId}`, { method: "DELETE" }),
  addMembers: (channelId, memberIds) => req(`/api/channels/${channelId}/members`, { method: "POST", body: { memberIds } }),
  removeMember: (channelId, userId) => req(`/api/channels/${channelId}/members/${userId}`, { method: "DELETE" }),
  makeAdmin: (channelId, userId) => req(`/api/channels/${channelId}/admins`, { method: "POST", body: { userId } }),
  dismissAdmin: (channelId, userId) => req(`/api/channels/${channelId}/admins/${userId}`, { method: "DELETE" }),
  updateMe: (patch) => req(`/api/auth/me`, { method: "PATCH", body: patch }),
  messages: (channelId, { limit = 100, before, beforeId, around } = {}) => {
    const p = new URLSearchParams({ limit: String(limit) });
    if (before) p.set("before", before);
    if (beforeId) p.set("beforeId", beforeId);
    if (around) p.set("around", around);
    return req(`/api/messages/${channelId}?${p}`);
  },
  searchMessages: (q, { channelId, limit = 30 } = {}) => {
    const p = new URLSearchParams({ q, limit: String(limit) });
    if (channelId) p.set("channelId", channelId);
    return req(`/api/messages/search?${p}`);
  },
  markRead: (channelId) => req(`/api/messages/${channelId}/read`, { method: "POST" }),
  readAll: () => req("/api/messages/read-all", { method: "POST" }),
  reportMessage: (messageId, reason) => req(`/api/messages/${messageId}/report`, { method: "POST", body: { reason } }),
  channelReports: (channelId) => req(`/api/channels/${channelId}/reports`),
  dismissReport: (channelId, reportId) =>
    req(`/api/channels/${channelId}/reports/${reportId}/dismiss`, { method: "POST" }),
  blocks: () => req("/api/users/blocks"),
  blockUser: (userId) => req(`/api/users/${userId}/block`, { method: "PUT" }),
  unblockUser: (userId) => req(`/api/users/${userId}/block`, { method: "DELETE" }),
  editMessage: (messageId, content) => req(`/api/messages/${messageId}`, { method: "PUT", body: { content } }),
  deleteMessage: (messageId) => req(`/api/messages/${messageId}`, { method: "DELETE" }),
  toggleReaction: (messageId, emoji) => req(`/api/messages/${messageId}/reactions`, { method: "POST", body: { emoji } }),
  messageInfo: (messageId) => req(`/api/messages/info/${messageId}`),
  channelPins: (channelId) => req(`/api/messages/${channelId}/pins`),
  togglePin: (messageId, pinned) => req(`/api/messages/${messageId}/pin`, { method: "POST", body: { pinned } }),
  upload: async (file) => {
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${API}/api/uploads`, {
      method: "POST",
      headers: tokenGetter() ? { Authorization: `Bearer ${tokenGetter()}` } : {},
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
    return data; // { attachment: { url, name, mimeType, size } }
  },
};
