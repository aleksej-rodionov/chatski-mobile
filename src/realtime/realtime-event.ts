import {conversationParticipantSchema, messageSchema} from '@/domain';
import {z} from 'zod';

const messageCreatedEventSchema = z.object({
  message: messageSchema,
  type: z.literal('message.created'),
});

const messageAckEventSchema = z.object({
  deduplicated: z.literal(true),
  message: messageSchema,
  requestId: z.string().optional(),
  type: z.literal('message.ack'),
});

const messageUpdatedEventSchema = z.object({
  message: messageSchema,
  type: z.literal('message.updated'),
});

const messageDeletedEventSchema = z.object({
  message: messageSchema,
  type: z.literal('message.deleted'),
});

const participantsAddedEventSchema = z.object({
  conversationId: z.string().uuid(),
  participants: z.array(conversationParticipantSchema),
  type: z.literal('participant.added'),
});

const participantLeftEventSchema = z.object({
  conversationId: z.string().uuid(),
  participant: conversationParticipantSchema,
  type: z.literal('participant.left'),
});

const errorEventSchema = z.object({
  error: z.object({code: z.string(), message: z.string()}),
  requestId: z.string().optional(),
  type: z.literal('error'),
});

export const realtimeEventSchema = z.discriminatedUnion('type', [
  messageCreatedEventSchema,
  messageAckEventSchema,
  messageUpdatedEventSchema,
  messageDeletedEventSchema,
  participantsAddedEventSchema,
  participantLeftEventSchema,
  errorEventSchema,
]);

export type RealtimeEventDto = z.input<typeof realtimeEventSchema>;
export type RealtimeEvent = z.output<typeof realtimeEventSchema>;
