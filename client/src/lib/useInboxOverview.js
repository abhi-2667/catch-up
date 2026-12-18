import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { localDay } from "../components/FollowUpSchedule.jsx";

const refreshEvents = [
  "receive_message", "messages_read", "reading:updated", "message:decision",
  "message_deleted", "channel:updated", "channel:removed", "channel:new", "connect",
];

export function useInboxOverview({ userId, enabled, socket, followUpVersion }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    if (!userId || !enabled) return;
    let request;
    let timer;
    function load() {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      setPending(true);
      setError(null);
      api.inboxOverview(localDay(), controller.signal).then((data) => {
        if (!controller.signal.aborted) setResult({ userId, data });
      }).catch(() => {
        if (!controller.signal.aborted) setError({ userId });
      }).finally(() => {
        if (!controller.signal.aborted) setPending(false);
      });
    }
    function schedule() {
      window.clearTimeout(timer);
      timer = window.setTimeout(load, 450);
    }
    load();
    for (const event of refreshEvents) socket?.on(event, schedule);
    window.addEventListener("focus", schedule);
    const interval = window.setInterval(() => { if (!document.hidden) schedule(); }, 60_000);
    return () => {
      request?.abort();
      window.clearTimeout(timer);
      window.clearInterval(interval);
      for (const event of refreshEvents) socket?.off(event, schedule);
      window.removeEventListener("focus", schedule);
    };
  }, [userId, enabled, socket, followUpVersion, attempt]);

  const data = result && result.userId === userId ? result.data : null;
  const failed = !!error && error.userId === userId;
  return {
    data,
    error: failed,
    pending: enabled && (pending || (!data && !failed)),
    refresh,
  };
}
