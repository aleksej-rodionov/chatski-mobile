import {authenticatedRestClient} from '@/api';
import {conversationSchema, messageSchema, messagesPageSchema, type MessageCursor} from '@/domain';
import {z} from 'zod';

const conversationsResponseSchema = z.object({
  conversations: z.array(conversationSchema),
});
const conversationResponseSchema = z.object({conversation: conversationSchema});
const messageResponseSchema = z.object({message: messageSchema});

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

  createGroup(participantIds: string[]) {
    return authenticatedRestClient.request('/conversations', {
      json: {participantIds},
      method: 'POST',
      responseSchema: conversationResponseSchema,
    });
  },

  get(conversationId: string, signal?: AbortSignal) {
    return authenticatedRestClient.request(`/conversations/${conversationId}`, {
      responseSchema: conversationResponseSchema,
      signal,
    });
  },

  addParticipants(conversationId: string, participantIds: string[]) {
    return authenticatedRestClient.request(`/conversations/${conversationId}/participants`, {
      json: {participantIds},
      method: 'POST',
      responseSchema: conversationResponseSchema,
    });
  },

  leave(conversationId: string) {
    return authenticatedRestClient.request(`/conversations/${conversationId}/participants/me`, {
      method: 'DELETE',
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

  markRead(conversationId: string) {
    return authenticatedRestClient.request(`/conversations/${conversationId}/read`, {
      method: 'POST',
    });
  },

  sendMessage(
    {
      clientMessageId,
      content,
      conversationId,
    }: {
      clientMessageId: string;
      content: string;
      conversationId: string;
    },
    signal?: AbortSignal,
  ) {
    return authenticatedRestClient.request(`/conversations/${conversationId}/messages`, {
      json: {clientMessageId, content},
      method: 'POST',
      responseSchema: messageResponseSchema,
      signal,
    });
  },
};
