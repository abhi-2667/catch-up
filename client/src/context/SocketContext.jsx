import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { io } from "socket.io-client";
import { useAuth } from "./AuthContext.jsx";

const SocketContext = createContext(null);
const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || "";

export function SocketProvider({ children }) {
  const { user } = useAuth();
  const userId = user?.id;
  const [socket, setSocket] = useState(null);
  const [socketOwnerId, setSocketOwnerId] = useState(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!userId) {
      setSocket(null);
      setConnected(false);
      return;
    }
    const s = io(SOCKET_URL || undefined, {
      // The server authenticates the handshake from the httpOnly session
      // cookie. withCredentials is required for cross-origin dev setups.
      withCredentials: true,
      transports: ["websocket", "polling"],
    });
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);
    const onConnectError = (err) => {
      setConnected(false);
      // Revoked session / expired cookie: don't loop reconnect forever; drop
      // the shell back to the auth screen.
      if (/unauthorized|missing token|unknown user|invalid token/i.test(err?.message ?? "")) {
        window.dispatchEvent(new Event("hearth:unauthorized"));
      }
    };
    s.on("connect", onConnect);
    s.on("disconnect", onDisconnect);
    s.on("connect_error", onConnectError);
    setSocket(s);
    setSocketOwnerId(userId);
    return () => {
      s.off("connect", onConnect);
      s.off("disconnect", onDisconnect);
      s.off("connect_error", onConnectError);
      s.disconnect();
    };
  }, [userId]);

  const value = useMemo(() => ({
    socket: socketOwnerId === userId ? socket : null,
    connected: socketOwnerId === userId && connected,
  }), [socket, connected, socketOwnerId, userId]);
  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
}

export function useSocket() {
  return useContext(SocketContext);
}
