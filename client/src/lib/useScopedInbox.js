import { useEffect, useRef, useState } from "react";
import { api } from "../api.js";

export function useScopedInbox({ enabled, view = "all", q = "", onChannels }) {
  const key = enabled ? JSON.stringify([view, q]) : "";
  const request = useRef(null);
  const [state, setState] = useState({ key: "", channels: [], cursor: null, pending: false, error: false });

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const scope = { controller, cursor: null, running: false, load: null };
    scope.load = async (append = false) => {
      if (scope.running || controller.signal.aborted) return;
      scope.running = true;
      setState((previous) => ({
        key, channels: append ? previous.channels : [],
        cursor: scope.cursor, pending: true, error: false,
      }));
      try {
        const { channels, nextCursor } = await api.channelsPage({
          view, q, cursor: append ? scope.cursor : null, signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        scope.cursor = nextCursor;
        onChannels?.(channels);
        setState((previous) => {
          const byId = new Map((append ? previous.channels : []).map((channel) => [channel.id, channel]));
          for (const channel of channels) byId.set(channel.id, channel);
          return { key, channels: [...byId.values()], cursor: nextCursor, pending: false, error: false };
        });
      } catch {
        if (!controller.signal.aborted) setState((previous) => ({ ...previous, pending: false, error: true }));
      } finally {
        scope.running = false;
      }
    };
    request.current = scope;
    const timer = window.setTimeout(() => scope.load(), q ? 200 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      request.current = null;
    };
  }, [key, view, q, onChannels]);

  const current = state.key === key ? state : { channels: [], cursor: null, pending: !!key, error: false };
  return { ...current, loadMore: () => request.current?.load(true), retry: () => request.current?.load(!!current.cursor) };
}
