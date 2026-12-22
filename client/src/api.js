const API = import.meta.env.VITE_API_URL || "";

async function req(path, { method = "GET", body, signal } = {}) {
  const deadline = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(20000) : undefined;
  const requestSignal = signal && deadline && typeof AbortSignal.any === "function"
    ? AbortSignal.any([signal, deadline])
    : signal || deadline;
  const res = await fetch(`${API}${path}`, {
    method,
    signal: requestSignal,
    // The session lives in an httpOnly cookie — never in JS-readable storage.
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }).catch((error) => {
    if (deadline?.aborted) throw new Error("The server took too long to respond. Try again.");
    if (error instanceof TypeError) throw new Error("Can’t connect to Catch Up. Check your connection.");
    throw error;
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // A revoked/expired session should drop the shell back to the login page.
    if (res.status === 401 && typeof window !== "undefined") {
      window.dispatchEvent(new Event("hearth:unauthorized"));
    }
    throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  }
  return data;
}

export const api = {
  groupDecisions: (channelId, signal) => req("/api/messages/" + encodeURIComponent(channelId) + "/decisions", { signal }),
  markDecision: (messageId, marked) => req("/api/messages/" + encodeURIComponent(messageId) + "/decision", {
    method: "PUT", body: { marked },
  }),
  updateDecisionTask: (messageId, body) => req("/api/messages/" + encodeURIComponent(messageId) + "/decision-task", {
    method: "PUT", body,
  }),
  catchUpDigest: (day, signal) => req("/api/digest?day=" + encodeURIComponent(day), { signal }),
  inboxOverview: (day, signal) => req("/api/digest/overview?day=" + encodeURIComponent(day), { signal }),
  moderationReports: ({ status, cursor, signal }) => {
    const params = new URLSearchParams({ status });
    if (cursor) params.set("cursor", cursor);
    return req("/api/admin/reports?" + params, { signal });
  },
  reviewReport: (reportId, resolve) => req("/api/admin/reports/" + encodeURIComponent(reportId) + (resolve ? "/resolve" : "/dismiss"), {
    method: "POST",
  }),
  moderationAttachmentUrl: (reportId) => API + "/api/admin/reports/" + encodeURIComponent(reportId) + "/attachment",
  requestVerification: (email) => req("/api/auth/verification-email", { method: "POST", body: { email } }),
  followUpReminders: (signal) => req("/api/follow-ups/reminders", { signal }),
  verifyEmail: (token) => req("/api/auth/verify-email", { method: "POST", body: { token } }),
  requestPasswordReset: (email) => req("/api/auth/forgot-password", { method: "POST", body: { email } }),
  resetPassword: (token, password) => req("/api/auth/reset-password", { method: "POST", body: { token, password } }),
  // Uploads are authenticated by the httpOnly session cookie, so asset URLs
  // stay bare — no token ever appears in the URL.
  assetUrl: (url) => url,
  signup: (p) => req("/api/auth/signup", { method: "POST", body: p }),
  login: (p) => req("/api/auth/login", { method: "POST", body: p }),
  logout: () => req("/api/auth/logout", { method: "POST" }),
  me: () => req("/api/auth/me"),
  channels: () => req("/api/channels"),
  channel: (id) => req("/api/channels/" + encodeURIComponent(id)),
  channelsPage: ({ cursor, view, q, attention, signal } = {}) => {
    const params = new URLSearchParams({ limit: "25" });
    if (cursor) params.set("cursor", cursor);
    if (view) params.set("view", view);
    if (q) params.set("q", q);
    if (attention) params.set("attention", "1");
    return req("/api/channels?" + params, { signal });
  },
  setReadingPoint: (channelId, messageId) => req("/api/channels/" + encodeURIComponent(channelId) + "/reading-point", {
    method: "PUT", body: { messageId },
  }),
  createDM: (userId, groupId) => req("/api/channels/dm", { method: "POST", body: { userId, ...(groupId && { groupId }) } }),
  createGroup: (name, memberIds) => req("/api/channels/group", { method: "POST", body: { name, memberIds } }),
  renameChannel: (channelId, name) => req(`/api/channels/${channelId}`, { method: "PATCH", body: { name } }),
  setChannelSettings: (channelId, patch) => req(`/api/channels/${channelId}`, { method: "PATCH", body: patch }),
  addMembers: (channelId, memberIds) => req(`/api/channels/${channelId}/members`, { method: "POST", body: { memberIds } }),
  removeMember: (channelId, userId) => req(`/api/channels/${channelId}/members/${userId}`, { method: "DELETE" }),
  makeAdmin: (channelId, userId) => req(`/api/channels/${channelId}/admins`, { method: "POST", body: { userId } }),
  dismissAdmin: (channelId, userId) => req(`/api/channels/${channelId}/admins/${userId}`, { method: "DELETE" }),
  updateMe: (patch) => req(`/api/auth/me`, { method: "PATCH", body: patch }),
  messages: (channelId, { limit = 100, before, beforeId, after, afterId, around, afterSequence, throughSequence } = {}) => {
    const p = new URLSearchParams({ limit: String(limit) });
    if (before) p.set("before", before);
    if (beforeId) p.set("beforeId", beforeId);
    if (after) p.set("after", after);
    if (afterId) p.set("afterId", afterId);
    if (around) p.set("around", around);
    if (afterSequence !== undefined) p.set("afterSequence", String(afterSequence));
    if (throughSequence !== undefined) p.set("throughSequence", String(throughSequence));
    return req(`/api/messages/${channelId}?${p}`);
  },
  searchMessages: (q, { channelId, limit = 30, before, beforeId, signal } = {}) => {
    const p = new URLSearchParams({ q, limit: String(limit) });
    if (channelId) p.set("channelId", channelId);
    if (before) p.set("before", before);
    if (beforeId) p.set("beforeId", beforeId);
    return req(`/api/messages/search?${p}`, { signal });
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
  followUps: (channelId, signal) => req("/api/follow-ups" + (channelId ? "?channelId=" + encodeURIComponent(channelId) : ""), { signal }),
  createFollowUp: (body) => req("/api/follow-ups", { method: "POST", body }),
  updateFollowUp: (id, body) => req("/api/follow-ups/" + encodeURIComponent(id), { method: "PATCH", body }),
  deleteFollowUp: (id) => req("/api/follow-ups/" + encodeURIComponent(id), { method: "DELETE" }),
  searchUsers: (q, signal) => req(`/api/users/search?q=${encodeURIComponent(q ?? "")}`, { signal }),
  // accepts an id OR a @handle (the /u/:username deep link resolves here)
  userProfile: (key, signal) => req(`/api/users/${encodeURIComponent(key)}/profile`, { signal }),
  acceptRequest: (channelId) => req(`/api/channels/${channelId}/accept`, { method: "POST" }),
  declineRequest: (channelId) => req(`/api/channels/${channelId}/decline`, { method: "POST" }),
  editMessage: (messageId, content) => req(`/api/messages/${messageId}`, { method: "PUT", body: { content } }),
  deleteMessage: (messageId) => req(`/api/messages/${messageId}`, { method: "DELETE" }),
  setReaction: (messageId, emoji, active) => req(`/api/messages/${messageId}/reactions`, { method: "PUT", body: { emoji, active } }),
  messageInfo: (messageId) => req(`/api/messages/info/${messageId}`),
  channelPins: (channelId, signal) => req(`/api/messages/${channelId}/pins`, { signal }),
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
  upload: async (file, signal, ownerId) => {
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${API}/api/uploads`, {
      method: "POST",
      credentials: "include",
      ...(ownerId ? { headers: { "X-Catch-Up-Account": ownerId } } : {}),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `Upload failed (${res.status})`), { status: res.status });
    return data; // { attachment: { url, name, mimeType, size } }
  },
};
