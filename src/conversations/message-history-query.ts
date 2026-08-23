export const messageHistoryQueryKey = (conversationId: string) =>
  ['conversations', conversationId, 'messages'] as const;
