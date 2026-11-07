import { Hash, Users } from "lucide-react";
import { api } from "../api.js";

// Group room face: uploaded picture when set, modern royal blue # tile otherwise.
export default function ChannelAvatar({ channel, size = 44, tileClass = "" }) {
  const dim = { width: size, height: size, minWidth: size, minHeight: size };
  const radius = size >= 40 ? "rounded-2xl" : "rounded-xl";
  if (channel?.imageUrl) {
    return (
      <img
        src={api.assetUrl(channel.imageUrl)}
        alt={channel.name ?? "Room"}
        loading="lazy"
        draggable={false}
        style={dim}
        className={`shrink-0 object-cover ring-1 ring-black/30 dark:ring-blue-500/20 shadow-sm ${radius}`}
      />
    );
  }
  return (
    <span
      style={dim}
      className={`grid shrink-0 place-items-center transition-all ${radius} ${
        tileClass || "bg-gradient-to-br from-blue-600/20 to-blue-900/40 text-blue-400 border border-blue-500/25 shadow-sm"
      }`}
      aria-hidden
    >
      <Hash size={size >= 40 ? 20 : 16} strokeWidth={2.2} />
    </span>
  );
}
