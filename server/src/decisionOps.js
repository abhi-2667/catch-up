export const decisionFields = {
  decisionAt: true,
  decisionById: true,
  decisionOwnerId: true,
  decisionDueOn: true,
  decisionCompletedAt: true,
  decisionOutcome: true,
};

export const decisionSelect = {
  id: true,
  channelId: true,
  content: true,
  ...decisionFields,
  attachment: { select: { name: true } },
  poll: { select: { question: true } },
  decisionBy: { select: { username: true } },
  decisionOwner: { select: { id: true, username: true } },
};

export function decisionMembership(userId) {
  return { isGroup: true, members: { some: { userId, hiddenAt: null } } };
}
