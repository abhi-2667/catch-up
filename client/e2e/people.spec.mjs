import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { prisma } from "../../server/src/prisma.js";

function account(prefix) {
  const username = `${prefix}_${randomUUID().slice(0, 8)}`;
  return { username, email: `${username}@example.test`, password: `test-${randomUUID()}` };
}

async function register(context, baseURL, user, isPrivate = false) {
  await expect(await context.request.post("/api/auth/signup", { headers: { Origin: baseURL }, data: user })).toBeOK();
  if (isPrivate) {
    await expect(await context.request.patch("/api/auth/me", {
      headers: { Origin: baseURL },
      data: { isPrivate: true },
    })).toBeOK();
  }
}

async function findPeople(page) {
  await page.getByRole("main").getByRole("button", { name: /^(Find by @username|New chat – find by @username)$/ }).click();
  return page.getByRole("dialog", { name: "New chat" });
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

test("people search retries an outage, reaches message requests, and supports mobile replies", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const sender = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const recipient = await browser.newContext({
    baseURL, serviceWorkers: "block", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  });
  try {
    const a = account("avery");
    const b = account("morgan");
    await register(sender, baseURL, a);
    await register(recipient, baseURL, b);
    const from = await sender.newPage();
    const to = await recipient.newPage();
    await Promise.all([from.goto("/"), to.goto("/")]);
    const dialog = await findPeople(from);
    let shouldFail = true;
    await from.route("**/api/users/search?*", async (route) => {
      if (!shouldFail) return route.continue();
      shouldFail = false;
      await route.fulfill({ status: 503, json: { error: "People search is temporarily unavailable." } });
    });

    await dialog.getByRole("textbox", { name: "Find people" }).fill(`@${b.username.toUpperCase()}`);
    await expect(dialog.getByRole("alert")).toHaveText("People search is temporarily unavailable.");
    await expect(dialog.getByText("No matching profiles")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Retry" }).click();
    await dialog.getByRole("button", { name: `Message @${b.username}` }).click();
    const direct = from.getByRole("complementary", { name: "Direct message overview" });
    await expect(direct.getByText("@" + b.username)).toBeVisible();
    await expect(from.getByPlaceholder("Private message to @" + b.username)).toBeVisible();
    await direct.getByRole("button", { name: new RegExp("@" + b.username) }).click();
    const profile = from.getByRole("dialog", { name: "Profile of " + b.username });
    await expect(profile).toBeVisible();
    await profile.getByRole("button", { name: "Close", exact: true }).click();

    await send(from, "Hi Morgan, are you free Saturday?");

    await to.getByRole("button", { name: new RegExp(a.username) }).click();
    await expect(to.getByText("Message request", { exact: true })).toBeVisible();
    await expect(thread(to).getByText("Hi Morgan, are you free Saturday?")).toHaveCount(1);
    await expect(thread(to).getByRole("button", { name: "Reply", exact: true })).toHaveCount(0);
    await to.getByRole("button", { name: "Accept", exact: true }).click();
    await thread(to).getByRole("button", { name: "Add reaction", exact: true }).click();
    const mobilePicker = to.getByRole("dialog", { name: "Add a reaction" });
    await expect(mobilePicker).toBeInViewport({ ratio: 1 });
    await mobilePicker.getByRole("button", { name: "Thumbs up" }).click();
    const thumbs = thread(to).getByRole("button", { name: "Thumbs up reaction, 1" });
    await expect(thumbs).toHaveAttribute("aria-pressed", "true");
    const path = new URL(to.url()).pathname.replace("/c/", "/api/messages/");
    const history = await (await recipient.request.get(path)).json();
    const replay = await recipient.request.put("/api/messages/" + history.messages[0].id + "/reactions", {
      headers: { Origin: baseURL }, data: { emoji: "👍", active: true },
    });
    await expect(replay).toBeOK();
    expect((await replay.json()).reactions).toHaveLength(1);
    await expect(thread(from).getByRole("button", { name: "Thumbs up reaction, 1" })).toBeVisible();
    const desktopReaction = thread(from).getByRole("button", { name: "Add reaction", exact: true });
    await expect(desktopReaction).toBeVisible();
    await thread(from).getByText("Hi Morgan, are you free Saturday?", { exact: true }).hover();
    const desktopPicker = from.getByRole("dialog", { name: "Add a reaction" });
    await expect(desktopPicker).toHaveCount(0);
    await desktopReaction.focus();
    await from.keyboard.press("Enter");
    await expect(desktopPicker.getByRole("button", { name: "Thumbs up" })).toBeFocused();
    await from.keyboard.press("Escape");
    await expect(desktopReaction).toBeFocused();
    await desktopReaction.click();
    await desktopPicker.getByRole("button", { name: "Heart" }).click();
    await expect(thread(to).getByRole("button", { name: "Heart reaction, 1" })).toBeVisible();
    await thread(to).getByRole("button", { name: "Who reacted" }).click();
    const who = to.getByRole("dialog", { name: "Who reacted" });
    await expect(who.getByText("@" + a.username, { exact: true })).toBeVisible();
    await expect(who.getByText("You", { exact: true })).toBeVisible();
    await who.getByRole("button", { name: "Close reactions" }).click();
    await thumbs.click();
    await expect(thumbs).toHaveCount(0);
    await expect(thread(from).getByRole("button", { name: "Thumbs up reaction, 1" })).toHaveCount(0);
    await thread(to).getByRole("button", { name: "Reply", exact: true }).click();
    await expect(to.getByText("Replying to " + a.username)).toBeVisible();
    await expect(to.getByRole("textbox", { name: "Write a message" })).toBeFocused();
    await send(to, "Yes, let’s meet at noon.");
    const reply = thread(from).getByRole("group", { name: "Message from " + b.username });
    await expect(reply.getByText("Yes, let’s meet at noon.")).toHaveCount(1);
    await expect(reply.getByTitle("Jump to quoted message")).toContainText("Hi Morgan, are you free Saturday?");
    await from.getByRole("button", { name: "Options for " + b.username, exact: true }).click();
    await expect(from.getByRole("menuitem", { name: "Archive", exact: true })).toBeVisible();
    await expect(from.getByRole("menuitem", { name: "Delete conversation" })).toHaveCount(0);
    await from.keyboard.press("Escape");
    await direct.getByRole("button", { name: new RegExp("@" + b.username) }).click();
    await profile.getByRole("button", { name: "Block", exact: true }).click();
    await expect(profile.getByRole("button", { name: "Unblock", exact: true })).toBeVisible();
    await profile.getByRole("button", { name: "Close", exact: true }).click();
    for (const page of [from, to]) {
      await expect(page.getByText("Direct messages are unavailable in this conversation.")).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Write a message" })).toHaveCount(0);
    }
    await from.goto("/settings?tab=privacy");
    await from.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Privacy" }).click();
    await from.getByRole("button", { name: "Unblock", exact: true }).click();
    await expect(to.getByRole("textbox", { name: "Write a message" })).toBeVisible();
    await expect(thread(to).getByText("Yes, let’s meet at noon.", { exact: true })).toBeVisible();
    await to.getByRole("button", { name: "Back to conversations" }).click();
    await expect(to.getByRole("heading", { name: "Inbox" })).toBeVisible();
  } finally {
    await Promise.all([sender.close(), recipient.close()]);
  }
});

test("only exact handles resolve and shared links survive registration", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const owner = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const visitor = await browser.newContext({ baseURL, serviceWorkers: "block" });
  try {
    const hidden = account("private");
    const newcomer = account("newcomer");
    await register(owner, baseURL, hidden, true);
    const page = await visitor.newPage();
    const link = `${baseURL}/u/${hidden.username}`;
    await page.goto(link);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to Catch Up" })).toHaveCount(0);
    await page.getByLabel("Email address").fill(newcomer.email);
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
    await expect(page.getByLabel("Email address")).toHaveValue(newcomer.email);
    await page.getByRole("link", { name: "Return to sign in" }).click();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expect(page.getByLabel("Email address")).toHaveValue(newcomer.email);
    await page.getByRole("button", { name: "Create account" }).click();
    await page.getByLabel("Username").fill(newcomer.username);
    await page.getByLabel("Email address").fill(newcomer.email);
    await page.getByLabel("Password", { exact: true }).fill(newcomer.password);
    await page.getByRole("button", { name: "Create account" }).click();
    const profile = page.getByRole("dialog", { name: `Profile of ${hidden.username}` });
    await expect(profile).toBeVisible();
    await expect(page).toHaveURL(link);
    await profile.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page).toHaveURL(`${baseURL}/`);
    await expect(page.getByRole("main", { name: "Your inbox" }).getByRole("button", { name: /^(Find by @username|New chat – find by @username)$/ })).toBeVisible();

    const dialog = await findPeople(page);
    const input = dialog.getByRole("textbox", { name: "Find people" });
    await expect(dialog.getByText("Find someone you know")).toBeVisible();
    await expect(dialog.getByRole("list", { name: "People" })).toHaveCount(0);
    await input.fill(hidden.username.slice(0, -2));
    await expect(dialog.getByText("No matching profiles", { exact: true })).toBeVisible();
    await input.fill(hidden.username);
    await expect(dialog.getByRole("button", { name: "Message @" + hidden.username })).toBeVisible();
    await input.fill(link);
    await dialog.getByRole("button", { name: `View @${hidden.username}'s profile` }).click();
    await expect(profile).toBeVisible();
    await profile.getByRole("button", { name: "Message", exact: true }).click();
    await send(page, "I found you using the link you shared.");
  } finally {
    await Promise.all([owner.close(), visitor.close()]);
  }
});

test("group selection survives multiple searches and authorized members receive an attachment", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const [owner, member, other] = await Promise.all(
    [1, 2, 3].map(() => browser.newContext({ baseURL, serviceWorkers: "block" })),
  );
  try {
    const a = account("group_owner");
    const b = account("group_member");
    const c = account("group_other");
    await Promise.all([register(owner, baseURL, a), register(member, baseURL, b), register(other, baseURL, c)]);
    const page = await owner.newPage();
    const peer = await member.newPage();
    await Promise.all([page.goto("/"), peer.goto("/")]);
    await page.getByRole("button", { name: "New chat", exact: true }).click();
    await page.getByRole("menu", { name: "Start a conversation" }).getByRole("menuitem", { name: /New group/ }).click();
    const dialog = page.getByRole("dialog", { name: "New chat" });
    await expect(dialog.getByLabel("Group name")).toBeVisible();
    const search = dialog.getByRole("textbox", { name: "Find people" });
    await search.fill(b.username);
    await dialog.getByRole("button", { name: `Select @${b.username}` }).click();
    await search.fill(c.username);
    await dialog.getByRole("button", { name: `Select @${c.username}` }).click();
    await expect(dialog.getByRole("list", { name: "Selected people" }).getByRole("button")).toHaveCount(2);
    await dialog.getByRole("button", { name: "Remove @" + c.username }).click();
    await dialog.getByLabel("Group name").fill("Weekend planning");
    await dialog.getByRole("button", { name: "Create group" }).click();
    await expect(page.getByRole("heading", { name: "Weekend planning", exact: true })).toBeVisible();
    const groupOverview = page.getByRole("complementary", { name: "Group overview" });
    await expect(groupOverview.getByText("@" + b.username)).toBeVisible();
    await expect(page.getByPlaceholder("Message everyone in Weekend planning")).toBeVisible();
    await peer.getByRole("region", { name: "Recent conversations" }).getByRole("button", { name: /^Weekend planning/ }).click();

    await page.getByRole("button", { name: "Toggle conversation info" }).click();
    await page.getByRole("button", { name: "Add by @username" }).click();
    const invite = page.getByRole("dialog", { name: "Add people" });
    await expect(invite.getByText("Find someone you know")).toBeVisible();
    const inviteInput = invite.getByRole("textbox", { name: "Find people" });
    await inviteInput.fill(b.username);
    await expect(invite.getByText("They’re already in this group.")).toBeVisible();
    await inviteInput.fill(c.username);
    await invite.getByRole("button", { name: "Select @" + c.username }).click();
    await invite.getByRole("button", { name: "Add selected people" }).click();
    await expect(invite).toHaveCount(0);
    const groups = await other.request.get("/api/channels");
    expect((await groups.json()).channels.some((channel) => channel.name === "Weekend planning")).toBeTruthy();

    await page.locator('input[type="file"][accept]').setInputFiles({
      name: "plans.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Meet at noon."),
    });
    await page.getByRole("button", { name: "Send message" }).click();
    const messageActions = page.getByRole("dialog", { name: "Message actions" });
    await thread(page).getByRole("button", { name: "Message options" }).click();
    await messageActions.getByRole("button", { name: "Mark as decision", exact: true }).click();
    await expect(groupOverview.getByRole("button", { name: /Latest decision.*plans.txt/ })).toBeVisible();
    await expect(thread(peer).getByText("Group decision", { exact: true })).toBeVisible();
    const groupId = new URL(page.url()).pathname.split("/").at(-1);
    await expect(await other.request.get(`/api/messages/${groupId}/decisions`)).toBeOK();
    await peer.getByRole("button", { name: "Toggle conversation info" }).click();
    await peer.getByRole("dialog", { name: "Conversation info" }).getByRole("button", { name: "Group decisions" }).click();
    const summary = peer.getByRole("dialog", { name: "Group decisions" });
    await expect(summary.getByText("plans.txt", { exact: true })).toBeVisible();
    const messages = await (await member.request.get(`/api/messages/${groupId}`)).json();
    const messageId = messages.messages.find(({ attachment }) => attachment?.name === "plans.txt").id;
    const removeByPeer = await member.request.put(`/api/messages/${messageId}/decision`, {
      headers: { Origin: baseURL }, data: { marked: false },
    });
    expect(removeByPeer.status()).toBe(403);
    await summary.getByRole("button", { name: "Jump to message" }).click();
    await expect(thread(peer).getByText("plans.txt", { exact: true })).toBeVisible();
    await thread(page).getByRole("button", { name: "Message options" }).click();
    await messageActions.getByRole("button", { name: "Pin message", exact: true }).click();
    const pinned = peer.getByRole("button", { name: /Pinned message.*plans.txt/ });
    await expect(pinned).toBeVisible();
    await pinned.click();
    await expect(thread(peer).getByText("plans.txt", { exact: true })).toBeVisible();
    await expect(thread(peer).getByRole("button", { name: "View " + a.username + " profile" })).toBeVisible();
    await page.getByRole("button", { name: "Options for Weekend planning" }).click();
    await expect(page.getByRole("menuitem", { name: "Mute notifications" })).toBeVisible();
    await page.keyboard.press("Escape");
    const download = await thread(peer).getByRole("link", { name: /plans\.txt/ }).getAttribute("href");
    expect(download).toMatch(/^\/uploads\//);
    await expect(await member.request.get(download)).toBeOK();
    const guest = await browser.newContext({ baseURL });
    try {
      expect((await guest.request.get(download)).status()).toBe(401);
      expect((await guest.request.get(`/api/messages/${groupId}/decisions`)).status()).toBe(401);
    } finally {
      await guest.close();
    }

    await page.locator('input[type="file"][accept]').setInputFiles({
      name: "planning-photo.png",
      mimeType: "image/png",
      buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1sAAAAASUVORK5CYII=", "base64"),
    });
    await page.getByRole("button", { name: "Send message" }).click();
    await peer.setViewportSize({ width: 390, height: 844 });
    for (const screen of [page, peer]) {
      const photo = thread(screen).getByRole("button", { name: "View image: planning-photo.png", exact: true });
      await expect(photo).toHaveCSS("cursor", "pointer");
      await photo.click();
      const viewer = screen.getByRole("dialog", { name: "planning-photo.png", exact: true });
      const fullImage = viewer.getByRole("img");
      await expect(fullImage).toBeVisible();
      await expect(fullImage).toHaveJSProperty("naturalWidth", 1);
      await expect(viewer.getByRole("button", { name: "Close image" })).toBeFocused();
      if (screen === page) {
        const downloaded = screen.waitForEvent("download");
        await viewer.getByRole("link", { name: "Download image" }).click();
        const imageDownload = await downloaded;
        expect(imageDownload.suggestedFilename()).toBe("planning-photo.png");
        expect(await imageDownload.failure()).toBeNull();
        const downloadedBytes = await readFile(await imageDownload.path());
        expect(downloadedBytes).toEqual(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1sAAAAASUVORK5CYII=", "base64"));
        await screen.keyboard.press("Escape");
      } else {
        await viewer.getByRole("button", { name: "Close image" }).click();
      }
      await expect(viewer).toHaveCount(0);
      await expect(photo).toBeFocused();
    }
  } finally {
    // Finalize each context's trace/download files before closing the next.
    for (const context of [owner, member, other]) await context.close();
  }
});

test("switching chats during an attachment upload keeps the send in its original chat", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, serviceWorkers: "block", viewport: { width: 1280, height: 800 } });
  let finishUpload;
  const holdUpload = new Promise((resolve) => { finishUpload = resolve; });
  try {
    const teammate = await browser.newContext({ baseURL });
    const accountB = account("upload_peer");
    try {
      await Promise.all([register(context, baseURL, account("upload_owner")), register(teammate, baseURL, accountB)]);
    } finally {
      await teammate.close();
    }
    const profile = await context.request.get("/api/users/@" + accountB.username + "/profile");
    const { user } = await profile.json();
    async function createGroup(name) {
      const response = await context.request.post("/api/channels/group", {
        headers: { Origin: baseURL }, data: { name, memberIds: [user.id] },
      });
      await expect(response).toBeOK();
      return (await response.json()).channel;
    }
    const first = await createGroup("Upload draft room");
    await createGroup("Second draft room");
    const page = await context.newPage();
    await page.route("**/api/uploads", async (route) => {
      const uploaded = await route.fetch();
      await holdUpload;
      await route.fulfill({ response: uploaded }).catch(() => {});
    });
    await page.goto("/c/" + first.id);
    const input = page.getByRole("textbox", { name: "Write a message" });
    await input.fill("Original caption");
    await page.locator('input[type="file"][accept]').setInputFiles({
      name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("Draft attachment."),
    });
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(thread(page).getByText("Queued", { exact: true })).toBeVisible();
    await expect(input).toHaveValue("");

    await page.getByRole("button", { name: /^Second draft room/ }).click();
    await expect(input).toHaveAttribute("placeholder", "Message everyone in Second draft room");
    await input.fill("A different draft");
    await expect(input).toHaveValue("A different draft");
    finishUpload();
    await page.getByRole("button", { name: /^Upload draft room/ }).click();
    await expect(thread(page).getByText("Original caption", { exact: true })).toHaveCount(1);
    await expect(thread(page).getByRole("link", { name: /draft\.txt/ })).toBeVisible();
    await expect(input).toHaveValue("");
    await page.getByRole("button", { name: /^Second draft room/ }).click();
    await expect(input).toHaveValue("A different draft");
  } finally {
    finishUpload();
    await context.close();
  }
});

test("the landing page links to signup and shows each real loading stage", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const user = account("landing_visitor");
  const guest = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const signin = await browser.newContext({ baseURL, serviceWorkers: "block" });
  try {
    const page = await guest.newPage();
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Group chat that keeps work moving." })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Create account", exact: true })).toBeInViewport({ ratio: 1 });
    const preview = page.getByRole("img", { name: /Catch Up workspace/ });
    const workspace = page.getByRole("group", { name: "Workspace view" });
    await expect(preview).toBeVisible();
    await expect(preview).toHaveAttribute("data-view", "overview");
    await expect(page.getByRole("link", { name: "Try the demo" })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "How it works" })).toHaveCount(0);
    await expect(page.getByRole("contentinfo").getByRole("link", { name: "Source code" })).toHaveAttribute("href", "https://github.com/abhi-2667/catch-up");
    await expect(workspace.getByRole("button", { name: "Inbox" })).toHaveAttribute("aria-pressed", "true");
    await workspace.getByRole("button", { name: "Reading spot" }).click();
    await expect(workspace.getByRole("button", { name: "Reading spot" })).toHaveAttribute("aria-pressed", "true");
    await expect(preview).toHaveAttribute("data-view", "reading");
    await expect(page.getByText(/Resume reading takes you to the message/)).toBeVisible();
    await workspace.getByRole("button", { name: "Group decisions" }).click();
    await expect(workspace.getByRole("button", { name: "Group decisions" })).toHaveAttribute("aria-pressed", "true");
    await expect(preview).toHaveAttribute("data-view", "decisions");
    await expect(page.getByText(/owner records an outcome/)).toBeVisible();
    await workspace.getByRole("button", { name: "Contact lead" }).click();
    await expect(preview).toHaveAttribute("data-view", "lead");
    await expect(page.getByText(/start a private direct conversation/)).toBeVisible();
    await workspace.getByRole("button", { name: "Follow-ups" }).click();
    await expect(preview).toHaveAttribute("data-view", "followups");
    await expect(page.getByText(/personal reminder stays private/)).toBeVisible();
    await workspace.getByRole("button", { name: "Inbox" }).click();
    await expect(preview).toHaveAttribute("data-view", "overview");
    await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Create account", exact: true }).click();
    await expect(page).toHaveURL(/\/signup$/);
    await page.getByLabel("Username").fill(user.username);
    await page.getByLabel("Email address").fill(user.email);
    await page.getByLabel("Password", { exact: true }).fill(user.password);
    let releaseSignup;
    const signupPending = new Promise((resolve) => { releaseSignup = resolve; });
    let releaseInbox;
    const inboxPending = new Promise((resolve) => { releaseInbox = resolve; });
    await page.route("**/api/auth/signup", async (route) => { await signupPending; await route.continue(); });
    await page.route("**/api/channels?limit=*", async (route) => { await inboxPending; await route.continue(); });

    await page.getByRole("button", { name: "Create account", exact: true }).click();
    await expect(page.getByRole("button", { name: "Creating your account…" })).toBeDisabled();
    releaseSignup();
    const mobileList = page.getByRole("list", { name: "Conversations", exact: true });
    try {
      await expect(page).toHaveURL(baseURL + "/");
      await expect(page.getByRole("heading", { name: "Inbox", exact: true })).toBeVisible();
      await expect(mobileList).toHaveAttribute("aria-busy", "true");
      await expect(mobileList.locator(".inbox-row-skeleton")).toBeVisible();
      await expect(page.getByRole("button", { name: "New chat" })).toBeEnabled();
    } finally {
      releaseInbox();
    }
    await expect(page.getByRole("heading", { name: "Inbox", exact: true })).toBeVisible();
    await expect(mobileList).toHaveAttribute("aria-busy", "false");
    await page.getByRole("button", { name: "Open account menu" }).click();
    const accountMenu = page.getByRole("group", { name: "Account actions" });
    await expect(accountMenu.getByRole("button")).toHaveCount(4);
    await accountMenu.getByRole("button", { name: "Workspace tools" }).click();
    const tools = page.getByRole("group", { name: "Workspace tools" });
    await expect(tools.getByRole("button", { name: "Catch up" })).toBeVisible();
    await tools.getByRole("button", { name: "Back to account menu" }).click();
    await expect(accountMenu).toBeVisible();
    await accountMenu.getByRole("button", { name: "Workspace tools" }).click();
    await tools.getByRole("button", { name: "Archived conversations" }).click();
    await expect(page.getByRole("combobox", { name: "Filter conversations" })).toHaveValue("archived");
    await expect(mobileList.getByText("Nothing archived")).toBeVisible();
    await page.getByRole("combobox", { name: "Filter conversations" }).selectOption("all");

    const loginPage = await signin.newPage();
    await loginPage.goto("/");
    await loginPage.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Sign in" }).click();
    await expect(loginPage).toHaveURL(/\/signin$/);
    await loginPage.getByLabel("Email address").fill(user.email);
    await loginPage.getByLabel("Password", { exact: true }).fill(user.password);
    let releaseLogin;
    const loginPending = new Promise((resolve) => { releaseLogin = resolve; });
    let failInbox = true;
    let releaseLoginInbox;
    const loginInboxPending = new Promise((resolve) => { releaseLoginInbox = resolve; });
    await loginPage.route("**/api/auth/login", async (route) => { await loginPending; await route.continue(); });
    await loginPage.route("**/api/channels?limit=*", async (route) => {
      const fail = failInbox;
      await loginInboxPending;
      if (fail) return route.fulfill({ status: 503, json: { error: "Temporarily unavailable" } });
      await route.continue();
    });
    await loginPage.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(loginPage.getByRole("button", { name: "Signing in…" })).toBeDisabled();
    releaseLogin();
    const overview = loginPage.getByRole("main", { name: "Your inbox" });
    try {
      await expect(loginPage).toHaveURL(baseURL + "/");
      await expect(loginPage.getByRole("heading", { name: "Your inbox" })).toBeVisible();
      await expect(loginPage.getByRole("list", { name: "Conversations", exact: true }).locator(".inbox-row-skeleton")).toBeVisible();
      await expect(overview.locator(".inbox-row-skeleton")).toBeVisible();
      await expect(overview.getByText("Start your first conversation:", { exact: false })).toHaveCount(0);
    } finally {
      releaseLoginInbox();
    }
    await expect(overview.getByText("Couldn’t refresh your conversations.")).toBeVisible();
    failInbox = false;
    await overview.getByRole("button", { name: "Retry" }).click();
    await expect(overview.getByText("Start your first conversation:", { exact: false })).toBeVisible();
  } finally {
    await Promise.all([guest.close(), signin.close()]);
  }
});

test("a failed session check offers a retry instead of losing the destination", async ({ page }) => {
  let fail = true;
  await page.route("**/api/auth/me", async (route) => {
    if (!fail) return route.continue();
    await route.fulfill({ status: 503, json: { error: "Temporarily unavailable" } });
  });
  await page.goto("/u/testprofile");
  await expect(page.getByRole("heading", { name: "Can’t connect right now" })).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "Retry connection" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page).toHaveURL(/\/u\/testprofile$/);
});

test("private follow-ups keep their dates and are searchable from the workspace", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const [owner, peer] = await Promise.all([1, 2].map(() => browser.newContext({
    baseURL, serviceWorkers: "block", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  })));
  try {
    const a = account("organizer");
    const b = account("teammate");
    await Promise.all([register(owner, baseURL, a), register(peer, baseURL, b)]);
    const profile = await owner.request.get("/api/users/@" + b.username + "/profile");
    const { user } = await profile.json();
    const created = await owner.request.post("/api/channels/group", {
      headers: { Origin: baseURL }, data: { name: "Project check-in", memberIds: [user.id] },
    });
    await expect(created).toBeOK();
    const { channel } = await created.json();
    const page = await owner.newPage();
    await page.goto("/c/" + channel.id, { waitUntil: "domcontentloaded" });
    await send(page, "Could you revise the introduction?");
    await page.getByRole("button", { name: "Message options", exact: true }).click();
    await page.getByRole("button", { name: "Save as follow-up", exact: true }).click();

    const notes = page.getByRole("dialog", { name: "Follow-ups" });
    await expect(notes.getByText("Linked message")).toBeVisible();
    await notes.getByLabel("What needs to happen next?").fill("Send the revised introduction Friday");
    const tomorrow = await page.evaluate(() => {
      const date = new Date();
      date.setDate(date.getDate() + 1);
      return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map((part) => String(part).padStart(2, "0")).join("-");
    });
    const compose = notes.getByRole("button", { name: "Save follow-up", exact: true }).locator("xpath=ancestor::form");
    await compose.getByRole("button", { name: /^Due date/ }).click();
    await compose.getByRole("button", { name: "Today", exact: true }).click();
    await compose.getByRole("button", { name: /^Reminder/ }).click();
    await compose.getByRole("button", { name: "In 1 hour", exact: true }).click();
    await notes.getByRole("button", { name: "Save follow-up", exact: true }).click();
    await expect(notes.getByRole("listitem").getByText("Send the revised introduction Friday", { exact: true })).toBeVisible();
    const { notes: [createdNote] } = await (await owner.request.get("/api/follow-ups?channelId=" + channel.id)).json();
    expect(Math.abs(Date.parse(createdNote.remindAt) - Date.now() - 3_600_000)).toBeLessThan(90_000);
    await notes.getByRole("button", { name: "Edit follow-up" }).click();
    const edit = notes.getByRole("button", { name: "Save changes", exact: true }).locator("xpath=ancestor::form");
    await edit.getByRole("button", { name: /^Reminder/ }).click();
    await edit.getByRole("button", { name: "Custom time", exact: true }).click();
    await edit.getByLabel("Reminder date").fill(tomorrow);
    await edit.getByLabel("Local time").fill("15:30");
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(notes.getByRole("button", { name: "Edit follow-up" })).toBeVisible();
    const { notes: [editedNote] } = await (await owner.request.get("/api/follow-ups?channelId=" + channel.id)).json();
    const expectedReminder = await page.evaluate((day) => new Date(day + "T15:30").toISOString(), tomorrow);
    expect(editedNote.remindAt).toBe(expectedReminder);
    const otherNotes = await peer.request.get("/api/follow-ups?channelId=" + channel.id);
    expect((await otherNotes.json()).notes).toEqual([]);
    expect((await (await peer.request.get("/api/follow-ups/reminders")).json()).notes).toEqual([]);
    await expect(await owner.request.patch("/api/follow-ups/" + editedNote.id, {
      headers: { Origin: baseURL }, data: { remindAt: new Date(Date.now() - 60_000).toISOString() },
    })).toBeOK();
    await page.reload();
    await expect(thread(page).getByText("Could you revise the introduction?")).toBeVisible();
    await page.getByRole("button", { name: "1 follow-up reminder", exact: true }).click();
    await expect(notes.getByText("Send the revised introduction Friday")).toBeVisible();

    await page.reload();
    await expect(thread(page).getByText("Could you revise the introduction?")).toBeVisible();
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: "Workspace search" });
    await palette.getByRole("button", { name: "Actions", exact: true }).click();
    const query = palette.getByRole("combobox", { name: "Search workspace" });
    const dueAction = palette.getByRole("option", { name: /Review due follow-ups/ });
    await expect(dueAction).toHaveAttribute("aria-selected", "true");
    await query.press("ArrowDown");
    await expect(palette.getByRole("option", { name: /Open settings/ })).toHaveAttribute("aria-selected", "true");
    await query.press("ArrowUp");
    await query.press("Enter");
    await expect(notes.getByText("Due today", { exact: true })).toBeVisible();
    await notes.getByRole("button", { name: "Move to tomorrow" }).click();
    await expect(notes.getByText("Nothing due today")).toBeVisible();
    await expect(notes.getByText("Nothing due today", { exact: true })).toBeVisible();
    await notes.getByRole("button", { name: "Close follow-ups" }).click();

    await page.keyboard.press("Control+k");
    await palette.getByRole("button", { name: "Follow-ups", exact: true }).click();
    await query.fill("Send the revised introduction");
    await expect(palette.getByRole("option", { name: /Send the revised introduction Friday/ })).toBeVisible();
    await query.press("Enter");
    await expect(notes.getByText("Send the revised introduction Friday")).toBeVisible();
    await notes.getByRole("button", { name: "Complete follow-up" }).click();
    await notes.getByRole("button", { name: /^Completed/ }).click();
    await expect(notes.getByText("Send the revised introduction Friday")).toBeVisible();
    await page.route(/\/api\/messages\/[^?]+\?.*around=/, (route) =>
      route.fulfill({ status: 503, json: { error: "Message history is temporarily unavailable." } }),
      { times: 1 });
    await notes.getByRole("button", { name: "Jump to message" }).click();
    await expect(page.getByText("Message history is temporarily unavailable.", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Conversation follow-ups" }).click();
    await notes.getByRole("button", { name: /^Completed/ }).click();
    await notes.getByRole("button", { name: "Jump to message" }).click();
    await expect(notes).toHaveCount(0);
    await expect(thread(page).getByText("Could you revise the introduction?")).toBeVisible();
    await expect(page.getByText("Follow-up saved · only you can see this", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Reopen", exact: true })).toBeVisible();

    await page.keyboard.press("Control+k");
    await palette.getByRole("button", { name: "Messages", exact: true }).click();
    await query.fill("revise the introduction");
    await expect(palette.getByRole("option", { name: /Could you revise the introduction/ })).toBeVisible();
    await query.press("Enter");
    await expect(thread(page).getByText("Could you revise the introduction?")).toBeVisible();

    await page.getByRole("button", { name: "Back to conversations" }).click();
    await page.getByRole("button", { name: "Follow-ups", exact: true }).click();
    await notes.getByRole("button", { name: /^Completed/ }).click();
    await expect(notes.getByText("Send the revised introduction Friday")).toBeVisible();

    await notes.getByRole("button", { name: "Close follow-ups" }).click();
    await page.goto("/settings");
    const settings = page.getByRole("navigation", { name: "Settings sections" });
    await expect(settings.getByRole("button", { name: "Security" })).toBeInViewport({ ratio: 1 });
    await settings.getByRole("button", { name: "Appearance" }).click();
    await page.getByRole("button", { name: "Light", exact: true }).click();
    await expect(page.getByRole("button", { name: "Light", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(page.getByRole("heading", { name: "Appearance", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Light", exact: true })).toHaveAttribute("aria-pressed", "true");
    await settings.getByRole("button", { name: "Notifications" }).click();
    await expect(page.getByRole("switch", { name: "Message sounds" })).toBeVisible();
    await settings.getByRole("button", { name: "Privacy" }).click();
    await expect(page.getByRole("heading", { name: "Privacy" })).toBeVisible();
    const privacy = page.getByRole("switch", { name: "Hide activity" });
    await privacy.click();
    await expect(privacy).toBeChecked();
    await page.reload();
    await settings.getByRole("button", { name: "Privacy" }).click();
    await expect(privacy).toBeChecked();
  } finally {
    await Promise.all([owner.close(), peer.close()]);
  }
});

test("hiding activity stays private when another device reconnects", async ({ browser, baseURL }) => {
  const [owner, peer] = await Promise.all([
    browser.newContext({ baseURL, serviceWorkers: "block" }),
    browser.newContext({ baseURL, serviceWorkers: "block" }),
  ]);
  try {
    const a = account("presence_owner");
    const b = account("presence_peer");
    const headers = { Origin: baseURL };
    await Promise.all([register(owner, baseURL, a), register(peer, baseURL, b)]);
    const { user } = await (await owner.request.get("/api/users/@" + b.username + "/profile")).json();
    const created = await owner.request.post("/api/channels/dm", { headers, data: { userId: user.id } });
    await expect(created).toBeOK();
    const { channel } = await created.json();
    const [from, to] = await Promise.all([owner.newPage(), peer.newPage()]);
    await from.goto("/c/" + channel.id);
    await send(from, "Privacy check");
    await to.goto("/c/" + channel.id);
    await to.getByRole("button", { name: "Accept", exact: true }).click();
    await expect(to.getByText("Direct message · Active now", { exact: true })).toBeVisible();

    await from.goto("/settings");
    await from.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Privacy" }).click();
    const hideActivity = from.getByRole("switch", { name: "Hide activity" });
    await hideActivity.click();
    await expect(hideActivity).toBeChecked();
    await expect(to.getByText("Direct message · Activity unavailable", { exact: true })).toBeVisible();

    const otherDevice = await owner.newPage();
    await otherDevice.goto("/c/" + channel.id);
    await expect(thread(otherDevice).getByText("Privacy check", { exact: true })).toBeVisible();
    await expect(to.getByText("Direct message · Activity unavailable", { exact: true })).toBeVisible();
    await to.reload();
    await expect(to.getByText("Direct message · Activity unavailable", { exact: true })).toBeVisible();

    await hideActivity.click();
    await expect(hideActivity).not.toBeChecked();
    await expect(to.getByText("Direct message · Active now", { exact: true })).toBeVisible();
    await otherDevice.close();
  } finally {
    await Promise.all([owner.close(), peer.close()]);
  }
});

test("a private reading spot survives reload and resumes the original message", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const owner = await browser.newContext({
    baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block",
  });
  const peer = await browser.newContext({ baseURL, serviceWorkers: "block" });
  try {
    const a = account("reading_owner"), b = account("reading_peer");
    await Promise.all([register(owner, baseURL, a), register(peer, baseURL, b)]);
    const target = await owner.request.get("/api/users/@" + b.username + "/profile");
    const { user } = await target.json();
    const created = await owner.request.post("/api/channels/group", {
      headers: { Origin: baseURL }, data: { name: "Reading practice", memberIds: [user.id] },
    });
    await expect(created).toBeOK();
    const { channel } = await created.json();
    const page = await owner.newPage();
    await page.goto("/c/" + channel.id, { waitUntil: "domcontentloaded" });
    await send(page, "Read through the first section");
    await thread(page).getByRole("button", { name: "Message options" }).click();
    await page.getByRole("dialog", { name: "Message actions" }).getByRole("button", { name: "Save reading spot" }).click();
    await expect(thread(page).getByText("Your reading spot")).toBeVisible();
    await send(page, "The last section includes the action items");
    await expect(page.getByRole("button", { name: /Resume reading.*1 message after/ })).toBeVisible();
    const peerChannels = await (await peer.request.get("/api/channels")).json();
    expect(peerChannels.channels.find((item) => item.id === channel.id)?.readingPoint).toBeNull();

    await page.getByRole("button", { name: "Back to conversations" }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    const queue = page.getByRole("region", { name: "Resume reading" });
    await expect(queue.getByText("1 message after", { exact: true })).toBeVisible();
    await queue.getByRole("button", { name: /Reading practice/ }).click();
    await expect(thread(page).getByText("Read through the first section")).toBeInViewport();
    await page.getByRole("button", { name: "Clear reading spot" }).click();
    await expect(page.getByRole("button", { name: /Resume reading.*1 message after/ })).toHaveCount(0);
  } finally {
    await Promise.all([owner.close(), peer.close()]);
  }
});

test("large inbox pages retry, search older chats, and open paged-out links", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const owner = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const outsider = await browser.newContext({ baseURL, serviceWorkers: "block" });
  try {
    await Promise.all([register(owner, baseURL, account("paged_owner")), register(outsider, baseURL, account("paged_outside"))]);
    const headers = { Origin: baseURL };
    const created = [];
    for (const name of ["Deep linked project", "Searchable older project", "Oldest remaining project",
      ...Array.from({ length: 29 }, (_, index) => "Recent project " + String(index + 1).padStart(2, "0"))]) {
      const response = await owner.request.post("/api/channels/group", { headers, data: { name, memberIds: [] } });
      await expect(response).toBeOK();
      created.push((await response.json()).channel);
    }
    const [linked] = created;

    const first = await (await owner.request.get("/api/channels?limit=25")).json();
    expect(first.channels).toHaveLength(25);
    expect(first.channels.map(({ name }) => name)).not.toContain(linked.name);
    const second = await (await owner.request.get("/api/channels?limit=25&cursor=" + encodeURIComponent(first.nextCursor))).json();
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.channels, ...second.channels].map(({ id }) => id)).size).toBe(32);
    expect((await owner.request.get("/api/channels?limit=25&cursor=bad")).status()).toBe(400);
    expect((await outsider.request.get("/api/channels/" + linked.id)).status()).toBe(404);
    const archived = created[3];
    await expect(await owner.request.patch("/api/channels/" + archived.id, { headers, data: { archived: true } })).toBeOK();

    const page = await owner.newPage();
    await page.route("**/api/channels/" + linked.id,
      (route) => route.fulfill({ status: 503, json: { error: "Temporary failure" } }), { times: 1 });
    await page.goto("/c/" + linked.id);
    await page.getByRole("button", { name: "Retry conversation" }).click();
    await expect(page.getByRole("heading", { name: linked.name, exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Show inbox" }).click();

    const sidebar = page.getByRole("complementary", { name: "Inbox" });
    await sidebar.getByRole("combobox", { name: "Filter conversations" }).selectOption("archived");
    await expect(sidebar.getByRole("button", { name: new RegExp(archived.name) }).first()).toBeVisible();
    await sidebar.getByRole("combobox", { name: "Filter conversations" }).selectOption("all");
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: "Workspace search" });
    await palette.getByRole("combobox").fill("Searchable older project");
    await expect(palette.getByRole("option", { name: /Searchable older project/ })).toBeVisible();
    await page.keyboard.press("Escape");
    const search = sidebar.getByRole("textbox", { name: "Search conversations and messages" });
    await search.fill("Searchable older project");
    await expect(sidebar.getByRole("button", { name: /Searchable older project/ }).first()).toBeVisible();
    await sidebar.getByRole("button", { name: "Clear search" }).click();
    await expect(sidebar.getByRole("button", { name: /Oldest remaining project/ })).toHaveCount(0);

    await page.route(/\/api\/channels\?[^#]*cursor=/,
      (route) => route.fulfill({ status: 503, json: { error: "Temporary failure" } }), { times: 1 });
    await sidebar.getByRole("button", { name: "Load older chats" }).click();
    await expect(sidebar.getByText("Couldn’t load more chats.")).toBeVisible();
    await sidebar.getByRole("button", { name: "Retry", exact: true }).click();
    const older = sidebar.getByRole("button", { name: /Oldest remaining project/ }).first();
    await expect(older).toBeVisible();
    await older.click();
    await expect(page.getByRole("heading", { name: "Oldest remaining project", exact: true })).toBeVisible();
    await expect(sidebar.getByRole("button", { name: "Load older chats" })).toHaveCount(0);
  } finally {
    await Promise.all([owner.close(), outsider.close()]);
  }
});

test("inbox overview shows live unread chats, private follow-ups and assigned deadlines", async ({ browser, baseURL }) => {
  const [sender, recipient] = await Promise.all([
    browser.newContext({ baseURL, serviceWorkers: "block" }),
    browser.newContext({ baseURL, serviceWorkers: "block" }),
  ]);
  try {
    const a = account("overview_sender"), b = account("overview_reader");
    await Promise.all([register(sender, baseURL, a), register(recipient, baseURL, b)]);
    const { user: member } = await (await sender.request.get("/api/users/@" + b.username + "/profile")).json();
    const headers = { Origin: baseURL };
    const response = await sender.request.post("/api/channels/group", { headers, data: { name: "Overview planning", memberIds: [member.id] } });
    await expect(response).toBeOK();
    const { channel } = await response.json();
    const [from, to] = await Promise.all([sender.newPage(), recipient.newPage()]);
    await Promise.all([from.goto("/c/" + channel.id), to.goto("/")]);
    const main = to.getByRole("main", { name: "Your inbox" });
    const unread = main.getByRole("region", { name: "Unread chats" });
    await expect(unread.getByText("You're all caught up.", { exact: false })).toBeVisible();
    await send(from, "Approve the project proposal");
    await expect(unread.getByRole("button", { name: /Overview planning.*1 unread message/ })).toBeVisible();
    const { messages } = await (await sender.request.get("/api/messages/" + channel.id)).json();
    const message = messages.find((item) => item.content === "Approve the project proposal");
    await expect(await sender.request.put(`/api/messages/${message.id}/decision`, { headers, data: { marked: true } })).toBeOK();
    const dueOn = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await expect(await sender.request.put(`/api/messages/${message.id}/decision-task`, { headers, data: { ownerId: member.id, dueOn } })).toBeOK();
    const deadlines = main.getByRole("region", { name: "Upcoming deadlines" });
    await expect(deadlines.getByRole("button", { name: /Approve the project proposal/ })).toBeVisible();
    await expect(await recipient.request.post("/api/follow-ups", { headers, data: { id: randomUUID(), channelId: channel.id, body: "Ask a private question" } })).toBeOK();
    await main.getByRole("button", { name: "Refresh inbox overview" }).click();
    const pending = main.getByRole("region", { name: "Pending follow-ups" });
    await expect(pending.getByRole("button", { name: /Ask a private question/ })).toBeVisible();
    await unread.getByRole("button", { name: /Overview planning.*1 unread message/ }).click();
    await expect(thread(to).getByText("Approve the project proposal", { exact: true })).toBeVisible();
  } finally {
    await Promise.all([sender.close(), recipient.close()]);
  }
});

test("group report panel updates live, confirms deletion, and dismisses reports", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const admin = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const reporter = await browser.newContext({ baseURL, serviceWorkers: "block" });
  try {
    const a = account("report_lead");
    const b = account("report_member");
    await Promise.all([register(admin, baseURL, a), register(reporter, baseURL, b)]);
    const { user: member } = await (await admin.request.get("/api/users/@" + b.username + "/profile")).json();
    const created = await admin.request.post("/api/channels/group", {
      headers: { Origin: baseURL }, data: { name: "Report room", memberIds: [member.id] },
    });
    await expect(created).toBeOK();
    const { channel } = await created.json();
    const [leadPage, reporterPage] = await Promise.all([admin.newPage(), reporter.newPage()]);
    await Promise.all([leadPage.goto("/c/" + channel.id), reporterPage.goto("/c/" + channel.id)]);
    await expect(leadPage.getByRole("textbox", { name: "Write a message" })).toBeEnabled();
    await expect(reporterPage.getByRole("textbox", { name: "Write a message" })).toBeEnabled();

    const reportMessage = async (targetText, reason, details) => {
      const target = thread(reporterPage).getByRole("group", { name: "Message from " + a.username })
        .filter({ hasText: targetText });
      await target.getByRole("button", { name: "Message options" }).click();
      await reporterPage.getByRole("dialog", { name: "Message actions" }).getByRole("button", { name: "Report message" }).click();
      const dialog = reporterPage.getByRole("dialog", { name: "Report message", exact: true });
      await expect(dialog.getByText("This report goes to the admins of Report room and site moderators for review.")).toBeVisible();
      await dialog.getByRole("radio", { name: reason }).check();
      if (details) await dialog.getByLabel("Additional details (optional)").fill(details);
      await dialog.getByRole("button", { name: "Submit report" }).click();
      await expect(dialog).toHaveCount(0);
    };

    await send(leadPage, "Review the launch plan");
    await expect(thread(reporterPage).getByText("Review the launch plan", { exact: true })).toBeVisible();

    await leadPage.getByRole("button", { name: "Toggle conversation info" }).click();
    const panel = leadPage.getByRole("dialog", { name: "Conversation info" });
    await expect(panel.getByText("Nothing has been reported here.")).toBeVisible();

    await reportMessage("Review the launch plan", "Harassment or abuse", "Live report reason");
    await expect(panel.getByText("Review the launch plan", { exact: true })).toBeVisible();
    await expect(panel.getByText("Harassment or abuse — Live report reason", { exact: true })).toBeVisible();
    await expect(panel.getByText(`from ${a.username} · by ${b.username}`)).toBeVisible();

    await panel.getByRole("button", { name: "Delete message", exact: true }).click();
    const confirm = leadPage.getByRole("alertdialog", { name: "Delete the reported message?" });
    await confirm.getByRole("button", { name: "Delete message", exact: true }).click();
    await expect(panel.getByText("Nothing has been reported here.")).toBeVisible();
    await expect(panel.getByText("Live report reason", { exact: false })).toHaveCount(0);
    for (const screen of [leadPage, reporterPage]) {
      await expect(thread(screen).getByText("Message deleted", { exact: true })).toBeVisible();
    }

    await send(leadPage, "Keep this message");
    await expect(thread(reporterPage).getByText("Keep this message", { exact: true })).toBeVisible();
    await reportMessage("Keep this message", "Spam or scam");
    await expect(panel.getByText("Keep this message", { exact: true })).toBeVisible();
    await expect(panel.getByText("Spam or scam", { exact: true })).toBeVisible();
    await panel.getByRole("button", { name: "Dismiss", exact: true }).click();
    await expect(panel.getByText("Nothing has been reported here.")).toBeVisible();
    await expect(panel.getByText("Spam or scam", { exact: true })).toHaveCount(0);
    await expect(thread(leadPage).getByText("Keep this message", { exact: true })).toBeVisible();
    await expect(thread(reporterPage).getByText("Keep this message", { exact: true })).toBeVisible();
  } finally {
    await Promise.all([admin.close(), reporter.close()]);
  }
});

test("decision completion requires an outcome and reopens reliably for the assignee", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const organizer = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const assignee = await browser.newContext({ baseURL, serviceWorkers: "block" });
  try {
    const a = account("decision_lead");
    const b = account("decision_owner");
    await Promise.all([register(organizer, baseURL, a), register(assignee, baseURL, b)]);
    const { user: member } = await (await organizer.request.get("/api/users/@" + b.username + "/profile")).json();
    const created = await organizer.request.post("/api/channels/group", {
      headers: { Origin: baseURL }, data: { name: "Decision room", memberIds: [member.id] },
    });
    await expect(created).toBeOK();
    const { channel } = await created.json();
    const [leadPage, ownerPage] = await Promise.all([organizer.newPage(), assignee.newPage()]);
    await Promise.all([leadPage.goto("/c/" + channel.id), ownerPage.goto("/c/" + channel.id)]);
    await expect(leadPage.getByRole("textbox", { name: "Write a message" })).toBeEnabled();
    await expect(ownerPage.getByRole("textbox", { name: "Write a message" })).toBeEnabled();

    await send(leadPage, "Publish release notes");
    await expect(thread(ownerPage).getByText("Publish release notes", { exact: true })).toBeVisible();

    const leadBubble = thread(leadPage).getByRole("group", { name: "Message from " + a.username })
      .filter({ hasText: "Publish release notes" });
    await leadBubble.getByRole("button", { name: "Message options" }).click();
    await leadPage.getByRole("dialog", { name: "Message actions" }).getByRole("button", { name: "Mark as decision", exact: true }).click();

    await leadPage.getByRole("complementary", { name: "Group overview" }).getByRole("button", { name: "Group decisions" }).click();
    const leadDecisions = leadPage.getByRole("dialog", { name: "Group decisions" });
    await leadDecisions.getByRole("button", { name: "Assign owner and deadline" }).click();
    await leadDecisions.getByRole("combobox", { name: "Owner", exact: true }).selectOption(member.id);
    await leadDecisions.getByRole("button", { name: "Tomorrow", exact: true }).click();
    await leadDecisions.getByRole("button", { name: "Save assignment" }).click();
    await expect(leadDecisions.getByText(new RegExp("@" + b.username + " · Due"))).toBeVisible();
    await leadDecisions.getByRole("button", { name: "Close group decisions" }).click();

    await expect(thread(ownerPage).getByText("Decision needed", { exact: true })).toBeVisible();
    await ownerPage.getByRole("button", { name: "Toggle conversation info" }).click();
    const ownerInfo = ownerPage.getByRole("dialog", { name: "Conversation info" });
    await ownerInfo.getByRole("button", { name: "Group decisions" }).click();
    const ownerDecisions = ownerPage.getByRole("dialog", { name: "Group decisions" });
    await ownerDecisions.getByRole("button", { name: "Decide", exact: true }).click();
    const publish = ownerDecisions.getByRole("button", { name: "Publish decision" });
    await expect(publish).toBeDisabled();
    await ownerDecisions.getByLabel("Decision outcome").fill("Published Friday morning.");
    await expect(publish).toBeEnabled();
    await publish.click();
    await expect(ownerDecisions.getByText("Outcome shared with the group", { exact: true })).toBeVisible();
    await expect(ownerDecisions.getByText("Published Friday morning.", { exact: true })).toBeVisible();
    await expect(ownerDecisions.getByRole("button", { name: "Reopen decision" })).toBeVisible();

    await leadPage.getByRole("complementary", { name: "Group overview" }).getByRole("button", { name: "Group decisions" }).click();
    await expect(leadDecisions.getByText(/Completed/)).toBeVisible();
    await expect(leadDecisions.getByText("Published Friday morning.", { exact: true })).toBeVisible();

    await ownerDecisions.getByRole("button", { name: "Reopen decision" }).click();
    await expect(ownerDecisions.getByText("Outcome shared with the group", { exact: true })).toHaveCount(0);
    await expect(ownerDecisions.getByRole("button", { name: "Decide", exact: true })).toBeVisible();
    await expect(leadDecisions.getByText("Outcome shared with the group", { exact: true })).toHaveCount(0);
    await expect(leadDecisions.getByText(/Completed/)).toHaveCount(0);

    await ownerDecisions.getByRole("button", { name: "Decide", exact: true }).click();
    await ownerDecisions.getByLabel("Decision outcome").fill("Published Monday instead.");
    await ownerDecisions.getByRole("button", { name: "Publish decision" }).click();
    await expect(ownerDecisions.getByText("Published Monday instead.", { exact: true })).toBeVisible();
    await expect(leadDecisions.getByText("Published Monday instead.", { exact: true })).toBeVisible();
    await expect(leadDecisions.getByText(/Completed/)).toBeVisible();

    await ownerDecisions.getByRole("button", { name: "Close group decisions" }).click();
    await expect(thread(ownerPage).getByText("Published Monday instead.", { exact: true })).toBeVisible();
    await expect(thread(leadPage).getByText("Published Monday instead.", { exact: true })).toBeVisible();
  } finally {
    await Promise.all([organizer.close(), assignee.close()]);
  }
});

test("catch-up digest, decision assignments, and moderation work across accounts", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const [organizer, assignee, moderator] = await Promise.all([
    browser.newContext({ baseURL, serviceWorkers: "block" }),
    browser.newContext({ baseURL, serviceWorkers: "block", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }),
    browser.newContext({ baseURL, serviceWorkers: "block" }),
  ]);
  try {
    const a = account("digest_owner");
    const b = account("digest_member");
    const c = account("digest_mod");
    await Promise.all([register(organizer, baseURL, a), register(assignee, baseURL, b), register(moderator, baseURL, c)]);
    const { user: member } = await (await organizer.request.get("/api/users/@" + b.username + "/profile")).json();
    const headers = { Origin: baseURL };
    const created = await organizer.request.post("/api/channels/group", {
      headers, data: { name: "Final presentation", memberIds: [member.id] },
    });
    await expect(created).toBeOK();
    const { channel } = await created.json();
    const [from, to, adminPage] = await Promise.all([organizer.newPage(), assignee.newPage(), moderator.newPage()]);
    await Promise.all([from.goto("/c/" + channel.id), to.goto("/c/" + channel.id), adminPage.goto("/moderation")]);
    await expect(adminPage).toHaveURL(baseURL + "/");
    expect((await moderator.request.get("/api/admin/reports")).status()).toBe(403);

    await send(from, "Deliver the slides on Friday");
    await expect(thread(to).getByText("Deliver the slides on Friday", { exact: true })).toBeVisible();
    await thread(to).getByRole("button", { name: "Message options" }).click();
    await to.getByRole("dialog", { name: "Message actions" }).getByRole("button", { name: "Save reading spot" }).click();
    await expect(thread(to).getByText("Your reading spot")).toBeVisible();
    await thread(from).getByRole("button", { name: "Message options" }).click();
    await from.getByRole("dialog", { name: "Message actions" }).getByRole("button", { name: "Mark as decision", exact: true }).click();

    await from.getByRole("complementary", { name: "Group overview" }).getByRole("button", { name: "Group decisions" }).click();
    const decisions = from.getByRole("dialog", { name: "Group decisions" });
    await decisions.getByRole("button", { name: "Assign owner and deadline" }).click();
    await decisions.getByRole("combobox", { name: "Owner", exact: true }).selectOption(member.id);
    await decisions.getByRole("button", { name: "Tomorrow", exact: true }).click();
    await decisions.getByRole("button", { name: "Save assignment" }).click();
    await expect(decisions.getByText(new RegExp("@" + b.username + " · Due"))).toBeVisible();
    await decisions.getByRole("button", { name: "Close group decisions" }).click();

    await send(from, "Confirm the slide order");
    const today = await to.evaluate(() => {
      const date = new Date();
      return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
    });
    await expect(await assignee.request.post("/api/follow-ups", {
      headers, data: { id: randomUUID(), channelId: channel.id, body: "Rehearse my section", dueOn: today },
    })).toBeOK();
    await to.getByRole("button", { name: "Back to conversations" }).click();
    await to.getByRole("navigation", { name: "Inbox tools" }).getByRole("button", { name: "Catch up", exact: true }).click();
    const digest = to.getByRole("dialog", { name: "Catch up", exact: true });
    await expect(digest.getByRole("region", { name: "Pick up where you left off" }).getByText("1 message since your reading spot")).toBeVisible();
    await expect(digest.getByRole("region", { name: "Private follow-ups due soon" }).getByText("Rehearse my section")).toBeVisible();
    await expect(digest.getByRole("region", { name: "Your assigned decisions" }).getByText("Deliver the slides on Friday")).toBeVisible();
    await digest.getByRole("region", { name: "Your assigned decisions" }).getByRole("button", { name: /Deliver the slides/ }).click();
    await expect(thread(to).getByText("Deliver the slides on Friday", { exact: true })).toBeVisible();

    const assignedCard = thread(to).getByRole("group", { name: "Message from " + a.username }).filter({ hasText: "Deliver the slides on Friday" });
    await expect(assignedCard.getByText("Decision needed")).toBeVisible();
    await assignedCard.getByRole("button", { name: "Decide", exact: true }).click();
    await assignedCard.getByLabel("Decision outcome").fill("We will deliver the slides on Friday morning.");
    await assignedCard.getByRole("button", { name: "Publish decision" }).click();
    await expect(assignedCard.getByText("Outcome shared with the group")).toBeVisible();
    await to.getByRole("button", { name: "Toggle conversation info" }).click();
    await to.getByRole("dialog", { name: "Conversation info" }).getByRole("button", { name: "Group decisions" }).click();
    const memberDecisions = to.getByRole("dialog", { name: "Group decisions" });
    await expect(memberDecisions.getByRole("button", { name: "Edit assignment" })).toHaveCount(0);
    await expect(memberDecisions.getByRole("button", { name: "Reopen decision" })).toBeVisible();
    await expect(memberDecisions.getByText("We will deliver the slides on Friday morning.")).toBeVisible();
    await memberDecisions.getByRole("button", { name: "Close group decisions" }).click();
    await from.getByRole("complementary", { name: "Group overview" }).getByRole("button", { name: "Group decisions" }).click();
    await expect(decisions.getByText(/Completed/)).toBeVisible();
    await expect(decisions.getByText("We will deliver the slides on Friday morning.")).toBeVisible();
    await decisions.getByRole("button", { name: "Close group decisions" }).click();

    const target = thread(to).getByRole("group", { name: "Message from " + a.username }).filter({ hasText: "Confirm the slide order" });
    await target.getByRole("button", { name: "Message options" }).click();
    await to.getByRole("dialog", { name: "Message actions" }).getByRole("button", { name: "Report message" }).click();
    const reportDialog = to.getByRole("dialog", { name: "Report message", exact: true });
    await reportDialog.getByRole("radio", { name: "Spam or scam" }).check();
    const reportDetails = "Synthetic moderation test " + a.username;
    await reportDialog.getByLabel("Additional details (optional)").fill(reportDetails);
    await reportDialog.getByRole("button", { name: "Submit report" }).click();
    await expect(reportDialog).toHaveCount(0);

    await to.getByRole("button", { name: "Contact group lead", exact: true }).click();
    const leadContact = to.getByRole("dialog", { name: "Contact group lead" });
    await expect(leadContact.getByText("The group won’t receive your message.", { exact: false })).toBeVisible();
    await leadContact.getByRole("button", { name: new RegExp(a.username) }).click();
    await expect(to.getByRole("heading", { name: "@" + a.username, exact: true })).toBeVisible();
    await send(to, "Private question for the group lead");
    await expect(thread(from).getByText("Private question for the group lead")).toHaveCount(0);
    await expect(from.getByRole("complementary", { name: "Inbox" }).getByText("Message requests")).toBeVisible();
    await to.goto("/c/" + channel.id);
    await expect(thread(to).getByText("Confirm the slide order", { exact: true })).toBeVisible();
    await expect(thread(to).getByText("Private question for the group lead")).toHaveCount(0);

    await prisma.user.update({ where: { username: c.username }, data: { isAdmin: true } });
    await adminPage.reload();
    await adminPage.getByRole("button", { name: "Open account menu" }).click();
    await adminPage.getByRole("button", { name: "Moderation", exact: true }).click();
    await expect(adminPage.getByRole("heading", { name: "Moderation" })).toBeVisible();
    const report = adminPage.getByRole("article").filter({ hasText: reportDetails });
    await expect(report.getByText("Confirm the slide order", { exact: true })).toBeVisible();
    await report.getByRole("button", { name: "Remove message", exact: true }).click();
    await adminPage.getByRole("alertdialog", { name: "Remove the reported message?" }).getByRole("button", { name: "Remove message", exact: true }).click();
    await expect(thread(from).getByText("Message deleted", { exact: true })).toBeVisible();
    await expect(thread(to).getByText("Message deleted", { exact: true })).toBeVisible();
    await adminPage.getByRole("button", { name: /^Removed/ }).click();
    await expect(report.getByText("Message removed", { exact: true })).toBeVisible();
  } finally {
    for (const context of [organizer, assignee, moderator]) await context.close();
    await prisma.$disconnect();
  }
});
