const API = import.meta.env.VITE_API_URL || "";

async function req(path, { method = "GET", body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    // The session lives in an httpOnly cookie — never in JS-readable storage.
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // A revoked/expired session should drop the shell back to the login page.
    if (res.status === 401 && typeof window !== "undefined") {
      window.dispatchEvent(new Event("hearth:unauthorized"));
    }
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  // Uploads are authenticated by the httpOnly session cookie, so asset URLs
  // stay bare — no token ever appears in the URL.
  assetUrl: (url) => url,
  signup: (p) => req("/api/auth/signup", { method: "POST", body: p }),
  login: (p) => req("/api/auth/login", { method: "POST", body: p }),
  logout: () => req("/api/auth/logout", { method: "POST" }),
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
  messages: (channelId, { limit = 100, before, beforeId, after, afterId, around } = {}) => {
    const p = new URLSearchParams({ limit: String(limit) });
    if (before) p.set("before", before);
    if (beforeId) p.set("beforeId", beforeId);
    if (after) p.set("after", after);
    if (afterId) p.set("afterId", afterId);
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
  // ---- social graph (Instagram-style discovery) ----
  searchUsers: (q) => req(`/api/users/search?q=${encodeURIComponent(q ?? "")}`),
  suggestedUsers: () => req("/api/users/suggested"),
  followRequests: () => req("/api/users/follow-requests"),
  // accepts an id OR a @handle (the /u/:username deep link resolves here)
  userProfile: (key) => req(`/api/users/${encodeURIComponent(String(key).replace(/^@/, ""))}/profile`),
  followUser: (userId) => req(`/api/users/${userId}/follow`, { method: "PUT" }),
  unfollowUser: (userId) => req(`/api/users/${userId}/follow`, { method: "DELETE" }),
  acceptFollow: (userId) => req(`/api/users/${userId}/follow/accept`, { method: "POST" }),
  declineFollow: (userId) => req(`/api/users/${userId}/follow/decline`, { method: "POST" }),
  userFollowers: (userId) => req(`/api/users/${userId}/followers`),
  userFollowing: (userId) => req(`/api/users/${userId}/following`),
  acceptRequest: (channelId) => req(`/api/channels/${channelId}/accept`, { method: "POST" }),
  declineRequest: (channelId) => req(`/api/channels/${channelId}/decline`, { method: "POST" }),
  editMessage: (messageId, content) => req(`/api/messages/${messageId}`, { method: "PUT", body: { content } }),
  deleteMessage: (messageId) => req(`/api/messages/${messageId}`, { method: "DELETE" }),
  toggleReaction: (messageId, emoji) => req(`/api/messages/${messageId}/reactions`, { method: "POST", body: { emoji } }),
  messageInfo: (messageId) => req(`/api/messages/info/${messageId}`),
  channelPins: (channelId) => req(`/api/messages/${channelId}/pins`),
  channelMedia: (channelId) => req(`/api/messages/${channelId}/media`),
  togglePin: (messageId, pinned) => req(`/api/messages/${messageId}/pin`, { method: "POST", body: { pinned } }),
  votePoll: (messageId, optionId) =>
    req(`/api/messages/${messageId}/poll/vote`, { method: "POST", body: { optionId } }),
  closePoll: (messageId, closed) =>
    req(`/api/messages/${messageId}/poll/close`, { method: "POST", body: { closed } }),
  // ---- device sessions ----
  sessions: () => req("/api/auth/sessions"),
  revokeSession: (id) => req(`/api/auth/sessions/${id}`, { method: "DELETE" }),
  revokeOtherSessions: () => req("/api/auth/sessions", { method: "DELETE" }),
  // ---- two-factor auth ----
  setup2FA: (password) => req("/api/auth/2fa/setup", { method: "POST", body: { password } }),
  enable2FA: (code, password) => req("/api/auth/2fa/enable", { method: "POST", body: { code, password } }),
  disable2FA: (payload) => req("/api/auth/2fa/disable", { method: "POST", body: payload }),
  changePassword: (currentPassword, newPassword) =>
    req("/api/auth/password", { method: "POST", body: { currentPassword, newPassword } }),
  // ---- web push ----
  pushVapidKey: () => req("/api/push/vapid-public-key"),
  pushSubscribe: (subscription) => req("/api/push/subscribe", { method: "POST", body: { subscription } }),
  pushUnsubscribe: (subscription) => req("/api/push/unsubscribe", { method: "POST", body: { subscription } }),
  upload: async (file) => {
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${API}/api/uploads`, {
      method: "POST",
      credentials: "include",
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
    return data; // { attachment: { url, name, mimeType, size } }
  },
};
