import {authenticatedRestClient} from '@/api';
import {conversationSchema, messagesPageSchema, type MessageCursor} from '@/domain';
import {z} from 'zod';

const conversationsResponseSchema = z.object({
  conversations: z.array(conversationSchema),
});
const conversationResponseSchema = z.object({conversation: conversationSchema});

export const conversationsApi = {
  list(signal?: AbortSignal) {
    return authenticatedRestClient.request('/conversations', {
      responseSchema: conversationsResponseSchema,
      signal,
    });
  },

  createDirect(participantId: string) {
    return authenticatedRestClient.request('/conversations/direct', {
      json: {participantId},
      method: 'POST',
      responseSchema: conversationResponseSchema,
    });
  },

  listMessages(conversationId: string, cursor?: MessageCursor | null, signal?: AbortSignal) {
    return authenticatedRestClient.request(`/conversations/${conversationId}/messages`, {
      query: cursor
        ? {
            beforeCreatedAt: cursor.beforeCreatedAt.toISOString(),
            beforeId: cursor.beforeId,
          }
        : undefined,
      responseSchema: messagesPageSchema,
      signal,
    });
  },
};
