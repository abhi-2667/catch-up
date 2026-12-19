import { useCallback, useEffect, useRef, useState } from "react";
import { BrowserRouter, Navigate, Routes, Route, useLocation, useNavigate, useParams } from "react-router-dom";
import { Bell } from "lucide-react";
import { useAuth } from "./context/AuthContext.jsx";
import { authDestination } from "./lib/authDestination.js";
import { SocketProvider, useSocket } from "./context/SocketContext.jsx";
import { api } from "./api.js";
import { emitAck } from "./emitAck.js";
import { reconcileMessages } from "./lib/messageDelivery";
import { useOutbox } from "./lib/useOutbox.js";
import { useInboxOverview } from "./lib/useInboxOverview.js";
import AuthPage from "./components/AuthPage.jsx";
import AccountEmailPage from "./components/AccountEmailPage.jsx";
import LandingPage from "./components/LandingPage.jsx";
import PeopleDialog from "./components/PeopleDialog.jsx";
import Brand, { PRODUCT_NAME } from "./components/Brand.jsx";
import Sidebar from "./components/Sidebar.jsx";
import InboxHome from "./components/InboxHome.jsx";
import CatchUpDigest from "./components/CatchUpDigest.jsx";
import ModerationDashboard from "./components/ModerationDashboard.jsx";
import ReportMessageDialog from "./components/ReportMessageDialog.jsx";
import ChatView from "./components/ChatView.jsx";
import Lightbox from "./components/Lightbox.jsx";
import SettingsModal from "./components/SettingsModal.jsx";
import FollowUps from "./components/FollowUps.jsx";
import CommandPalette, { rememberRecent } from "./components/CommandPalette.jsx";
import UserProfileCard from "./components/UserProfileCard.jsx";
import ShortcutsDialog from "./components/ShortcutsDialog.jsx";
import Toaster from "./components/Toaster.jsx";
import ConfirmDialog from "./components/ConfirmDialog.jsx";
import { toast } from "./lib/toast.js";
import { playReceive, playSend } from "./lib/sound.js";

function dedupeMessages(list) {
  const seen = new Set();
  return list.filter((m) => {
    if (seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  });
}

function Shell() {
  const { user, loading, sessionError, retrySession } = useAuth();
  const { socket, connected } = useSocket() ?? {};
  const navigate = useNavigate();
  const location = useLocation();
  const { channelId: urlChannelId, username: profileHandle } = useParams();
  const onSettingsRoute = location.pathname === "/settings";
  const onModerationRoute = location.pathname === "/moderation";

  const onAuthRoute = ["/signin", "/signup"].includes(location.pathname);
  const returnAfterAuth = onAuthRoute ? authDestination(location.state?.returnTo) : null;
  const reminderFromLink = new URLSearchParams(location.search).get("followUp");
  const needsSignIn = onAuthRoute || onSettingsRoute || onModerationRoute || urlChannelId || profileHandle || reminderFromLink;

  const [channels, setChannels] = useState([]);
  const [composeOpen, setComposeOpen] = useState(false);
  const channelsRequest = useRef(0);
  const inboxCursor = useRef(null);
  const inboxExpanded = useRef(false);
  const loadingInboxPage = useRef(false);
  const inboxGeneration = useRef(0);
  const channelRequests = useRef(new Map());
  const [hasMoreChannels, setHasMoreChannels] = useState(false);
  const [channelsPageLoading, setChannelsPageLoading] = useState(false);
  const [channelsPageError, setChannelsPageError] = useState(false);
  const [channelOpenError, setChannelOpenError] = useState(null);
  const [channelOpenAttempt, setChannelOpenAttempt] = useState(0);
  const [channelsLoaded, setChannelsLoaded] = useState(false);
  const [channelsError, setChannelsError] = useState(false);
  const [presence, setPresence] = useState({});
  const [activeId, setActiveId] = useState(null);
  const [messagesByChannel, setMessagesByChannel] = useState({});
  const [typingByChannel, setTypingByChannel] = useState({});
  const deliveryCursors = useRef(new Map());
  const scheduleMessageSync = useRef(null);
  const [syncStatus, setSyncStatus] = useState(null);
  const [syncAttempt, setSyncAttempt] = useState(0);

  const activeIdRef = useRef(null);
  activeIdRef.current = activeId;
  const typingTimersRef = useRef({});
  useEffect(
    () => () => {
      for (const t of Object.values(typingTimersRef.current)) clearTimeout(t);
      typingTimersRef.current = {};
    },
    []
  );
  // message ids whose side effects (badge/sound/notification) already ran —
  // guards against any duplicate delivery slipping through (room/direct race)
  const seenIdsRef = useRef(new Set());
  // per-channel paging metadata: { hasMore, hasMoreAfter }
  const [pageInfo, setPageInfo] = useState({});
  const [loadingOlder, setLoadingOlder] = useState({});
  const [loadingNewer, setLoadingNewer] = useState({});
  const loadBusyRef = useRef(new Set()); // in-flight loadOlder channels
  // message to briefly highlight + scroll to (jump from a search result)
  const [jumpId, setJumpId] = useState(null);
  const jumpTimerRef = useRef(null);
  // first-unread position captured when a conversation is opened (cleared
  // server-side by mark-read, so we grab it before that happens)
  const [unreadAnchor, setUnreadAnchor] = useState(null);
  const channelsRef = useRef([]);
  channelsRef.current = channels;
  // full-screen image preview + user profile card
  const [lightbox, setLightbox] = useState(null);
  const [profileUser, setProfileUser] = useState(null);
  // users I've blocked (from GET /api/users/blocks — blocking only)
  const [blockedUsers, setBlockedUsers] = useState([]);
  // Cmd/Ctrl+K command palette
  const [paletteOpen, setPaletteOpen] = useState(false);
  // keyboard reference ("?" anywhere)
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [followUps, setFollowUps] = useState(null);
  const [followUpContext, setFollowUpContext] = useState(null);
  const [digestOpen, setDigestOpen] = useState(false);
  const [reportMessageId, setReportMessageId] = useState(null);
  const [reminders, setReminders] = useState([]);
  const [reminderVersion, setReminderVersion] = useState(0);
  const refreshReminders = useCallback(() => setReminderVersion((value) => value + 1), []);
  const inboxOverview = useInboxOverview({ userId: user?.id, enabled: !!user && !urlChannelId && !onSettingsRoute && !onModerationRoute, socket, followUpVersion: reminderVersion });
  useEffect(() => {
    if (!user?.id) return;
    let request;
    function load() {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      api.followUpReminders(controller.signal).then(({ notes }) => {
        if (!controller.signal.aborted) setReminders(notes);
      }).catch(() => {});
    }
    load();
    const timer = window.setInterval(load, 15_000);
    window.addEventListener("focus", load);
    return () => {
      request?.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, [user?.id, reminderVersion, connected]);
  useEffect(() => {
    if (!user || !reminderFromLink) return;
    setFollowUps({ noteId: reminderFromLink });
    const query = new URLSearchParams(location.search);
    query.delete("followUp");
    navigate({ pathname: location.pathname, search: query.toString() }, { replace: true });
  }, [user, reminderFromLink, location.pathname, location.search, navigate]);
  const [inviteChannelId, setInviteChannelId] = useState(null);
  // Settings is a real route (/settings), not a modal. Remember the chat we
  // came from so the back button returns there even though /settings has no
  // channel id.
  const settingsReturnRef = useRef("/");
  const openSettings = useCallback(() => {
    if (location.pathname === "/settings") return;
    settingsReturnRef.current = location.pathname.startsWith("/c/")
      ? location.pathname
      : activeId
        ? `/c/${activeId}`
        : "/";
    navigate("/settings");
  }, [activeId, location.pathname, navigate]);
  const closeSettings = useCallback(() => {
    navigate(settingsReturnRef.current || "/", { replace: true });
  }, [navigate]);
  const openLightbox = useCallback((att) => setLightbox(att), []);
  const openProfile = useCallback((person) => {
    if (!person?.id || !person.username) return;
    setProfileUser(person);
    api.userProfile("@" + person.username)
      .then(({ user: profile }) => setProfileUser((current) => current?.id === profile.id ? profile : current))
      .catch((error) => {
        if (error.status === 404) setProfileUser((current) => current?.id === person.id ? null : current);
      });
  }, []);
  const openPeople = useCallback(() => setComposeOpen(true), []);
  const openFollowUps = useCallback((channelId, messageId) => setFollowUps({ channelId, messageId }), []);
  // /u/:username — the shareable profile link opens the same card
  useEffect(() => {
    if (!user || !profileHandle) return;
    let alive = true;
    api
      .userProfile("@" + profileHandle.replace(/^@/, ""))
      .then(({ user: profile }) => {
        if (alive) setProfileUser(profile);
      })
      .catch(() => {
        if (alive) toast("User not found.", "error");
      });
    return () => {
      alive = false;
    };
  }, [profileHandle, user?.id]);

  const mergeChannels = useCallback((channels, replace = false) => {
    setChannels((previous) => {
      const merged = new Map(replace ? [] : previous.map((channel) => [channel.id, channel]));
      for (const channel of channels) {
        const cached = merged.get(channel.id);
        const newerPreview = (cached?.latestSequence ?? 0) > channel.latestSequence;
        merged.set(channel.id, newerPreview ? {
          ...channel, lastMessage: cached.lastMessage, latestSequence: cached.latestSequence,
        } : channel);
      }
      return [...merged.values()].sort((a, b) =>
        new Date(b.lastMessage?.createdAt ?? b.createdAt) - new Date(a.lastMessage?.createdAt ?? a.createdAt)
        || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
      );
    });
    setPresence((previous) => {
      const next = { ...previous };
      for (const channel of channels) {
        for (const member of channel.members ?? []) {
          if (!next[member.id]) next[member.id] = { status: member.status, lastSeen: member.lastSeen };
        }
      }
      return next;
    });
  }, []);

  const fetchChannel = useCallback((id) => {
    if (channelRequests.current.has(id)) return channelRequests.current.get(id);
    const request = api.channel(id).then(({ channel }) => {
      mergeChannels([channel]);
      return channel;
    }).catch((error) => {
      if (error.status !== 404) throw error;
      setChannels((previous) => previous.filter((channel) => channel.id !== id));
      return null;
    }).finally(() => channelRequests.current.delete(id));
    channelRequests.current.set(id, request);
    return request;
  }, [mergeChannels]);

  const refreshChannels = useCallback(async ({ reset = false } = {}) => {
    const request = ++channelsRequest.current;
    try {
      const { channels, attention, nextCursor } = await api.channelsPage({ attention: true });
      if (request !== channelsRequest.current) return;
      if (reset) {
        inboxGeneration.current += 1;
        inboxExpanded.current = false;
        setChannelsPageError(false);
      }
      const active = activeIdRef.current;
      const updated = [...attention, ...channels];
      // Revalidate the open chat separately when reconnecting outside the first page.
      if (reset && active && !updated.some((channel) => channel.id === active)) {
        const { channel } = await api.channel(active).catch((error) => {
          if (error.status === 404) return { channel: null };
          throw error;
        });
        if (request !== channelsRequest.current) return;
        if (activeIdRef.current === active) {
          if (channel) updated.push(channel);
          else navigate("/", { replace: true });
        }
      }
      mergeChannels(updated, reset);
      if (!inboxExpanded.current && (!loadingInboxPage.current || reset)) {
        inboxCursor.current = nextCursor;
        setHasMoreChannels(!!nextCursor);
      }
      setChannelsLoaded(true);
      setChannelsError(false);
    } catch {
      if (request === channelsRequest.current) setChannelsError(true);
    }
  }, [mergeChannels, navigate]);

  const loadOlderChannels = useCallback(async () => {
    const cursor = inboxCursor.current;
    if (!cursor || loadingInboxPage.current) return;
    const generation = inboxGeneration.current;
    loadingInboxPage.current = true;
    setChannelsPageLoading(true);
    setChannelsPageError(false);
    try {
      const { channels, nextCursor } = await api.channelsPage({ cursor });
      if (generation !== inboxGeneration.current) return;
      inboxExpanded.current = true;
      inboxCursor.current = nextCursor;
      setHasMoreChannels(!!nextCursor);
      mergeChannels(channels);
    } catch {
      if (generation === inboxGeneration.current) setChannelsPageError(true);
    } finally {
      loadingInboxPage.current = false;
      setChannelsPageLoading(false);
    }
  }, [mergeChannels]);

  const retryChannels = useCallback(() => {
    setChannelsError(false);
    refreshChannels();
  }, [refreshChannels]);

  const refreshBlocks = useCallback(async () => {
    try {
      const { blocking } = await api.blocks();
      setBlockedUsers(blocking ?? []);
    } catch (e) {
      console.error(e);
    }
  }, []);

  const savingReadingPoints = useRef(new Set());
  const applyReadingPoint = useCallback(({ channelId, readingPoint }) => {
    setChannels((previous) => previous.map((channel) =>
      channel.id === channelId ? { ...channel, readingPoint } : channel
    ));
  }, []);

  const saveReadingPoint = useCallback(async (channelId, messageId) => {
    if (savingReadingPoints.current.has(channelId)) return;
    savingReadingPoints.current.add(channelId);
    try {
      const { readingPoint } = await api.setReadingPoint(channelId, messageId);
      applyReadingPoint({ channelId, readingPoint });
      // Refresh from the server so concurrent updates from another tab
      // converge on the same saved point, even if responses arrive late.
      refreshChannels();
      toast(messageId ? "Reading spot saved" : "Reading spot cleared");
    } catch (error) {
      toast(error.message || "Couldn’t update your reading spot.", "error");
    } finally {
      savingReadingPoints.current.delete(channelId);
    }
  }, [applyReadingPoint, refreshChannels]);

  // ---- message requests (ChatView banner) ----
  const handleAcceptRequest = useCallback(async (channelId) => {
    try {
      await api.acceptRequest(channelId);
      setChannels((prev) => prev.map((c) => (c.id === channelId ? { ...c, isRequest: false } : c)));
      toast("Message request accepted", "success");
    } catch (e) {
      toast(e.message, "error");
    }
  }, []);
  const handleDeclineRequest = useCallback(async (channelId) => {
    try {
      await api.declineRequest(channelId);
      // the server fans channel:removed to my own rooms — removal and
      // deselect ride that event; no local bookkeeping needed
    } catch (e) {
      toast(e.message, "error");
    }
  }, []);

  // initial load
  useEffect(() => {
    if (!user) return;
    refreshChannels();
    refreshBlocks();
  }, [user, refreshChannels, refreshBlocks]);

  // A latest page establishes a baseline. On subsequent opens or reconnects,
  // page through every commit since that baseline before merging the refresh.
  useEffect(() => {
    if (!socket || !activeId || !user) return;
    const channelId = activeId;
    if (!deliveryCursors.current.has(channelId)) {
      deliveryCursors.current.set(channelId, { sequence: null, received: new Set() });
    }
    const cursor = deliveryCursors.current.get(channelId);
    let generation = 0;
    let timer;
    let syncing = false;
    let pending = false;

    async function sync() {
      if (syncing) {
        pending = true;
        return;
      }
      syncing = true;
      const request = ++generation;
      setSyncStatus({ channelId, state: "syncing" });
      try {
        const latest = await api.messages(channelId);
        if (request !== generation) return;
        const throughSequence = latest.latestSequence;
        const hasBaseline = cursor.sequence !== null;
        setMessagesByChannel((prev) => {
          const cached = prev[channelId] ?? [];
          // An unopened chat may have received a few live messages while it
          // was in the background. Only the latest page defines its baseline.
          const existing = hasBaseline ? cached : cached.filter(
            (message) => message.pending || message.failed || message.sequence > throughSequence,
          );
          return { ...prev, [channelId]: reconcileMessages(existing, latest.messages) };
        });
        if (hasBaseline && throughSequence > cursor.sequence) {
          let afterSequence = cursor.sequence;
          let hasMoreAfter;
          do {
            const page = await api.messages(channelId, { afterSequence, throughSequence });
            if (request !== generation) return;
            setMessagesByChannel((prev) => ({
              ...prev,
              [channelId]: reconcileMessages(prev[channelId] ?? [], page.messages),
            }));
            afterSequence = page.messages.at(-1)?.sequence ?? afterSequence;
            hasMoreAfter = page.hasMoreAfter;
          } while (hasMoreAfter);
        }
        cursor.sequence = Math.max(cursor.sequence ?? 0, throughSequence);
        for (const sequence of cursor.received) {
          if (sequence <= cursor.sequence) cursor.received.delete(sequence);
        }
        while (cursor.received.delete(cursor.sequence + 1)) cursor.sequence += 1;
        if (!hasBaseline && cursor.received.size) scheduleSync();
        const lastMessage = latest.messages.at(-1);
        if (lastMessage) {
          setChannels((previous) => previous.map((channel) => {
            if (channel.id !== channelId || (channel.latestSequence ?? 0) > throughSequence) return channel;
            if (channel.lastMessage?.id === lastMessage.id && channel.latestSequence === throughSequence) return channel;
            return { ...channel, lastMessage, latestSequence: throughSequence };
          }));
        }
        setPageInfo((prev) => ({
          ...prev,
          [channelId]: { hasMore: prev[channelId]?.hasMore ?? latest.hasMore, hasMoreAfter: false },
        }));
        setSyncStatus(null);
        if (activeIdRef.current === channelId) api.markRead(channelId).catch(() => {});
      } catch {
        if (request === generation) setSyncStatus({ channelId, state: "failed" });
      } finally {
        syncing = false;
        if (request === generation && pending) {
          pending = false;
          scheduleSync();
        }
      }
    }

    function scheduleSync() {
      if (!socket.connected || timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        if (socket.connected) void sync();
      }, 150);
    }
    function rejoin() {
      if (socket.connected) socket.emit("join_room", channelId);
      void sync();
    }
    function resyncVisible() {
      if (!document.hidden) scheduleSync();
    }
    scheduleMessageSync.current = scheduleSync;
    socket.on("connect", rejoin);
    window.addEventListener("focus", resyncVisible);
    document.addEventListener("visibilitychange", resyncVisible);
    rejoin();
    return () => {
      generation += 1;
      window.clearTimeout(timer);
      scheduleMessageSync.current = null;
      socket.off("connect", rejoin);
      window.removeEventListener("focus", resyncVisible);
      document.removeEventListener("visibilitychange", resyncVisible);
      if (socket.connected) socket.emit("leave_room", channelId);
    };
  }, [socket, activeId, user?.id, syncAttempt]);

  // navigate to a conversation (null → home). Declared up here because the
  // socket-wiring effect below lists it in its dependency array, which is
  // evaluated during render — a later `const` would hit the temporal dead zone.
  const selectChannel = useCallback((id) => {
    setFollowUpContext(null);
    navigate(id ? `/c/${id}` : "/");
  }, [navigate]);
  const applyDecision = useCallback(({ id, channelId, decisionAt, decisionById, decisionOwnerId, decisionDueOn, decisionCompletedAt, decisionOutcome }) => {
    setMessagesByChannel((previous) => ({ ...previous,
      [channelId]: (previous[channelId] ?? []).map((message) =>
        message.id === id ? { ...message, decisionAt, decisionById, decisionOwnerId, decisionDueOn, decisionCompletedAt, decisionOutcome } : message),
    }));
  }, []);

  // socket event wiring
  useEffect(() => {
    if (!socket) return;

    const onMessage = (msg) => {
      const mine = msg.senderId === user?.id;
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
            const body = msg.content || (msg.attachment ? `Sent ${msg.attachment.name}` : "New message");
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
      if (activeIdRef.current === msg.channelId && msg.senderId !== user?.id) {
        api.markRead(msg.channelId).catch(() => {});
      }
    };

    // @mention ping (separate personal-room event): always bump the badge,
    // but only alert when the room is muted — unmuted chats already made
    // noise via receive_message. A mention cutting through mute is the
    // entire point of the feature.
    const onMention = ({ message, channelId: cid } = {}) => {
      if (!message || !cid || message.senderId === user?.id) return;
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

    const onTyping = ({ channelId, username, typing, userId }) => {
      if (userId === user?.id) return;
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
          m.senderId === user?.id && (!ids || ids.has(m.id))
            ? { ...m, isRead: true, readAt: m.readAt ?? stamped }
            : m
        ),
      }));
      // keep the sidebar preview's "Seen …" fresh too — same all-read rule
      setChannels((prev) =>
        prev.map((c) =>
          c.lastMessage?.senderId === user?.id &&
          c.id === channelId &&
          (!ids || ids.has(c.lastMessage.id))
            ? { ...c, lastMessage: { ...c.lastMessage, isRead: true, readAt: c.lastMessage.readAt ?? stamped } }
            : c
        )
      );
    };

    const onPresence = ({ userId, status, lastSeen }) => {
      if (userId) setPresence((previous) => ({ ...previous, [userId]: { status, lastSeen } }));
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
  }, [socket, user?.id, refreshChannels, fetchChannel, selectChannel, applyReadingPoint, applyDecision]);

  // A notification click while this window is already open reaches us via
  // the service worker's postMessage (the SW can't navigate the page itself).
  // Cold starts are handled by the /c/:channelId deep link the SW opens.
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onSwMessage = (event) => {
      const data = event.data;
      if (data?.type === "hearth:open-channel" && typeof data.channelId === "string") {
        selectChannel(data.channelId);
      }
      if (data?.type === "catch-up:open-follow-up" && typeof data.followUpId === "string") {
        navigate({ pathname: "/", search: "?followUp=" + encodeURIComponent(data.followUpId) });
      }
    };
    navigator.serviceWorker.addEventListener("message", onSwMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onSwMessage);
  }, [selectChannel, navigate]);

  // apply a channel open to the UI state (badge clear + unread anchor)
  const openChannel = useCallback((id, details) => {
    setActiveId(id);
    rememberRecent(id); // feeds the palette's "Recent" section
    setChannels((prev) => prev.map((c) => (c.id === id ? { ...c, unread: 0, mentions: 0 } : c)));
    // capture the unread anchor before mark-read wipes the counts
    const c = details ?? channelsRef.current.find((x) => x.id === id);
    setUnreadAnchor(
      c && (c.unread ?? 0) > 0 && c.firstUnreadId ? { channelId: id, messageId: c.firstUnreadId, count: c.unread } : null
    );
  }, []);

  // URL → state: deep links, refresh, and the Back/Forward buttons all
  // resolve through here. Selecting a chat is a navigation (selectChannel).
  useEffect(() => {
    if (!user || (!channelsLoaded && !channelsError)) return;
    setChannelOpenError(null);
    if (!urlChannelId) {
      setActiveId(null);
      return;
    }
    if (channelsRef.current.some((c) => c.id === urlChannelId)) {
      openChannel(urlChannelId);
      return;
    }
    setActiveId(null);
    let cancelled = false;
    fetchChannel(urlChannelId).then((channel) => {
      if (cancelled) return;
      if (channel) openChannel(urlChannelId, channel);
      else navigate("/", { replace: true });
    }).catch(() => {
      if (!cancelled) setChannelOpenError(urlChannelId);
    });
    return () => { cancelled = true; };
  }, [user?.id, channelsLoaded, channelsError, urlChannelId, channelOpenAttempt, fetchChannel, navigate, openChannel]);

  // Cmd/Ctrl+K toggles the command palette from anywhere; "?" opens the
  // keyboard reference (never while typing in a field).
  useEffect(() => {
    function onKey(e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
      // Cmd/Ctrl+, opens settings (the standard app-settings shortcut)
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        openSettings();
      }
      const el = e.target;
      const typing =
        el instanceof HTMLElement && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      if (e.key === "?" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setShortcutsOpen((o) => !o);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openSettings]);

  // ---- history paging: fetch the page older than the first loaded message ----
  const loadOlder = useCallback(async (channelId, before, beforeId) => {
    if (!channelId || !before || loadBusyRef.current.has(channelId)) return;
    loadBusyRef.current.add(channelId);
    setLoadingOlder((prev) => ({ ...prev, [channelId]: true }));
    try {
      // before + beforeId form a (createdAt, id) tuple cursor — same-ms
      // messages page correctly instead of being skipped
      const { messages: older, hasMore } = await api.messages(channelId, { before, beforeId, limit: 50 });
      setMessagesByChannel((prev) => ({
        ...prev,
        [channelId]: dedupeMessages([...older, ...(prev[channelId] ?? [])]),
      }));
      setPageInfo((prev) => ({ ...prev, [channelId]: { ...prev[channelId], hasMore: !!hasMore } }));
    } catch (e) {
      console.error(e);
    } finally {
      loadBusyRef.current.delete(channelId);
      setLoadingOlder((prev) => ({ ...prev, [channelId]: false }));
    }
  }, []);

  // ---- forward paging: fetch the page NEWER than the last loaded message.
  // Used after a jump-to-search-result leaves newer history unloaded
  // (hasMoreAfter). Appends in order so the list stays contiguous.
  const loadNewer = useCallback(async (channelId, after, afterId) => {
    if (!channelId || !after || loadBusyRef.current.has(`new:${channelId}`)) return;
    loadBusyRef.current.add(`new:${channelId}`);
    setLoadingNewer((prev) => ({ ...prev, [channelId]: true }));
    try {
      const { messages: newer, hasMoreAfter } = await api.messages(channelId, { after, afterId, limit: 50 });
      setMessagesByChannel((prev) => {
        const merged = dedupeMessages([...(prev[channelId] ?? []), ...newer]);
        merged.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
        return { ...prev, [channelId]: merged };
      });
      setPageInfo((prev) => ({
        ...prev,
        [channelId]: { ...prev[channelId], hasMoreAfter: !!hasMoreAfter },
      }));
    } catch (e) {
      console.error(e);
    } finally {
      loadBusyRef.current.delete(`new:${channelId}`);
      setLoadingNewer((prev) => ({ ...prev, [channelId]: false }));
    }
  }, []);

  // ---- jump to a search result: load a window around it, then highlight ----
  const jumpToMessage = useCallback(
    async (channelId, messageId) => {
      if (!channelId || !messageId) return;
      selectChannel(channelId);
      try {
        const { messages: window, hasMore, hasMoreAfter, anchorId } = await api.messages(channelId, {
          around: messageId,
          limit: 50,
        });
        setMessagesByChannel((prev) => {
          const merged = dedupeMessages([...(prev[channelId] ?? []), ...window]);
          merged.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
          return { ...prev, [channelId]: merged };
        });
        setPageInfo((prev) => ({
          ...prev,
          [channelId]: { hasMore: !!hasMore, hasMoreAfter: !!hasMoreAfter },
        }));
        const anchor = anchorId ?? messageId;
        if (window.find((message) => message.id === anchor)?.isDeleted) {
          toast("That message was deleted.", "info");
          return;
        }
        setJumpId(anchor);
        clearTimeout(jumpTimerRef.current);
        jumpTimerRef.current = setTimeout(() => setJumpId((cur) => (cur === anchor ? null : cur)), 2600);
      } catch (e) {
        toast(e.message || "Couldn’t open that message. Try again.", "error");
      }
    },
    [selectChannel]
  );

  const openCreatedChannel = useCallback((channel) => {
    setChannels((previous) => [channel, ...previous.filter((item) => item.id !== channel.id)]);
    setChannelsLoaded(true);
    selectChannel(channel.id);
    refreshChannels();
  }, [refreshChannels, selectChannel]);

  const handleNewDM = useCallback(async (peerId, groupId) => {
    const { channel } = await api.createDM(peerId, groupId);
    openCreatedChannel(channel);
  }, [openCreatedChannel]);

  const handleNewGroup = useCallback(async (name, memberIds) => {
    const { channel } = await api.createGroup(name, memberIds);
    openCreatedChannel(channel);
  }, [openCreatedChannel]);

  const upsertMessage = useCallback((msg) => {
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
  }, []);

  const handleEdit = useCallback(
    async (messageId, content) => {
      const text = (content ?? "").trim();
      // empty captions are legal on messages with attachments (server enforces)
      if (socket?.connected) {
        try {
          const updated = await emitAck(socket, "edit_message", { messageId, content: text });
          if (updated?.id) upsertMessage(updated);
          else if (updated?.error) toast(updated.error, "error");
        } catch {
          toast("Message edit failed", "error");
        }
      } else {
        const { message } = await api.editMessage(messageId, text);
        upsertMessage(message);
      }
    },
    [socket, upsertMessage]
  );

  const handleDelete = useCallback(
    async (messageId) => {
      if (socket?.connected) {
        try {
          const payload = await emitAck(socket, "delete_message", { messageId });
          if (payload?.message) upsertMessage(payload.message);
          else if (payload?.error) toast(payload.error, "error");
        } catch {
          toast("Message deletion failed", "error");
        }
      } else {
        const { message } = await api.deleteMessage(messageId);
        upsertMessage(message);
      }
    },
    [socket, upsertMessage]
  );

  const handleToggleReaction = useCallback(async (messageId, emoji, active) => {
    const { channelId, reactions } = await api.setReaction(messageId, emoji, active);
    setMessagesByChannel((previous) => ({
      ...previous,
      [channelId]: (previous[channelId] ?? []).map((message) =>
        message.id === messageId ? { ...message, reactions } : message),
    }));
  }, []);

  // pin state flows back through the message:pin fan-out (one event feeds
  // chips, sidebar glyph and panel); this call just reports failures
  const handleTogglePin = useCallback(async (messageId, pinned) => {
    try {
      await api.togglePin(messageId, pinned);
    } catch (e) {
      toast(e?.message || "Couldn't update the pin.", "error");
    }
  }, []);

  // Poll votes/close go over REST (works even while the socket reconnects)
  // and the server fans poll_updated out to the whole room — including me —
  // so the local update below is only the offline fallback.
  const applyPoll = useCallback((channelId, messageId, poll) => {
    if (!channelId || !messageId || !poll) return;
    setMessagesByChannel((prev) => ({
      ...prev,
      [channelId]: (prev[channelId] ?? []).map((m) => (m.id === messageId ? { ...m, poll } : m)),
    }));
    setChannels((prev) =>
      prev.map((c) =>
        c.lastMessage?.id === messageId && c.lastMessage?.poll
          ? { ...c, lastMessage: { ...c.lastMessage, poll } }
          : c
      )
    );
  }, []);

  const handleVotePoll = useCallback(
    async (messageId, optionId) => {
      try {
        const { messageId: mid, channelId, poll } = await api.votePoll(messageId, optionId);
        applyPoll(channelId, mid, poll);
      } catch (e) {
        toast(e?.message || "Couldn't register your vote.", "error");
      }
    },
    [applyPoll]
  );

  const handleClosePoll = useCallback(
    async (messageId, closed) => {
      try {
        const { messageId: mid, channelId, poll } = await api.closePoll(messageId, closed);
        applyPoll(channelId, mid, poll);
      } catch (e) {
        toast(e?.message || "Couldn't update the poll.", "error");
      }
    },
    [applyPoll]
  );

  // ---- reliable-send lifecycle (optimistic pending → ack → failed/retry) ----
  const handlePending = useCallback((temp) => {
    setMessagesByChannel((previous) => {
      const messages = previous[temp.channelId] ?? [];
      const existing = messages.find((message) => message.senderId === temp.senderId && message.clientId === temp.clientId);
      if (existing && (!existing.pending && !existing.failed ||
          (existing.pending === temp.pending && existing.outboxError === temp.outboxError))) return previous;
      return {
        ...previous,
        [temp.channelId]: [...messages.filter((message) => message.id !== temp.id), temp],
      };
    });
  }, []);

  const handleAcked = useCallback((clientId, real) => {
    if (!real?.id) return;
    playSend();
    setMessagesByChannel((prev) => ({
      ...prev,
      [real.channelId]: reconcileMessages(prev[real.channelId] ?? [], [real]),
    }));
    setChannels((prev) =>
      prev.map((c) => {
        if (c.id !== real.channelId) return c;
        const cur = c.lastMessage?.createdAt ?? 0;
        // never let a stale ack clobber a newer sidebar preview
        return new Date(real.createdAt) >= new Date(cur) ? { ...c, lastMessage: real } : c;
      })
    );
  }, []);

  // ---- moderation: block users, report messages ----
  const handleToggleBlock = useCallback(
    async (peerId, block) => {
      // Optimistic until the server confirms.
      setBlockedUsers((prev) =>
        block ? [...prev.filter((u) => u.id !== peerId), { id: peerId }] : prev.filter((u) => u.id !== peerId)
      );
      try {
        if (block) await api.blockUser(peerId);
        else await api.unblockUser(peerId);
        await refreshBlocks();
        toast(block ? "User blocked" : "User unblocked", "success");
      } catch (e) {
        await refreshBlocks(); // resync on failure
        toast(e.message || "Couldn't update block", "error");
      }
    },
    [refreshBlocks]
  );

  const handleReport = useCallback((messageId) => setReportMessageId(messageId), []);

  // ---- read state + per-conversation mute ----
  const handleMarkRead = useCallback(async (channelId) => {
    try {
      // REST read records receipts AND broadcasts messages_read — the old
      // paired socket.emit("mark_read") doubled the writes and fan-out
      await api.markRead(channelId);
      setChannels((prev) => prev.map((c) => (c.id === channelId ? { ...c, unread: 0 } : c)));
    } catch {
      toast("Couldn't mark as read", "error");
    }
  }, []);

  const handleMarkAllRead = useCallback(async () => {
    try {
      // read-all iterates every channel, recording receipts and broadcasting
      // messages_read each — the old extra mark_read emit for the open chat
      // was a duplicate of work it already did
      await api.readAll();
      setChannels((prev) => prev.map((c) => ({ ...c, unread: 0 })));
      toast("All conversations marked as read", "success");
    } catch {
      toast("Couldn't mark everything as read", "error");
    }
  }, []);

  const handleToggleMute = useCallback(async (channelId, muted) => {
    // optimistic — mute is a personal switch, no one else sees it
    setChannels((prev) => prev.map((c) => (c.id === channelId ? { ...c, muted } : c)));
    try {
      await api.setChannelSettings(channelId, { muted });
    } catch (e) {
      setChannels((prev) => prev.map((c) => (c.id === channelId ? { ...c, muted: !muted } : c)));
      toast(e.message || "Couldn't update notifications", "error");
    }
  }, []);

  const handleToggleArchive = useCallback(async (channelId, archived) => {
    // optimistic — archive hides the row in my sidebar only
    setChannels((prev) => prev.map((c) => (c.id === channelId ? { ...c, archived } : c)));
    try {
      await api.setChannelSettings(channelId, { archived });
    } catch (e) {
      setChannels((prev) => prev.map((c) => (c.id === channelId ? { ...c, archived: !archived } : c)));
      toast(e.message || "Couldn't update archive", "error");
    }
  }, []);

  const handleDiscard = useCallback((clientId) => {
    setMessagesByChannel((prev) => {
      const next = {};
      for (const [cid, list] of Object.entries(prev)) {
        next[cid] = list.filter((m) => m.clientId !== clientId || (!m.failed && !m.pending));
      }
      return next;
    });
  }, []);

  const outbox = useOutbox(user?.id, socket, connected, handlePending, handleAcked, handleDiscard);

  // ---- group management (rename / add / remove / leave) ----
  const handleRename = useCallback(
    async (channelId, name) => {
      await api.renameChannel(channelId, name);
      await refreshChannels(); // live broadcast covers the rest
    },
    [refreshChannels]
  );

  // group avatar: file → upload → attach; null → remove. Validation errors
  // throw so the info panel shows them inline.
  const handleSetChannelImage = useCallback(
    async (channelId, file) => {
      let imageUrl = null;
      if (file) {
        if (!file.type?.startsWith("image/")) throw new Error("Use a PNG, JPG, GIF, or WebP image.");
        if (file.size > 10 * 1024 * 1024) throw new Error("Images max 10 MB.");
        const { attachment } = await api.upload(file);
        imageUrl = attachment.url;
      }
      await api.setChannelSettings(channelId, { imageUrl });
      await refreshChannels(); // live broadcast covers the rest
    },
    [refreshChannels]
  );

  const handleAddMembers = useCallback(
    async (channelId, memberIds) => {
      await api.addMembers(channelId, memberIds);
      await refreshChannels();
    },
    [refreshChannels]
  );

  const handleRemoveMember = useCallback(
    async (channelId, userId) => {
      const { left } = await api.removeMember(channelId, userId);
      if (left) {
        socket?.emit("leave_room", channelId);
        if (activeIdRef.current === channelId) setActiveId(null);
        setMessagesByChannel((prev) => {
          if (!prev[channelId]) return prev;
          const next = { ...prev };
          delete next[channelId];
          return next;
        });
      }
      await refreshChannels();
    },
    [socket, refreshChannels]
  );

  // ---- group admin controls ----
  const handleToggleInvitePolicy = useCallback(
    async (channelId, onlyAdminsCanAdd) => {
      await api.setChannelSettings(channelId, { onlyAdminsCanAdd });
      await refreshChannels();
    },
    [refreshChannels]
  );

  const handleMakeAdmin = useCallback(
    async (channelId, userId) => {
      await api.makeAdmin(channelId, userId);
      await refreshChannels();
    },
    [refreshChannels]
  );

  const handleDismissAdmin = useCallback(
    async (channelId, userId) => {
      await api.dismissAdmin(channelId, userId);
      await refreshChannels();
    },
    [refreshChannels]
  );

  // unread count in the browser tab — glanceable without switching back.
  // NOTE: must sit before any early return (Rules of Hooks).
  useEffect(() => {
    const n = channels.reduce((x, c) => x + (c.unread ?? 0), 0);
    document.title = n > 0 ? `(${n}${hasMoreChannels ? "+" : ""}) ${PRODUCT_NAME}` : PRODUCT_NAME;
  }, [channels, hasMoreChannels]);

  if (location.pathname === "/welcome") return <LandingPage signedIn={!!user} />;

  if (loading) {
    return (
      <main className="session-screen grid h-full place-items-center bg-app p-5">
        <div className="session-card surface w-full max-w-sm p-6 sm:p-8">
          <Brand />
          <div className="mt-6" role="status" aria-live="polite">
            <p className="font-display text-xl font-semibold tracking-tight text-ink">
              Checking your session
            </p>
            <p className="mt-1.5 text-sm text-muted">Connecting to Catch Up…</p>
          </div>
          <div className="session-progress mt-5" aria-hidden="true"><span /></div>
        </div>
      </main>
    );
  }

  if (!user && sessionError && needsSignIn) {
    return (
      <main className="grid h-full place-items-center bg-app p-5">
        <section aria-labelledby="session-error-title" className="surface w-full max-w-sm p-6">
          <Brand />
          <h1 id="session-error-title" className="mt-6 text-lg font-semibold text-ink">Can’t connect right now</h1>
          <p className="mt-2 text-sm text-muted">We couldn’t check your session. Your conversations will load when the server is available.</p>
          <button type="button" className="btn-primary mt-5" onClick={retrySession}>Retry connection</button>
        </section>
      </main>
    );
  }
  if (!user) return needsSignIn ? <AuthPage /> : <LandingPage />;
  if (onAuthRoute) return <Navigate to={returnAfterAuth ?? "/"} replace />;

  if (onModerationRoute) {
    return user.isAdmin ? (
      <div className="h-full">
        <ModerationDashboard onBack={() => navigate("/", { replace: true })} />
        <ConfirmDialog />
        <Toaster />
      </div>
    ) : <Navigate to="/" replace />;
  }

  if (onSettingsRoute) {
    return (
      <div className="h-full">
        <SettingsModal
          onClose={closeSettings}
          blockedUsers={blockedUsers}
          onUnblock={(peerId) => handleToggleBlock(peerId, false)}
        />
        <ConfirmDialog />
        <Toaster />
      </div>
    );
  }

  const active = channels.find((c) => c.id === activeId) ?? null;
  const openingChat = urlChannelId && active?.id !== urlChannelId;
  const inboxPending = !channelsLoaded && !channelsError;
  const messages = activeId ? messagesByChannel[activeId] ?? [] : [];
  const typingUsers = activeId ? typingByChannel[activeId] ?? [] : [];
  const reminderButton = reminders.length > 0 && (
    <button type="button" className="mx-3 mb-2 flex min-h-9 items-center gap-2 rounded-lg border border-warn/30 px-2.5 text-left text-xs font-semibold text-warn"
      onClick={() => setFollowUps({ view: "reminders" })}>
      <Bell size={14} aria-hidden="true" /> {reminders.length === 1 ? "1 follow-up reminder" : "Follow-up reminders"}
    </button>
  );

  return (
    <div className="workspace flex h-full bg-app text-ink antialiased">
      {inboxPending && <p role="status" className="sr-only">Loading conversations…</p>}
      {/* conversation list — full screen on mobile when nothing selected */}
      <div
        className={`h-full w-full min-h-0 shrink-0 overflow-hidden border-r border-line bg-shell md:w-[274px] lg:w-[306px] xl:w-[23.6vw] xl:max-w-[318px] ${
          activeId || openingChat ? "hidden md:block" : "block"
        }`}
      >
        <Sidebar
          channels={channels}
          channelsLoaded={channelsLoaded}
          channelsError={channelsError}
          onRetryChannels={retryChannels}
          hasMoreChannels={hasMoreChannels}
          channelsPageLoading={channelsPageLoading}
          channelsPageError={channelsPageError}
          onLoadOlder={loadOlderChannels}
          onLoadScopedChannels={mergeChannels}
          activeId={activeId}
          onSelect={selectChannel}
          onJumpToMessage={jumpToMessage}
          onMarkRead={handleMarkRead}
          onMarkAllRead={handleMarkAllRead}
          onToggleMute={handleToggleMute}
          onToggleArchive={handleToggleArchive}
          presence={presence}
          connected={connected}
          typingByChannel={typingByChannel}
          onOpenSettings={openSettings}
          onOpenFollowUps={() => openFollowUps()}
          onOpenDigest={() => setDigestOpen(true)}
          overview={inboxOverview}
          onOpenModeration={() => navigate("/moderation")}
          reminderButton={reminderButton}
          onOpenWorkspaceSearch={() => setPaletteOpen(true)}
          onOpenPeople={(mode) => setComposeOpen(mode === "group" ? "group" : true)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />
      </div>

      {/* active chat — full screen on mobile when selected */}
      <div className={`chat-bg h-full min-w-0 flex-1 ${activeId || openingChat ? "flex flex-col" : "hidden md:flex md:flex-col"}`}>
        {active && reminderButton && <div className="flex shrink-0 flex-col pt-2 md:hidden">{reminderButton}</div>}
        <div className="min-h-0 flex-1">
        {openingChat ? (
          <div className="grid h-full place-items-center p-5">
            <div className="flex max-w-xs flex-col items-center gap-3 text-center">
              <p role="status" className="text-sm text-muted">
                {channelOpenError === urlChannelId ? "Couldn’t open this conversation." : "Opening conversation…"}
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                <button type="button" className="btn-quiet" onClick={() => selectChannel(null)}>Back to inbox</button>
                {channelOpenError === urlChannelId && <button type="button" className="btn-ghost"
                  onClick={() => setChannelOpenAttempt((attempt) => attempt + 1)}>Retry conversation</button>}
              </div>
            </div>
          </div>
        ) : active ? <ChatView
          channel={active}
          historyLoaded={!!messagesByChannel[activeId]}
          messages={messages}
          pageInfo={pageInfo[activeId] ?? {}}
          loadingOlder={!!loadingOlder[activeId]}
          onLoadOlder={loadOlder}
          loadingNewer={!!loadingNewer[activeId]}
          onLoadNewer={loadNewer}
          jumpId={jumpId}
          followUpContext={followUpContext?.ownerId === user.id && followUpContext.channelId === active.id ? followUpContext : null}
          onBackToFollowUps={() => { selectChannel(null); setFollowUps({ noteId: followUpContext?.id }); }}
          onDismissFollowUp={() => setFollowUpContext(null)}
          onUpdateFollowUp={async (id, change) => {
            const { note } = await api.updateFollowUp(id, change);
            setFollowUpContext((current) => current?.id === id && current.ownerId === user.id ? { ...note, ownerId: user.id } : current);
            refreshReminders();
          }}
          onUpdateDecision={async (id, change) => {
            const { decision } = await api.updateDecisionTask(id, change);
            applyDecision(decision);
          }}
          onJumpToMessage={jumpToMessage}
          unreadAnchor={unreadAnchor && unreadAnchor.channelId === activeId ? unreadAnchor : null}
          onOpenImage={openLightbox}
          onOpenProfile={openProfile}
          onContactLead={handleNewDM}
          meId={user.id}
          meUsername={user.username}
          meIsAdmin={!!user.isAdmin}
          socket={socket}
          typingUsers={typingUsers}
          presence={presence}
          connected={connected}
          syncState={syncStatus?.channelId === activeId ? syncStatus.state : null}
          onRetrySync={() => setSyncAttempt((attempt) => attempt + 1)}
          onBack={() => selectChannel(null)}
          onEdit={handleEdit}
          onDelete={handleDelete}
          onReport={handleReport}
          onToggleReaction={handleToggleReaction}
          onQueue={outbox.queue}
          onRetry={(message) => outbox.retry(message).catch(() => toast("Couldn’t retry the queued message.", "error"))}
          onDiscard={(clientId) => outbox.discard(clientId).catch(() => toast("Couldn’t remove the queued message.", "error"))}
          onRename={handleRename}
          onSetImage={handleSetChannelImage}
          onTogglePin={handleTogglePin}
          onInviteMembers={setInviteChannelId}
          onFollowUp={openFollowUps}
          onReadingPointChange={saveReadingPoint}
          onRemoveMember={handleRemoveMember}
          onToggleInvitePolicy={handleToggleInvitePolicy}
          onToggleMute={handleToggleMute}
          onToggleArchive={handleToggleArchive}
          onMakeAdmin={handleMakeAdmin}
          onDismissAdmin={handleDismissAdmin}
          onVotePoll={handleVotePoll}
          onClosePoll={handleClosePoll}
          onAcceptRequest={handleAcceptRequest}
          onDeclineRequest={handleDeclineRequest}
        /> : (
          <InboxHome
            user={user}
            channels={channels}
            loaded={channelsLoaded}
            error={channelsError}
            onRetry={retryChannels}
            onOpen={selectChannel}
            onFindPeople={() => setComposeOpen(true)}
            onNewGroup={() => setComposeOpen("group")}
            onOpenFollowUps={() => openFollowUps()}
            overview={inboxOverview}
            onJump={jumpToMessage}
            onOpenFollowUp={(noteId) => setFollowUps({ noteId })}
            onOpenDigest={() => setDigestOpen(true)}
          />
        )}
        </div>
      </div>
      {lightbox && <Lightbox att={lightbox} onClose={() => setLightbox(null)} />}
      {composeOpen && (
        <PeopleDialog
          meId={user.id}
          initialMode={composeOpen === "group" ? "group" : "direct"}
          onClose={() => setComposeOpen(false)}
          onMessage={handleNewDM}
          onGroup={handleNewGroup}
          onProfile={(person) => {
            setComposeOpen(false);
            openProfile(person);
          }}
        />
      )}
      {inviteChannelId && channels.some((channel) => channel.id === inviteChannelId) && (
        <PeopleDialog
          key={inviteChannelId}
          meId={user.id}
          initialMode="group"
          excludedIds={(channels.find((channel) => channel.id === inviteChannelId)?.members ?? []).map((member) => member.id)}
          onClose={() => setInviteChannelId(null)}
          onInvite={(ids) => handleAddMembers(inviteChannelId, ids)}
        />
      )}
      {user && (
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          channels={channels}
          active={active}
          presence={presence}
          onJump={selectChannel}
          onFindPeople={openPeople}
          onOpenDue={() => setFollowUps({ view: "due" })}
          onOpenFollowUp={(noteId) => setFollowUps({ noteId })}
          onMarkAllRead={handleMarkAllRead}
          onJumpToMessage={jumpToMessage}
          onToggleMute={handleToggleMute}
          onToggleArchive={handleToggleArchive}
          onOpenSettings={openSettings}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />
      )}
      {profileUser && (
        <UserProfileCard
          user={profileUser}
          meId={user.id}
          sharedChannels={channels.filter((c) => c.members?.some((m) => m.id === profileUser.id))}
          blocked={blockedUsers.some((u) => u.id === profileUser.id)}
          onClose={() => {
            setProfileUser(null);
            if (profileHandle) navigate("/", { replace: true });
          }}
          onMessage={async (peerId) => {
            try {
              await handleNewDM(peerId);
              setProfileUser(null);
            } catch (error) {
              toast(error.message || "Couldn’t start that chat.", "error");
            }
          }}
          onToggleBlock={(block) => handleToggleBlock(profileUser.id, block)}
        />
      )}
      {followUps && (
        <FollowUps
          scope={followUps}
          channels={channels}
          onClose={() => setFollowUps(null)}
          onChange={refreshReminders}
          onOpenSource={(channelId, messageId, note) => {
            setFollowUps(null);
            if (messageId) jumpToMessage(channelId, messageId);
            else selectChannel(channelId);
            if (note) setFollowUpContext({ ...note, ownerId: user.id });
          }}
        />
      )}
      {digestOpen && <CatchUpDigest socket={socket} onClose={() => setDigestOpen(false)}
        onJump={jumpToMessage} onFollowUp={(noteId) => setFollowUps({ noteId })} />}
      {reportMessageId && <ReportMessageDialog onClose={() => setReportMessageId(null)} onSubmit={async (reason) => {
        await api.reportMessage(reportMessageId, reason);
        toast("Message reported to moderators", "success");
      }} />}
      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
      <ConfirmDialog />
      <Toaster />
    </div>
  );
}

export default function App() {
  const { user } = useAuth();
  const shell = <Shell key={user?.id} />;
  return (
    <div className="h-screen w-full overflow-hidden supports-[height:100dvh]:h-[100dvh]">
      <SocketProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/forgot-password" element={<AccountEmailPage key="request-reset" />} />
            <Route path="/reset-password" element={<AccountEmailPage key="reset" />} />
            <Route path="/verify-email" element={<AccountEmailPage key="verify" />} />
            <Route path="/c/:channelId" element={shell} />
            <Route path="/u/:username" element={shell} />
            <Route path="/settings" element={shell} />
            <Route path="/moderation" element={shell} />
            <Route path="*" element={shell} />
          </Routes>
        </BrowserRouter>
      </SocketProvider>
    </div>
  );
}
