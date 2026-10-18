import { Hash } from "lucide-react";
import { api } from "../api.js";

// Group room face: uploaded picture when set, the familiar indigo # tile
// otherwise. Same size contract as Avatar (px) and the same rounded-2xl/-lg
// radii as the call sites it replaces. `tileClass` lets the active sidebar
// row restyle the fallback tile — a set image ignores it.
export default function ChannelAvatar({ channel, size = 44, tileClass = "" }) {
  const dim = { width: size, height: size, minWidth: size, minHeight: size };
  const radius = size >= 40 ? "rounded-2xl" : "rounded-lg";
  if (channel?.imageUrl) {
    return (
      <img
        src={api.assetUrl(channel.imageUrl)}
        alt={channel.name ?? "Room"}
        loading="lazy"
        draggable={false}
        style={dim}
        className={`shrink-0 object-cover ring-1 ring-black/10 ${radius}`}
      />
    );
  }
  return (
    <span
      style={dim}
      className={`grid shrink-0 place-items-center ${radius} ${
        tileClass || "bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300"
      }`}
      aria-hidden
    >
      <Hash size={size >= 40 ? 20 : 15} />
    </span>
  );
}
