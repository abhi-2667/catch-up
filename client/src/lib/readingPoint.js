export function afterReadingPoint(channel) {
  if (!channel.readingPoint) return "";
  const latest = Math.max(channel.latestSequence ?? 0, channel.lastMessage?.sequence ?? 0);
  const count = Math.max(0, latest - channel.readingPoint.sequence);
  return count === 0 ? "At the latest message" : count + (count === 1 ? " message after" : " messages after");
}
