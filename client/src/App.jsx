import { useCallback, useEffect, useRef, useState } from "react";
import { BrowserRouter, Routes, Route, useLocation, useNavigate, useParams } from "react-router-dom";
import { MessageCircleHeart } from "lucide-react";
import { useAuth } from "./context/AuthContext.jsx";
import { SocketProvider, useSocket } from "./context/SocketContext.jsx";
import { api } from "./api.js";
import { emitAck } from "./emitAck.js";
import AuthPage from "./components/AuthPage.jsx";
import Sidebar from "./components/Sidebar.jsx";
import ChatView from "./components/ChatView.jsx";
import Lightbox from "./components/Lightbox.jsx";
import SettingsModal from "./components/SettingsModal.jsx";
import NoteEditor from "./components/NoteEditor.jsx";
import CommandPalette, { rememberRecent } from "./components/CommandPalette.jsx";
import UserProfileCard from "./components/UserProfileCard.jsx";
import Toaster from "./components/Toaster.jsx";
import ConfirmDialog from "./components/ConfirmDialog.jsx";
import { confirmDialog } from "./lib/confirm.js";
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

// Merge a server-confirmed message into a list that may hold its optimistic
// twin: same id → replace; same clientId → swap temp for real; else append.
function reconcileList(list, real) {
  if (list.some((m) => m.id === real.id)) {
    return list.map((m) => (m.id === real.id ? { ...m, ...real } : m));
  }
  if (real.clientId) {
    const i = list.findIndex((m) => m.clientId === real.clientId);
    if (i >= 0) return list.map((m, idx) => (idx === i ? { ...real } : m));
  }
  return [...list, real];
}

function Shell() {
  const { user, loading } = useAuth();
  const { socket, connected } = useSocket() ?? {};
  const navigate = useNavigate();
  const location = useLocation();
  const { channelId: urlChannelId, username: profileHandle } = useParams();
  const onSettingsRoute = location.pathname === "/settings";

  // Logging out (or an expired session) must also leave protected routes such
  // as /settings. Without this, the sign-in screen sits on /settings and the
  // next successful login drops the user straight back into settings.
  useEffect(() => {
    if (!loading && !user && location.pathname !== "/") {
      navigate("/", { replace: true });
    }
  }, [loading, user, location.pathname, navigate]);

  const [channels, setChannels] = useState([]);
  const [channelsLoaded, setChannelsLoaded] = useState(false);
  const [users, setUsers] = useState([]);
  const [presence, setPresence] = useState({});
  const [activeId, setActiveId] = useState(null);
  const [messagesByChannel, setMessagesByChannel] = useState({});
  const [typingByChannel, setTypingByChannel] = useState({});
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
  // standalone note composer (opened from your own bubble in the Notes rail)
  const [noteEditorOpen, setNoteEditorOpen] = useState(false);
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
  // bumped whenever the social graph changes (follow/unfollow/etc.) so the
  // sidebar's "people you may know" rail refetches fresh suggestions
  const [peopleRefreshKey, setPeopleRefreshKey] = useState(0);
  const openLightbox = useCallback((att) => setLightbox(att), []);
  // Profile card data: painted instantly from what the app already knows,
  // then upgraded with the server's follow relation + counts — and re-pulled
  // after every follow/unfollow/accept so the buttons never go stale.
  const profileUserRef = useRef(null);
  profileUserRef.current = profileUser;
  const refreshProfileCard = useCallback(async (userId) => {
    if (!userId) return;
    try {
      const p = await api.userProfile(userId);
      setProfileUser((cur) =>
        cur && cur.id === p.user.id ? { ...cur, ...p.user, counts: p.counts, relation: p.relation } : cur
      );
    } catch {
      /* keep the lightweight version if the fetch dies */
    }
  }, []);
  const openProfile = useCallback(
    (sender) => {
      if (!sender?.id) return;
      // instant paint from the local users list, then enrich from the server
      const full = users.find((u) => u.id === sender.id);
      setProfileUser({ ...sender, ...full });
      refreshProfileCard(sender.id);
    },
    [users, refreshProfileCard]
  );
  // /u/:username — the shareable profile link opens the same card
  useEffect(() => {
    if (!user || !profileHandle) return;
    let alive = true;
    api
      .userProfile(profileHandle)
      .then((p) => {
        if (alive) setProfileUser({ ...p.user, counts: p.counts, relation: p.relation });
      })
      .catch(() => {
        if (alive) toast("User not found.", "error");
      });
    return () => {
      alive = false;
    };
  }, [profileHandle, user?.id]);

  const refreshChannels = useCallback(async () => {
    try {
      const { channels } = await api.channels();
      // newest activity first — keeps the list stable as messages land
      channels.sort(
        (a, b) =>
          new Date(b.lastMessage?.createdAt ?? b.createdAt ?? 0) -
          new Date(a.lastMessage?.createdAt ?? a.createdAt ?? 0)
      );
      setChannels(channels);
      setChannelsLoaded(true);
      // seed presence from payload
      setPresence((prev) => {
        const next = { ...prev };
        for (const c of channels) {
          for (const m of c.members ?? []) {
            if (!next[m.id]) next[m.id] = { status: m.status, lastSeen: m.lastSeen };
          }
          if (c.peer && !next[c.peer.id]) next[c.peer.id] = { status: c.peer.status, lastSeen: c.peer.lastSeen };
        }
        return next;
      });
    } catch (e) {
      console.error(e);
    }
  }, []);

  const refreshUsers = useCallback(async () => {
    try {
      const { users } = await api.users();
      setUsers(users);
    } catch (e) {
      console.error(e);
    }
  }, []);

  const refreshBlocks = useCallback(async () => {
    try {
      const { blocking } = await api.blocks();
      setBlockedUsers(blocking ?? []);
    } catch (e) {
      console.error(e);
    }
  }, []);

  // ---- social graph actions (profile card buttons) ----
  const runSocial = useCallback(
    async (fn) => {
      try {
        await fn();
      } catch (e) {
        toast(e.message, "error");
      } finally {
        // any graph change (follow/unfollow/accept/decline) reshuffles the
        // sidebar's "people you may know" rail — refetch it
        setPeopleRefreshKey((k) => k + 1);
      }
    },
    []
  );
  const handleFollow = useCallback(
    (id) => runSocial(async () => { await api.followUser(id); await refreshProfileCard(id); refreshUsers(); }),
    [runSocial, refreshProfileCard, refreshUsers]
  );
  const handleUnfollow = useCallback(
    (id) => runSocial(async () => { await api.unfollowUser(id); await refreshProfileCard(id); refreshUsers(); }),
    [runSocial, refreshProfileCard, refreshUsers]
  );
  const handleAcceptFollow = useCallback(
    (id) => runSocial(async () => { await api.acceptFollow(id); await refreshProfileCard(id); refreshUsers(); }),
    [runSocial, refreshProfileCard, refreshUsers]
  );
  const handleDeclineFollow = useCallback(
    (id) => runSocial(async () => { await api.declineFollow(id); await refreshProfileCard(id); refreshUsers(); }),
    [runSocial, refreshProfileCard, refreshUsers]
  );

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
    refreshUsers();
    refreshBlocks();
  }, [user, refreshChannels, refreshUsers, refreshBlocks]);

  // join active room + fetch history + mark read
  useEffect(() => {
    if (!socket || !activeId) return;
    socket.emit("join_room", activeId);
    api
      .messages(activeId)
      .then(({ messages, hasMore }) => {
        setMessagesByChannel((prev) => ({ ...prev, [activeId]: dedupeMessages(messages) }));
        setPageInfo((prev) => ({ ...prev, [activeId]: { hasMore: !!hasMore } }));
        // REST read already records receipts AND broadcasts messages_read —
        // no need to also emit mark_read (that double the writes + fan-out)
        return api.markRead(activeId).catch(() => {});
      })
      .catch(console.error);
    return () => socket.emit("leave_room", activeId);
  }, [socket, activeId]);

  // navigate to a conversation (null → home). Declared up here because the
  // socket-wiring effect below lists it in its dependency array, which is
  // evaluated during render — a later `const` would hit the temporal dead zone.
  const selectChannel = useCallback((id) => navigate(id ? `/c/${id}` : "/"), [navigate]);

  // socket event wiring
  useEffect(() => {
    if (!socket) return;

    const onMessage = (msg) => {
      const mine = msg.senderId === user?.id;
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
        [msg.channelId]: dedupeMessages(reconcileList(prev[msg.channelId] ?? [], msg)),
      }));
      if (!firstDelivery) return;
      const chan = channelsRef.current.find((c) => c.id === msg.channelId);
      setChannels((prev) =>
        prev.map((c) => {
          if (c.id !== msg.channelId) return c;
          const isActive = activeIdRef.current === c.id;
          return {
            ...c,
            lastMessage: msg,
            unread: isActive || mine ? c.unread : (c.unread ?? 0) + 1,
          };
        })
      );
      // muted conversations still badge, but stay silent
      if (!mine && !chan?.muted) {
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
            new Notification(msg.sender?.username ?? "Hearth", { body: body.slice(0, 120) });
          }
        } catch {}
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
      const chan = channelsRef.current.find((c) => c.id === cid);
      if (!chan?.muted) return;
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

    const onPresence = ({ userId: uid, status, lastSeen, statusEmoji, statusText, statusClearAt }) => {
      // merge rather than replace: connect-time emissions may omit the
      // custom-status fields, and those must not erase ones we already have
      const extra =
        statusEmoji !== undefined || statusText !== undefined || statusClearAt !== undefined
          ? { statusEmoji, statusText, statusClearAt }
          : {};
      setPresence((prev) => ({ ...prev, [uid]: { status, lastSeen, ...extra } }));
      setUsers((prev) => prev.map((u) => (u.id === uid ? { ...u, status, lastSeen, ...extra } : u)));
      setChannels((prev) =>
        prev.map((c) => ({
          ...c,
          peer: c.peer?.id === uid ? { ...c.peer, status, lastSeen, ...extra } : c.peer,
          members: (c.members ?? []).map((m) => (m.id === uid ? { ...m, status, lastSeen, ...extra } : m)),
        }))
      );
    };

    const onChannelNew = ({ channelId } = {}) => {
      refreshChannels();
      refreshUsers();
      // newly added members never joined the room — join it now so live
      // messages arrive without waiting for a reconnect
      if (channelId && socket) socket.emit("join_room", channelId);
    };

    const onChannelUpdated = () => {
      refreshChannels();
    };

    const onChannelRemoved = ({ channelId } = {}) => {
      if (!channelId) return;
      socket.emit("leave_room", channelId);
      if (activeIdRef.current === channelId) selectChannel(null);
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
    const onConnect = () => {
      refreshChannels();
      refreshUsers();
      const id = activeIdRef.current;
      if (id) {
        socket.emit("join_room", id);
        api
          .messages(id)
          .then(({ messages, hasMore }) => {
            setMessagesByChannel((prev) => ({ ...prev, [id]: dedupeMessages(messages) }));
            setPageInfo((prev) => ({ ...prev, [id]: { ...prev[id], hasMore: !!hasMore } }));
          })
          .catch(() => {});
      }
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

    // follow-graph live updates: refresh the directory, re-pull an open
    // profile card, and announce incoming follows (your own stay quiet)
    const onFollow = async ({ actorId, targetId, state, actorUsername }) => {
      refreshUsers();
      const cur = profileUserRef.current;
      if (cur && (cur.id === actorId || cur.id === targetId)) refreshProfileCard(cur.id);
      if (actorId && actorId !== user?.id && (state === "accepted" || state === "pending")) {
        toast(
          state === "pending"
            ? `${actorUsername ?? "Someone"} sent you a follow request`
            : `${actorUsername ?? "Someone"} started following you`,
          "success"
        );
      }
    };

    socket.on("receive_message", onMessage);
    socket.on("mention", onMention);
    socket.on("message:pin", onPin);
    socket.on("message_updated", onUpdated);
    socket.on("message_deleted", onDeleted);
    socket.on("reaction_updated", onReaction);
    socket.on("poll_updated", onPoll);
    socket.on("typing", onTyping);
    socket.on("messages_read", onRead);
    socket.on("presence:update", onPresence);
    socket.on("channel:new", onChannelNew);
    socket.on("channel:updated", onChannelUpdated);
    socket.on("channel:removed", onChannelRemoved);
    socket.on("follow:updated", onFollow);
    socket.on("connect", onConnect);
    return () => {
      socket.off("receive_message", onMessage);
      socket.off("mention", onMention);
      socket.off("message:pin", onPin);
      socket.off("message_updated", onUpdated);
      socket.off("message_deleted", onDeleted);
      socket.off("reaction_updated", onReaction);
      socket.off("poll_updated", onPoll);
      socket.off("typing", onTyping);
      socket.off("messages_read", onRead);
      socket.off("presence:update", onPresence);
      socket.off("channel:new", onChannelNew);
      socket.off("channel:updated", onChannelUpdated);
      socket.off("channel:removed", onChannelRemoved);
      socket.off("follow:updated", onFollow);
      socket.off("connect", onConnect);
    };
  }, [socket, user?.id, refreshChannels, refreshUsers, selectChannel, refreshProfileCard]);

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
    };
    navigator.serviceWorker.addEventListener("message", onSwMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onSwMessage);
  }, [selectChannel]);

  // apply a channel open to the UI state (badge clear + unread anchor)
  const openChannel = useCallback((id) => {
    setActiveId(id);
    rememberRecent(id); // feeds the palette's "Recent" section
    setChannels((prev) => prev.map((c) => (c.id === id ? { ...c, unread: 0, mentions: 0 } : c)));
    // capture the unread anchor before mark-read wipes the counts
    const c = channelsRef.current.find((x) => x.id === id);
    setUnreadAnchor(
      c && (c.unread ?? 0) > 0 && c.firstUnreadId ? { channelId: id, messageId: c.firstUnreadId, count: c.unread } : null
    );
  }, []);

  // URL → state: deep links, refresh, and the Back/Forward buttons all
  // resolve through here. Selecting a chat is a navigation (selectChannel).
  useEffect(() => {
    if (!user || !channelsLoaded) return;
    if (!urlChannelId) {
      setActiveId(null);
      return;
    }
    if (channelsRef.current.some((c) => c.id === urlChannelId)) openChannel(urlChannelId);
    else navigate("/", { replace: true }); // not one of our conversations
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, channelsLoaded, urlChannelId]);

  // Cmd/Ctrl+K toggles the command palette from anywhere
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
        setJumpId(anchor);
        clearTimeout(jumpTimerRef.current);
        jumpTimerRef.current = setTimeout(() => setJumpId((cur) => (cur === anchor ? null : cur)), 2600);
      } catch (e) {
        console.error(e);
      }
    },
    [selectChannel]
  );

  const handleNewDM = useCallback(
    async (peerId) => {
      try {
        const { channel } = await api.createDM(peerId);
        await refreshChannels();
        socket?.emit("join_room", channel.id);
        socket?.emit("channel_created", { channelId: channel.id, memberIds: [peerId] });
        selectChannel(channel.id);
      } catch (e) {
        toast(e.message || "Couldn't start that chat", "error");
        throw e;
      }
    },
    [refreshChannels, socket, selectChannel]
  );

  const handleNewGroup = useCallback(
    async (name, memberIds) => {
      try {
        const { channel } = await api.createGroup(name, memberIds);
        await refreshChannels();
        socket?.emit("join_room", channel.id);
        socket?.emit("channel_created", { channelId: channel.id, memberIds });
        selectChannel(channel.id);
        toast(`Group “${name}” created`, "success");
      } catch (e) {
        toast(e.message || "Couldn't create group", "error");
        throw e;
      }
    },
    [refreshChannels, socket, selectChannel]
  );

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
          toast("Edit didn't go through — try again", "error");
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
          toast("Delete didn't go through — try again", "error");
        }
      } else {
        const { message } = await api.deleteMessage(messageId);
        upsertMessage(message);
      }
    },
    [socket, upsertMessage]
  );

  const handleToggleReaction = useCallback(
    async (messageId, emoji) => {
      if (socket?.connected) {
        socket.emit("toggle_reaction", { messageId, emoji }, (payload) => {
          if (payload?.messageId) {
            const { messageId: mid, channelId, reactions } = payload;
            setMessagesByChannel((prev) => ({
              ...prev,
              [channelId]: (prev[channelId] ?? []).map((m) =>
                m.id === mid ? { ...m, reactions } : m
              ),
            }));
          }
        });
      } else {
        const { messageId: mid, channelId, reactions } = await api.toggleReaction(messageId, emoji);
        setMessagesByChannel((prev) => ({
          ...prev,
          [channelId]: (prev[channelId] ?? []).map((m) =>
            m.id === mid ? { ...m, reactions } : m
          ),
        }));
      }
    },
    [socket]
  );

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
    setMessagesByChannel((prev) => ({
      ...prev,
      [temp.channelId]: [...(prev[temp.channelId] ?? []), temp],
    }));
  }, []);

  const handleAcked = useCallback((clientId, real) => {
    if (!real?.id) return;
    playSend();
    setMessagesByChannel((prev) => ({
      ...prev,
      [real.channelId]: dedupeMessages(reconcileList(prev[real.channelId] ?? [], real)),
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

  const handleFailed = useCallback((clientId, reason) => {
    toast(reason || "Message not delivered — tap Retry", "error");
    setMessagesByChannel((prev) => {
      const next = {};
      for (const [cid, list] of Object.entries(prev)) {
        next[cid] = list.map((m) =>
          m.clientId === clientId ? { ...m, pending: false, failed: true } : m
        );
      }
      return next;
    });
  }, []);

  // ---- moderation: block users, report messages ----
  const handleToggleBlock = useCallback(
    async (peerId, block) => {
      // optimistic — the directory list re-syncs once the server confirms
      setBlockedUsers((prev) =>
        block ? [...prev.filter((u) => u.id !== peerId), { id: peerId }] : prev.filter((u) => u.id !== peerId)
      );
      try {
        if (block) await api.blockUser(peerId);
        else await api.unblockUser(peerId);
        await refreshUsers(); // blocked users leave the directory
        toast(block ? "User blocked" : "User unblocked", "success");
      } catch (e) {
        await refreshBlocks(); // resync on failure
        toast(e.message || "Couldn't update block", "error");
      }
    },
    [refreshUsers, refreshBlocks]
  );

  const handleReport = useCallback(
    async (messageId) => {
      try {
        await api.reportMessage(messageId);
        toast("Message reported to moderators", "success");
      } catch (e) {
        toast(e.message || "Couldn't report the message", "error");
      }
    },
    []
  );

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

  const handleDeleteChannel = useCallback(
    async (channelId) => {
      const c = channelsRef.current.find((x) => x.id === channelId);
      if (!c || c.isGroup) return; // groups leave, they don't get deleted
      const ok = await confirmDialog({
        title: "Delete this conversation?",
        message: `Your conversation with ${c.name} — messages, receipts, everything — is removed for both of you. This can't be undone.`,
        confirmLabel: "Delete conversation",
        cancelLabel: "Keep it",
        danger: true,
      });
      if (!ok) return;
      try {
        await api.deleteChannel(channelId);
        // live cleanup also arrives via channel:removed; do it locally too
        setChannels((prev) => prev.filter((x) => x.id !== channelId));
        if (activeIdRef.current === channelId) selectChannel(null);
        toast("Conversation deleted", "success");
      } catch (e) {
        toast(e.message || "Couldn't delete the conversation", "error");
      }
    },
    [selectChannel]
  );

  const handleRetry = useCallback(
    async (msg) => {
      const { clientId, channelId, content, attachment, poll } = msg;
      // attachment-only AND poll-only messages are retryable too
      if (!clientId || (!content && !attachment && !poll)) return;
      setMessagesByChannel((prev) => ({
        ...prev,
        [channelId]: (prev[channelId] ?? []).map((m) =>
          m.clientId === clientId ? { ...m, pending: true, failed: false } : m
        ),
      }));
      try {
        const real = await emitAck(socket, "send_message", {
          channelId,
          content,
          clientId,
          ...(attachment ? { attachment } : {}),
          // keep the quote-reply when retrying a failed reply
          ...(msg.replyTo?.id ? { replyToId: msg.replyTo.id } : {}),
          // server re-validates the draft, so hand back plain strings
          ...(poll
            ? { poll: { question: poll.question, options: (poll.options ?? []).map((o) => o.text) } }
            : {}),
        });
        if (real?.id) handleAcked(clientId, real);
        else handleFailed(clientId, real?.error);
      } catch {
        handleFailed(clientId);
      }
    },
    [socket, handleAcked, handleFailed]
  );

  const handleDiscard = useCallback((clientId) => {
    setMessagesByChannel((prev) => {
      const next = {};
      for (const [cid, list] of Object.entries(prev)) {
        next[cid] = list.filter((m) => m.clientId !== clientId);
      }
      return next;
    });
  }, []);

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
        if (!file.type?.startsWith("image/")) throw new Error("Pick an image file (PNG, JPG, GIF or WebP).");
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
      await refreshUsers();
    },
    [refreshChannels, refreshUsers]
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
    document.title = n > 0 ? `(${n}) Hearth — Real-time Chat` : "Hearth — Real-time Chat";
  }, [channels]);

  if (loading) {
    return (
      <div className="grid h-full place-items-center bg-app">
        <div className="w-full max-w-md px-6">
          <div className="flex items-center gap-3.5">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-blue-500 to-blue-700 text-white shadow-lg shadow-blue-500/30 glow-accent">
              <MessageCircleHeart size={21} strokeWidth={2.2} />
            </span>
            <div className="flex-1 space-y-2">
              <div className="skeleton h-4 w-36 rounded-full" />
              <div className="skeleton h-3 w-52 rounded-full" />
            </div>
          </div>
          <div className="mt-7 space-y-2.5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-3.5 rounded-2xl border border-line/70 bg-panel/80 p-3.5">
                <div className="skeleton h-10 w-10 rounded-xl" />
                <div className="flex-1 space-y-2">
                  <div className="skeleton h-3.5 w-2/5 rounded-full" />
                  <div className="skeleton h-2.5 w-3/5 rounded-full" />
                </div>
              </div>
            ))}
          </div>
          <p className="mt-5 text-center text-[11px] font-semibold text-blue-400">Connecting to Hearth workspace…</p>
        </div>
      </div>
    );
  }

  if (!user) return <AuthPage />;

  if (onSettingsRoute) {
    return (
      <div className="h-full">
        <SettingsModal
          page
          onClose={closeSettings}
          connected={connected}
          blockedUsers={blockedUsers}
          onUnblock={(peerId) => handleToggleBlock(peerId, false)}
        />
        <ConfirmDialog />
        <Toaster />
      </div>
    );
  }

  const active = channels.find((c) => c.id === activeId) ?? null;
  const messages = activeId ? messagesByChannel[activeId] ?? [] : [];
  const typingUsers = activeId ? typingByChannel[activeId] ?? [] : [];

  return (
    <div className="workspace flex h-full bg-app text-ink antialiased">
      {/* conversation list — full screen on mobile when nothing selected */}
      <div
        className={`h-full w-full min-h-0 shrink-0 overflow-hidden border-r border-line/80 bg-shell shadow-[8px_0_30px_-28px_rgb(15_23_42/0.55)] md:w-[292px] lg:w-[320px] xl:w-[344px] ${
          activeId ? "hidden md:block" : "block"
        }`}
      >
        <Sidebar
          channels={channels}
          activeId={activeId}
          onSelect={selectChannel}
          onNewDM={handleNewDM}
          onNewGroup={handleNewGroup}
          onJumpToMessage={jumpToMessage}
          onMarkRead={handleMarkRead}
          onMarkAllRead={handleMarkAllRead}
          onToggleMute={handleToggleMute}
          onToggleArchive={handleToggleArchive}
          onDeleteChannel={handleDeleteChannel}
          presence={presence}
          connected={connected}
          typingByChannel={typingByChannel}
          onOpenSettings={openSettings}
          onOpenNote={() => setNoteEditorOpen(true)}
          onOpenProfile={openProfile}
          peopleRefreshKey={peopleRefreshKey}
        />
      </div>

      {/* active chat — full screen on mobile when selected */}
      <div className={`chat-bg h-full min-w-0 flex-1 ${activeId ? "block" : "hidden md:block"}`}>
        <ChatView
          channel={active}
          onOpenSearch={() => setPaletteOpen(true)}
          messages={messages}
          pageInfo={pageInfo[activeId] ?? {}}
          loadingOlder={!!loadingOlder[activeId]}
          onLoadOlder={loadOlder}
          loadingNewer={!!loadingNewer[activeId]}
          onLoadNewer={loadNewer}
          jumpId={jumpId}
          onJumpToMessage={jumpToMessage}
          unreadAnchor={unreadAnchor && unreadAnchor.channelId === activeId ? unreadAnchor : null}
          onOpenImage={openLightbox}
          onOpenProfile={openProfile}
          meId={user.id}
          meUsername={user.username}
          meIsAdmin={!!user.isAdmin}
          socket={socket}
          typingUsers={typingUsers}
          presence={presence}
          connected={connected}
          onBack={() => selectChannel(null)}
          onEdit={handleEdit}
          onDelete={handleDelete}
          onReport={handleReport}
          onToggleReaction={handleToggleReaction}
          onPending={handlePending}
          onAcked={handleAcked}
          onFailed={handleFailed}
          onRetry={handleRetry}
          onDiscard={handleDiscard}
          users={users}
          onRename={handleRename}
          onSetImage={handleSetChannelImage}
          onTogglePin={handleTogglePin}
          onAddMembers={handleAddMembers}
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
        />
      </div>
      {lightbox && <Lightbox att={lightbox} onClose={() => setLightbox(null)} />}
      {user && (
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          channels={channels}
          users={users}
          active={active}
          presence={presence}
          onJump={selectChannel}
          onNewDM={handleNewDM}
          onMarkAllRead={handleMarkAllRead}
          onJumpToMessage={jumpToMessage}
          onToggleMute={handleToggleMute}
          onToggleArchive={handleToggleArchive}
          onOpenSettings={openSettings}
        />
      )}
      {profileUser && (
        <UserProfileCard
          user={profileUser}
          meId={user.id}
          sharedChannels={channels.filter((c) => c.members?.some((m) => m.id === profileUser.id))}
          blocked={blockedUsers.some((u) => u.id === profileUser.id)}
          onClose={() => setProfileUser(null)}
          onMessage={(peerId) => {
            setProfileUser(null);
            handleNewDM(peerId);
          }}
          onToggleBlock={(block) => handleToggleBlock(profileUser.id, block)}
          onFollow={handleFollow}
          onUnfollow={handleUnfollow}
          onAcceptFollow={handleAcceptFollow}
          onDeclineFollow={handleDeclineFollow}
        />
      )}
      {noteEditorOpen && <NoteEditor onClose={() => setNoteEditorOpen(false)} />}
      <ConfirmDialog />
      <Toaster />
    </div>
  );
}

export default function App() {
  return (
    <div className="h-screen w-full overflow-hidden supports-[height:100dvh]:h-[100dvh]">
      <SocketProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/c/:channelId" element={<Shell />} />
            <Route path="/u/:username" element={<Shell />} />
            <Route path="/settings" element={<Shell />} />
            <Route path="*" element={<Shell />} />
          </Routes>
        </BrowserRouter>
      </SocketProvider>
    </div>
  );
}
