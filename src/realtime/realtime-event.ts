import {messageSchema} from '@/domain';
import {z} from 'zod';

const messageCreatedEventSchema = z.object({
  message: messageSchema,
  type: z.literal('message.created'),
});

const messageAckEventSchema = z.object({
  clientMessageId: z.uuid(),
  conversationId: z.uuid(),
  messageId: z.uuid(),
  type: z.literal('message.ack'),
});

export const realtimeEventSchema = z.discriminatedUnion('type', [
  messageCreatedEventSchema,
  messageAckEventSchema,
]);

export type RealtimeEventDto = z.input<typeof realtimeEventSchema>;
export type RealtimeEvent = z.output<typeof realtimeEventSchema>;
