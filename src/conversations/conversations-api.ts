import {authenticatedRestClient} from '@/api';
import {conversationSchema} from '@/domain';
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
};
