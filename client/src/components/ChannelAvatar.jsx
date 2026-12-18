import { api } from "../api.js";
import { initialsOf } from "./Avatar.jsx";

const groupHues = ["teal", "lilac", "clay", "blue", "sage", "rose"];

export function groupHue(channel) {
  const key = channel?.id ?? channel?.name ?? "";
  let hash = 0;
  for (const letter of key) hash = (hash * 31 + letter.codePointAt(0)) >>> 0;
  return groupHues[hash % groupHues.length];
}

export default function ChannelAvatar({ channel, size = 44, singleInitial = false }) {
  const dim = { width: size, height: size, minWidth: size, minHeight: size };
  const radius = singleInitial ? "rounded-xl" : size >= 40 ? "rounded-2xl" : "rounded-xl";
  if (channel?.imageUrl) {
    return (
      <img
        src={api.assetUrl(channel.imageUrl)}
        alt={channel.name ?? "Group"}
        loading="lazy"
        draggable={false}
        style={dim}
        className={`shrink-0 object-cover ring-1 ring-line shadow-sm ${radius}`}
      />
    );
  }
  return (
    <span
      style={dim}
      className={"group-avatar grid shrink-0 place-items-center " + radius}
      data-group-hue={groupHue(channel)}
      aria-hidden
    >
      <span className="font-display font-semibold" style={{ fontSize: Math.max(11, size * 0.36) }}>{(singleInitial ? initialsOf(channel?.name)[0] : initialsOf(channel?.name)) || "G"}</span>
    </span>
  );
}
