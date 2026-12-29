import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { io } from "socket.io-client";
import { totp } from "../../server/src/totp.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1sAAAAASUVORK5CYII=",
  "base64",
);

function account(prefix) {
  const username = `${prefix}_${randomUUID().slice(0, 8)}`;
  return { username, email: `${username}@example.test`, password: `test-${randomUUID()}` };
}

async function register(context, baseURL, user) {
  await expect(await context.request.post("/api/auth/signup", { headers: { Origin: baseURL }, data: user })).toBeOK();
}

function thread(page) {
  return page.locator("[data-chat-scroll]");
}

async function send(page, text) {
  const input = page.getByRole("textbox", { name: "Write a message" });
  await expect(input).toBeEnabled();
  await input.fill(text);
  await input.press("Enter");
  await expect(thread(page).getByText(text, { exact: true })).toHaveCount(1);
}

async function createGroup(context, baseURL, name, memberIds) {
  const response = await context.request.post("/api/channels/group", {
    headers: { Origin: baseURL },
    data: { name, memberIds },
  });
  await expect(response).toBeOK();
  return (await response.json()).channel;
}

async function profileId(context, baseURL, username) {
  const response = await context.request.get(`/api/users/@${username}/profile`);
  await expect(response).toBeOK();
  return (await response.json()).user.id;
}

async function connectSocket(baseURL, cookies) {
  const cookie = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const socket = io(baseURL, {
    transports: ["websocket"],
    reconnection: false,
    extraHeaders: { Cookie: cookie, Origin: baseURL },
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("socket connect timeout")), 10_000);
    socket.once("connect", () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once("connect_error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
  return socket;
}

function emitAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("socket ack timeout: " + event)), 10_000);
    socket.emit(event, payload, (response) => {
      clearTimeout(timer);
      if (response?.error) reject(new Error(response.error));
      else resolve(response);
    });
  });
}

test("message actions edit, copy, info, delete and in-chat search work in the browser", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const owner = await browser.newContext({
    baseURL,
    serviceWorkers: "block",
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const peer = await browser.newContext({ baseURL, serviceWorkers: "block" });
  try {
    const a = account("actions_owner");
    const b = account("actions_peer");
    await Promise.all([register(owner, baseURL, a), register(peer, baseURL, b)]);
    const peerId = await profileId(owner, baseURL, b.username);
    const channel = await createGroup(owner, baseURL, "Actions room", [peerId]);

    const page = await owner.newPage();
    const other = await peer.newPage();
    await page.goto("/c/" + channel.id, { waitUntil: "domcontentloaded" });
    await send(page, "Original alpha draft");
    await send(page, "Second beta note");
    await send(page, "Third alpha item");
    await other.goto("/c/" + channel.id, { waitUntil: "domcontentloaded" });
    await expect(thread(other).getByText("Second beta note", { exact: true })).toBeVisible();

    const mineBubble = (text) =>
      thread(page).getByRole("group", { name: "Message from " + a.username }).filter({ hasText: text });
    const actions = page.getByRole("dialog", { name: "Message actions" });

    // edit
    const alpha = mineBubble("Original alpha draft");
    await alpha.getByRole("button", { name: "Message options" }).click();
    await expect(actions).toBeVisible();
    await expect(actions.getByRole("button", { name: "Copy", exact: true })).toBeVisible();
    await expect(actions.getByRole("button", { name: "Info", exact: true })).toBeVisible();
    await expect(actions.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    await actions.getByRole("button", { name: "Edit", exact: true }).click();
    const editor = alpha.locator("textarea");
    await expect(editor).toHaveValue("Original alpha draft");
    await editor.fill("Edited alpha message");
    await thread(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(thread(page).getByText("Edited alpha message", { exact: true })).toHaveCount(1);
    await expect(mineBubble("Edited alpha message").getByText("edited", { exact: true })).toBeVisible();
    await expect(thread(other).getByText("Edited alpha message", { exact: true })).toBeVisible();

    // copy
    const beta = mineBubble("Second beta note");
    await beta.getByRole("button", { name: "Message options" }).click();
    await actions.getByRole("button", { name: "Copy", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Copied to clipboard" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Second beta note");

    // info receipts modal
    await beta.getByRole("button", { name: "Message options" }).click();
    await actions.getByRole("button", { name: "Info", exact: true }).click();
    const info = page.getByRole("dialog", { name: "Message info" });
    await expect(info).toBeVisible();
    await expect(info.getByText("Message details", { exact: true })).toBeVisible();
    await expect(info.getByText(/Read by \(\d+\)/)).toBeVisible();
    await info.getByRole("button", { name: "Close", exact: true }).click();
    await expect(info).toHaveCount(0);

    // delete
    await beta.getByRole("button", { name: "Message options" }).click();
    await actions.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(thread(page).getByText("Second beta note", { exact: true })).toHaveCount(0);
    await expect(thread(page).getByText("Message deleted", { exact: true })).toBeVisible();
    await expect(thread(other).getByText("Message deleted", { exact: true })).toBeVisible();

    // in-chat search
    await page.getByRole("button", { name: "Search in conversation" }).click();
    const search = page.getByRole("textbox", { name: "Search messages" });
    await expect(search).toBeFocused();
    await search.fill("alpha");
    await expect(page.getByRole("status").filter({ hasText: /^1 \/ 2$/ })).toBeVisible();
    await page.getByRole("button", { name: "Next match" }).click();
    await expect(page.getByRole("status").filter({ hasText: /^2 \/ 2$/ })).toBeVisible();
    await page.getByRole("button", { name: "Previous match" }).click();
    await expect(page.getByRole("status").filter({ hasText: /^1 \/ 2$/ })).toBeVisible();
    await search.fill("no-such-phrase");
    await expect(page.getByRole("status").filter({ hasText: "No matches" })).toBeVisible();
    await page.getByRole("button", { name: "Close search" }).click();
    await expect(search).toHaveCount(0);
  } finally {
    await Promise.all([owner.close(), peer.close()]);
  }
});

test("poll voting, withdrawing, closing, and reopening work live in the browser", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const owner = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const member = await browser.newContext({ baseURL, serviceWorkers: "block" });
  let socket;
  try {
    const a = account("poll_owner");
    const b = account("poll_member");
    await Promise.all([register(owner, baseURL, a), register(member, baseURL, b)]);
    const memberId = await profileId(owner, baseURL, b.username);
    const channel = await createGroup(owner, baseURL, "Poll room", [memberId]);

    const page = await owner.newPage();
    const peer = await member.newPage();
    await Promise.all([
      page.goto("/c/" + channel.id, { waitUntil: "domcontentloaded" }),
      peer.goto("/c/" + channel.id, { waitUntil: "domcontentloaded" }),
    ]);
    await expect(page.getByRole("textbox", { name: "Write a message" })).toBeEnabled();
    await expect(peer.getByRole("textbox", { name: "Write a message" })).toBeEnabled();

    socket = await connectSocket(baseURL, await owner.cookies());
    const sent = await emitAck(socket, "send_message", {
      channelId: channel.id,
      content: "",
      clientId: randomUUID(),
      poll: { question: "Where should we meet?", options: ["Cafe", "Library"] },
    });
    expect(sent.poll?.question).toBe("Where should we meet?");

    for (const screen of [page, peer]) {
      await expect(thread(screen).getByText("Where should we meet?", { exact: true })).toBeVisible();
      await expect(thread(screen).getByRole("button", { name: /Cafe/ })).toBeVisible();
      await expect(thread(screen).getByRole("button", { name: /Library/ })).toBeVisible();
    }

    // owner votes Cafe; member sees the live update
    await thread(page).getByRole("button", { name: /Cafe/ }).click();
    await expect(thread(page).getByText("1 vote · voted", { exact: true })).toBeVisible();
    await expect(thread(peer).getByText("1 vote", { exact: true })).toBeVisible();
    await expect(thread(peer).getByText("100%", { exact: true })).toBeVisible();
    await expect(thread(peer).getByRole("button", { name: "Close poll" })).toHaveCount(0);

    // member votes Cafe, then moves to Library, then withdraws
    await thread(peer).getByRole("button", { name: /Cafe/ }).click();
    await expect(thread(page).getByText("2 votes · voted", { exact: true })).toBeVisible();
    await expect(thread(peer).getByText("2 votes · voted", { exact: true })).toBeVisible();
    await thread(peer).getByRole("button", { name: /Library/ }).click();
    await expect(thread(peer).getByRole("button", { name: /Library/ })).toHaveAttribute("title", "Withdraw vote");
    await expect(thread(peer).getByText("50%", { exact: true })).toHaveCount(2);
    await thread(peer).getByRole("button", { name: /Library/ }).click();
    await expect(thread(peer).getByRole("button", { name: /Library/ })).toHaveAttribute("title", "Vote");
    await expect(thread(page).getByText("1 vote · voted", { exact: true })).toBeVisible();
    await expect(thread(peer).getByText("1 vote", { exact: true })).toBeVisible();

    // owner closes the poll; both sides lock and member can't close/reopen
    await thread(page).getByRole("button", { name: "Close poll" }).click();
    for (const screen of [page, peer]) {
      await expect(thread(screen).getByText("1 vote · closed", { exact: true })).toBeVisible();
      await expect(thread(screen).locator('[aria-label="Poll closed"]')).toBeVisible();
      await expect(thread(screen).getByRole("button", { name: /Library/ })).toBeDisabled();
    }
    await expect(thread(peer).getByRole("button", { name: "Reopen" })).toHaveCount(0);

    // owner reopens and member can vote again
    await thread(page).getByRole("button", { name: "Reopen" }).click();
    await expect(thread(page).getByRole("button", { name: "Close poll" })).toBeVisible();
    await expect(thread(peer).getByRole("button", { name: /Library/ })).toBeEnabled();
    await expect(thread(page).getByText("1 vote · voted", { exact: true })).toBeVisible();
    await thread(peer).getByRole("button", { name: /Library/ }).click();
    await expect(thread(page).getByText("2 votes · voted", { exact: true })).toBeVisible();
    await expect(thread(peer).getByText("2 votes · voted", { exact: true })).toBeVisible();
  } finally {
    socket?.close();
    await Promise.all([owner.close(), member.close()]);
  }
});

test("poll builder validates input and creates a live poll from the composer", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const owner = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const member = await browser.newContext({ baseURL, serviceWorkers: "block" });
  try {
    const a = account("poll_builder_owner");
    const b = account("poll_builder_member");
    await Promise.all([register(owner, baseURL, a), register(member, baseURL, b)]);
    const memberId = await profileId(owner, baseURL, b.username);
    const channel = await createGroup(owner, baseURL, "Poll builder room", [memberId]);

    const page = await owner.newPage();
    const peer = await member.newPage();
    await Promise.all([
      page.goto("/c/" + channel.id, { waitUntil: "domcontentloaded" }),
      peer.goto("/c/" + channel.id, { waitUntil: "domcontentloaded" }),
    ]);
    await expect(page.getByRole("textbox", { name: "Write a message" })).toBeEnabled();
    await expect(peer.getByRole("textbox", { name: "Write a message" })).toBeEnabled();

    await page.getByRole("button", { name: "Create poll" }).click();
    const builder = page.locator('[aria-label="Poll builder"]');
    await expect(builder).toBeVisible();
    const sendPoll = builder.getByRole("button", { name: "Send poll" });
    await expect(sendPoll).toBeDisabled();

    await builder.getByLabel("Poll question").fill("Which day works?");
    await expect(builder.getByRole("alert")).toHaveText("Add at least 2 poll options.");
    await expect(sendPoll).toBeDisabled();

    await builder.getByLabel("Poll option 1").fill("Monday");
    await builder.getByLabel("Poll option 2").fill("Monday");
    await expect(builder.getByRole("alert")).toHaveText("Poll options must be different.");
    await expect(sendPoll).toBeDisabled();

    await builder.getByLabel("Poll option 2").fill("Tuesday");
    await expect(builder.getByRole("alert")).toHaveCount(0);
    await expect(sendPoll).toBeEnabled();
    await builder.getByRole("button", { name: "Add option" }).click();
    const thirdOption = builder.getByRole("textbox", { name: "Poll option 3", exact: true });
    await expect(thirdOption).toBeVisible();
    await thirdOption.fill("Wednesday");

    await page.getByRole("textbox", { name: "Write a message" }).fill("Team sync");
    await sendPoll.click();
    await expect(builder).toHaveCount(0);

    for (const screen of [page, peer]) {
      await expect(thread(screen).getByText("Team sync", { exact: true })).toBeVisible();
      await expect(thread(screen).getByText("Which day works?", { exact: true })).toBeVisible();
      await expect(thread(screen).getByRole("button", { name: /Monday/ })).toBeVisible();
      await expect(thread(screen).getByRole("button", { name: /Wednesday/ })).toBeVisible();
    }
    await thread(peer).getByRole("button", { name: /Tuesday/ }).click();
    await expect(thread(peer).getByText("1 vote · voted", { exact: true })).toBeVisible();
    await expect(thread(page).getByText("1 vote", { exact: true })).toBeVisible();
  } finally {
    await Promise.all([owner.close(), member.close()]);
  }
});

test("group info panel covers photo, rename, roles, remove, leave, mute and archive", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const owner = await browser.newContext({ baseURL, serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
  const first = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const second = await browser.newContext({ baseURL, serviceWorkers: "block" });
  try {
    const a = account("group_admin");
    const b = account("group_first");
    const c = account("group_second");
    await Promise.all([register(owner, baseURL, a), register(first, baseURL, b), register(second, baseURL, c)]);
    const [bId, cId] = await Promise.all([
      profileId(owner, baseURL, b.username),
      profileId(owner, baseURL, c.username),
    ]);
    const channel = await createGroup(owner, baseURL, "Info panel crew", [bId, cId]);
    const page = await owner.newPage();
    await page.goto("/c/" + channel.id, { waitUntil: "domcontentloaded" });
    await expect(page.locator("header").getByRole("heading", { name: "Info panel crew", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Toggle conversation info" }).click();
    const dialog = page.getByRole("dialog", { name: "Conversation info" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Group settings", exact: true })).toBeVisible();

    // group photo upload + remove
    await dialog.locator('input[type="file"]').setInputFiles({ name: "group.png", mimeType: "image/png", buffer: PNG });
    await expect(dialog.getByRole("button", { name: "Remove photo" })).toBeVisible();
    await dialog.getByRole("button", { name: "Remove photo" }).click();
    await expect(dialog.getByRole("button", { name: "Remove photo" })).toHaveCount(0);

    // rename
    await dialog.getByRole("button", { name: "Rename" }).click();
    const nameInput = dialog.getByRole("textbox", { name: "Group name" });
    await expect(nameInput).toHaveValue("Info panel crew");
    await nameInput.fill("Renamed crew");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("header").getByRole("heading", { name: "Renamed crew", exact: true })).toBeVisible();
    await expect(page.getByPlaceholder("Message everyone in Renamed crew")).toBeVisible();
    await expect(dialog.getByText("Renamed crew", { exact: true })).toBeVisible();

    // promote + demote
    await dialog.getByRole("button", { name: "Make " + b.username + " admin" }).click();
    await expect(dialog.getByRole("button", { name: "Dismiss " + b.username + " as admin" })).toBeVisible();
    await expect(dialog.getByText("Admin", { exact: true })).toHaveCount(2);
    await dialog.getByRole("button", { name: "Dismiss " + b.username + " as admin" }).click();
    await expect(dialog.getByRole("button", { name: "Make " + b.username + " admin" })).toBeVisible();
    await expect(dialog.getByText("Admin", { exact: true })).toHaveCount(1);

    // remove member
    await dialog.getByRole("button", { name: "Remove " + c.username }).click();
    const removeConfirm = page.getByRole("alertdialog");
    await expect(removeConfirm.getByRole("heading", { name: "Remove " + c.username + "?" })).toBeVisible();
    await removeConfirm.getByRole("button", { name: "Remove member" }).click();
    await expect(dialog.getByRole("listitem").filter({ hasText: c.username })).toHaveCount(0);
    const removedChannels = await (await second.request.get("/api/channels")).json();
    expect(removedChannels.channels.some((item) => item.id === channel.id)).toBe(false);

    // invite policy: admins can lock adding members, non-admins are blocked
    const policySwitch = dialog.getByRole("switch", { name: "Only admins can add members" });
    await expect(policySwitch).toHaveAttribute("aria-checked", "false");
    await policySwitch.click();
    await expect(policySwitch).toHaveAttribute("aria-checked", "true");
    const lockedAdd = await first.request.post("/api/channels/" + channel.id + "/members", { data: { memberIds: [cId] } });
    expect(lockedAdd.status()).toBe(403);
    const lockedChannel = (await (await owner.request.get("/api/channels")).json()).channels.find((item) => item.id === channel.id);
    expect(lockedChannel.onlyAdminsCanAdd).toBe(true);
    await policySwitch.click();
    await expect(policySwitch).toHaveAttribute("aria-checked", "false");
    await policySwitch.click();
    await expect(policySwitch).toHaveAttribute("aria-checked", "true");

    // mute and archive from the info panel
    await dialog.getByRole("button", { name: "Mute", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Muted", exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Archive", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Unarchive", exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Close info panel" }).click();
    await expect(dialog).toHaveCount(0);

    const sidebar = page.getByRole("complementary", { name: "Inbox" });
    await expect(sidebar.getByRole("button", { name: /^Renamed crew/ })).toHaveCount(0);
    // with nothing left in the inbox, archived chats open from Workspace tools
    await page.getByRole("button", { name: "Open account menu" }).click();
    await page.getByRole("group", { name: "Account actions" }).getByRole("button", { name: "Workspace tools" }).click();
    await page.getByRole("group", { name: "Workspace tools" }).getByRole("button", { name: "Archived conversations" }).click();
    const filter = page.getByRole("combobox", { name: "Filter conversations" });
    await expect(filter).toHaveValue("archived");
    const archivedRow = sidebar.getByRole("button", { name: /^Renamed crew/ });
    await expect(archivedRow).toBeVisible();
    await expect(archivedRow.locator('[aria-label="Muted"]')).toBeVisible();

    // context menu: unmute, then unarchive
    await archivedRow.click({ button: "right" });
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "Unmute" })).toBeVisible();
    await menu.getByRole("menuitem", { name: "Unmute" }).click();
    await archivedRow.click({ button: "right" });
    await expect(page.getByRole("menu").getByRole("menuitem", { name: "Mute notifications" })).toBeVisible();
    await page.getByRole("menu").getByRole("menuitem", { name: "Unarchive" }).click();
    await expect(sidebar.getByRole("button", { name: /^Renamed crew/ })).toHaveCount(0);
    await filter.selectOption("all");
    await expect(sidebar.getByRole("button", { name: /^Renamed crew/ })).toBeVisible();

    // mute from context menu
    const activeRow = sidebar.getByRole("button", { name: /^Renamed crew/ });
    await activeRow.click({ button: "right" });
    await page.getByRole("menu").getByRole("menuitem", { name: "Mute notifications" }).click();
    await expect(activeRow.locator('[aria-label="Muted"]')).toBeVisible();
    await activeRow.click({ button: "right" });
    await page.getByRole("menu").getByRole("menuitem", { name: "Unmute" }).click();
    await expect(activeRow.locator('[aria-label="Muted"]')).toHaveCount(0);

    // member leaves the group from the info panel
    const memberPage = await first.newPage();
    await memberPage.goto("/c/" + channel.id, { waitUntil: "domcontentloaded" });
    await memberPage.getByRole("button", { name: "Toggle conversation info" }).click();
    const memberDialog = memberPage.getByRole("dialog", { name: "Conversation info" });
    // non-admins don't see the policy switch and can't add while locked
    await expect(memberDialog.getByRole("switch", { name: "Only admins can add members" })).toHaveCount(0);
    await expect(memberDialog.getByRole("button", { name: "Add by @username" })).toHaveCount(0);
    await memberDialog.getByRole("button", { name: "Leave group" }).click();
    const leaveConfirm = memberPage.getByRole("alertdialog");
    await expect(leaveConfirm.getByRole("heading", { name: "Leave this group?" })).toBeVisible();
    await leaveConfirm.getByRole("button", { name: "Leave group" }).click();
    await expect(memberPage.getByRole("heading", { name: "Renamed crew", exact: true })).toHaveCount(0);
    await expect(memberPage.getByRole("complementary", { name: "Inbox" }).getByRole("button", { name: /^Renamed crew/ })).toHaveCount(0);
    const memberChannels = await (await first.request.get("/api/channels")).json();
    expect(memberChannels.channels.some((item) => item.id === channel.id)).toBe(false);
  } finally {
    await Promise.all([owner.close(), first.close(), second.close()]);
  }
});

test("security settings manage sessions, password, and two-factor enrollment plus login", async ({ browser, baseURL, request }) => {
  test.setTimeout(90_000);
  const primary = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const otherOne = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const otherTwo = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const loginCheck = await browser.newContext({ baseURL, serviceWorkers: "block" });
  try {
    const user = account("secured");
    const headers = { Origin: baseURL };
    await register(primary, baseURL, user);
    const login = (context) =>
      context.request.post("/api/auth/login", { headers, data: { email: user.email, password: user.password } });

    await expect(await login(otherOne)).toBeOK();
    const page = await primary.newPage();
    await page.goto("/settings?section=security");
    await expect(page.getByRole("heading", { name: "Security", exact: true })).toBeVisible();
    await expect(page.getByText("Signed-in devices", { exact: true })).toBeVisible();
    await expect(page.getByText("This device", { exact: true })).toBeVisible();

    // revoke a single other session
    const signOutButtons = page.getByRole("button", { name: "Sign out", exact: true });
    await expect(signOutButtons).toHaveCount(1);
    await signOutButtons.click();
    await expect(page.getByRole("status").filter({ hasText: "Device signed out" })).toBeVisible();
    await expect(signOutButtons).toHaveCount(0);
    expect((await otherOne.request.get("/api/auth/me")).status()).toBe(401);

    // revoke all other sessions at once
    await expect(await login(otherOne)).toBeOK();
    await expect(await login(otherTwo)).toBeOK();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Security", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign out", exact: true })).toHaveCount(2);
    await page.getByRole("button", { name: "Sign out all others" }).click();
    const revokeAll = page.getByRole("alertdialog");
    await expect(revokeAll.getByRole("heading", { name: "Sign out all other devices?" })).toBeVisible();
    await revokeAll.getByRole("button", { name: "Sign out everywhere else" }).click();
    await expect(page.getByRole("status").filter({ hasText: /Signed out 2 other devices/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign out", exact: true })).toHaveCount(0);
    expect((await otherOne.request.get("/api/auth/me")).status()).toBe(401);
    expect((await otherTwo.request.get("/api/auth/me")).status()).toBe(401);

    // change password from the UI
    const newPassword = "new-" + randomUUID();
    await page.getByLabel("Current password", { exact: true }).fill(user.password);
    await page.getByLabel("New password", { exact: true }).fill(newPassword);
    await page.getByLabel("Repeat new password", { exact: true }).fill(newPassword);
    await page.getByRole("button", { name: "Update password" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Password changed — other devices were signed out" })).toBeVisible();
    expect((await request.post("/api/auth/login", { headers, data: { email: user.email, password: user.password } })).status()).toBe(401);
    await expect(await request.post("/api/auth/login", { headers, data: { email: user.email, password: newPassword } })).toBeOK();

    // enable 2FA from the UI (QR + secret + live TOTP)
    const twoFactor = page.locator("section").filter({ has: page.getByRole("heading", { name: "Two-factor authentication" }) });
    await twoFactor.getByLabel("Current password for 2FA setup").fill(newPassword);
    await twoFactor.getByRole("button", { name: "Set up 2FA" }).click();
    await expect(twoFactor.getByRole("img", { name: "2FA QR code" })).toBeVisible();
    const secret = (await twoFactor.locator("code").first().textContent()).trim();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    await twoFactor.getByLabel("Verification code").fill(totp(secret));
    await twoFactor.getByRole("button", { name: "Verify & enable" }).click();
    await expect(twoFactor.getByText("Save these somewhere safe", { exact: false })).toBeVisible();
    await expect(twoFactor.locator("code")).toHaveCount(10);
    await twoFactor.getByRole("button", { name: "I saved them" }).click();
    await expect(twoFactor.getByText("Two-factor is on", { exact: true })).toBeVisible();

    // sign in through the UI with password + authenticator code
    const loginPage = await loginCheck.newPage();
    await loginPage.goto("/signin");
    await loginPage.getByLabel("Email address").fill(user.email);
    await loginPage.getByLabel("Password", { exact: true }).fill(newPassword);
    await loginPage.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(loginPage.getByRole("heading", { name: "Verify your sign-in", exact: true })).toBeVisible();
    await expect(loginPage.getByText(/Enter the code for .* from your authenticator app/)).toBeVisible();
    await loginPage.getByLabel("Verification code").fill(totp(secret));
    await loginPage.getByRole("button", { name: "Verify code" }).click();
    await expect(loginPage.getByRole("main", { name: "Your inbox" })).toBeVisible();

    // disable 2FA from the UI with the password
    await twoFactor.getByRole("button", { name: "Turn off 2FA" }).click();
    await twoFactor.getByLabel("Password", { exact: true }).fill(newPassword);
    await twoFactor.getByRole("button", { name: "Turn off", exact: true }).click();
    await expect(twoFactor.getByRole("button", { name: "Set up 2FA" })).toBeVisible();
    await expect(twoFactor.getByText("Two-factor is on", { exact: true })).toHaveCount(0);
    const afterDisable = await (await request.post("/api/auth/login", { headers, data: { email: user.email, password: newPassword } })).json();
    expect(afterDisable.requires2FA).toBeFalsy();
  } finally {
    await Promise.all([primary.close(), otherOne.close(), otherTwo.close(), loginCheck.close()]);
  }
});

test("profile photo upload/remove, profile link copy, and keyboard shortcuts dialog work", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const context = await browser.newContext({
    baseURL,
    serviceWorkers: "block",
    permissions: ["clipboard-read", "clipboard-write"],
  });
  try {
    const user = account("profile_ui");
    await register(context, baseURL, user);
    await createGroup(context, baseURL, "Shortcut room", []);
    const page = await context.newPage();
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Profile", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Upload photo" })).toBeVisible();

    await page.locator('input[type="file"]').setInputFiles({ name: "avatar.png", mimeType: "image/png", buffer: PNG });
    await expect(page.getByRole("button", { name: "Change photo" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Profile photo updated" })).toBeVisible();
    const uploaded = await (await context.request.get("/api/auth/me")).json();
    expect(uploaded.user.avatarUrl).toMatch(/^\/uploads\//);

    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.getByRole("button", { name: "Upload photo" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Profile photo removed" })).toBeVisible();
    const removed = await (await context.request.get("/api/auth/me")).json();
    expect(removed.user.avatarUrl).toBeNull();

    await page.getByRole("button", { name: "Copy link" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Profile link copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${baseURL}/u/@${user.username}`);

    await page.getByRole("button", { name: "Back to chats" }).click();
    await expect(page.getByRole("main", { name: "Your inbox" })).toBeVisible();

    // "?" opens the keyboard reference; typing in a field must not trigger it
    const input = page.getByRole("textbox", { name: "Search conversations and messages" });
    await input.fill("?");
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toHaveCount(0);
    await input.fill("");
    await page.getByRole("button", { name: "Open account menu" }).focus();
    await page.keyboard.press("?");
    const shortcuts = page.getByRole("dialog", { name: "Keyboard shortcuts" });
    await expect(shortcuts).toBeVisible();
    await expect(shortcuts.getByText("Open the command palette", { exact: true })).toBeVisible();
    await expect(shortcuts.getByText("Next search match", { exact: true })).toBeVisible();
    await expect(shortcuts.getByText("Close the top layer", { exact: true })).toBeVisible();
    await shortcuts.getByRole("button", { name: "Close shortcuts" }).click();
    await expect(shortcuts).toHaveCount(0);

    // same sheet from the account menu -> Workspace tools
    await page.getByRole("button", { name: "Open account menu" }).click();
    await page.getByRole("group", { name: "Account actions" }).getByRole("button", { name: "Workspace tools" }).click();
    await page.getByRole("group", { name: "Workspace tools" }).getByRole("button", { name: "Keyboard shortcuts" }).click();
    await expect(shortcuts).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(shortcuts).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("shared files gallery lists uploaded images and documents and jumps to messages", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const context = await browser.newContext({ baseURL, serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
  try {
    const user = account("media_ui");
    await register(context, baseURL, user);
    const group = await createGroup(context, baseURL, "Media room", []);
    const page = await context.newPage();
    await page.goto("/c/" + group.id, { waitUntil: "domcontentloaded" });
    await expect(page.locator("header").getByRole("heading", { name: "Media room", exact: true })).toBeVisible();

    // empty state
    await page.getByRole("button", { name: "Toggle conversation info" }).click();
    const info = page.getByRole("dialog", { name: "Conversation info" });
    await info.getByRole("button", { name: "Shared files" }).click();
    const gallery = page.getByRole("dialog", { name: "Shared media" });
    await expect(gallery).toBeVisible();
    await expect(gallery.getByText("Nothing shared yet")).toBeVisible();
    await gallery.getByRole("button", { name: "Close shared media" }).click();
    await expect(gallery).toHaveCount(0);

    // upload one image and one document through the composer
    const fileInput = page.locator('input[type="file"][accept]');
    await fileInput.setInputFiles({ name: "gallery.png", mimeType: "image/png", buffer: PNG });
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(thread(page).getByRole("button", { name: /gallery\.png/ })).toBeVisible();
    await fileInput.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Gallery notes.") });
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(thread(page).getByRole("link", { name: /notes\.txt/ })).toBeVisible();

    // gallery shows both, opens the image lightbox, and jumps to a document
    await page.getByRole("button", { name: "Toggle conversation info" }).click();
    await page.getByRole("dialog", { name: "Conversation info" }).getByRole("button", { name: "Shared files" }).click();
    await expect(gallery.getByRole("button", { name: "View image: gallery.png" })).toBeVisible();
    await expect(gallery.getByRole("button", { name: /notes\.txt/ })).toBeVisible();
    await expect(gallery.getByRole("link", { name: "Download notes.txt" })).toHaveAttribute("href", /\/uploads\//);

    await gallery.getByRole("button", { name: "View image: gallery.png" }).click();
    const lightbox = page.getByRole("dialog", { name: "gallery.png" });
    await expect(lightbox).toBeVisible();
    await expect(lightbox.locator("img")).toBeVisible();
    await lightbox.getByRole("button", { name: "Close image" }).click();
    await expect(lightbox).toHaveCount(0);

    // the gallery stays open under the lightbox; clicking the document closes it
    await expect(gallery).toBeVisible();
    await gallery.getByRole("button", { name: /notes\.txt/ }).click();
    await expect(gallery).toHaveCount(0);
    await expect(thread(page).getByRole("link", { name: /notes\.txt/ })).toBeVisible();
  } finally {
    await context.close();
  }
});

test("sidebar context menu marks an unread conversation as read and account menu marks all read", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const owner = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const sender = await browser.newContext({ baseURL, serviceWorkers: "block" });
  let ownerSocket;
  let senderSocket;
  try {
    const a = account("mark_owner");
    const b = account("mark_sender");
    await Promise.all([register(owner, baseURL, a), register(sender, baseURL, b)]);
    const ownerId = await profileId(sender, baseURL, a.username);
    const senderId = await profileId(owner, baseURL, b.username);
    const dm = await sender.request.post("/api/channels/dm", { headers: { Origin: baseURL }, data: { userId: ownerId } });
    await expect(dm).toBeOK();
    const dmChannel = (await dm.json()).channel;
    await expect(await owner.request.post(`/api/channels/${dmChannel.id}/accept`, { headers: { Origin: baseURL } })).toBeOK();
    const group = await createGroup(sender, baseURL, "Unread group", [ownerId]);

    const page = await owner.newPage();
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("main", { name: "Your inbox" })).toBeVisible();

    // sender opens the DM so the request is accepted, then sends in both chats
    const senderPage = await sender.newPage();
    await senderPage.goto("/c/" + dmChannel.id, { waitUntil: "domcontentloaded" });
    await senderPage.getByRole("textbox", { name: "Write a message" }).fill("Direct unread ping");
    await senderPage.getByRole("textbox", { name: "Write a message" }).press("Enter");
    await expect(thread(senderPage).getByText("Direct unread ping", { exact: true })).toBeVisible();

    const sidebar = page.getByRole("complementary", { name: "Inbox" });
    const dmRow = sidebar.getByRole("button", { name: new RegExp("@" + b.username) });
    await expect(dmRow).toBeVisible();
    await expect(dmRow.locator('[title="1 unread"]')).toBeVisible();

    await dmRow.click({ button: "right" });
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "Mark as read" })).toBeVisible();
    await menu.getByRole("menuitem", { name: "Mark as read" }).click();
    await expect(dmRow.locator('[title="1 unread"]')).toHaveCount(0);

    // second unread chat is cleared by "Mark all as read" in Workspace tools
    const groupRow = sidebar.getByRole("button", { name: /^Unread group/ });
    await expect(groupRow).toBeVisible();
    await senderPage.goto("/c/" + group.id, { waitUntil: "domcontentloaded" });
    await senderPage.getByRole("textbox", { name: "Write a message" }).fill("Group unread ping");
    await senderPage.getByRole("textbox", { name: "Write a message" }).press("Enter");
    await expect(thread(senderPage).getByText("Group unread ping", { exact: true })).toBeVisible();
    await expect(groupRow.locator('[title="1 unread"]')).toBeVisible();

    await page.getByRole("button", { name: "Open account menu" }).click();
    await page.getByRole("group", { name: "Account actions" }).getByRole("button", { name: "Workspace tools" }).click();
    const tools = page.getByRole("group", { name: "Workspace tools" });
    await expect(tools.getByRole("button", { name: "Mark all as read" })).toBeVisible();
    await tools.getByRole("button", { name: "Mark all as read" }).click();
    await expect(page.getByRole("status").filter({ hasText: "All conversations marked as read" })).toBeVisible();
    await expect(groupRow.locator('[title="1 unread"]')).toHaveCount(0);
    await expect(dmRow.locator('[title="1 unread"]')).toHaveCount(0);
  } finally {
    ownerSocket?.close();
    senderSocket?.close();
    await Promise.all([owner.close(), sender.close()]);
  }
});
