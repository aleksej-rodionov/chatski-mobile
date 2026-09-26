export const conversationsQueryKey = ['conversations'] as const;

export const messageHistoryQueryKey = (conversationId: string) =>
  [...conversationsQueryKey, conversationId, 'messages'] as const;
