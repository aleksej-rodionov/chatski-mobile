import {messageSchema} from '@/domain';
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

const errorEventSchema = z.object({
  error: z.object({code: z.string(), message: z.string()}),
  requestId: z.string().optional(),
  type: z.literal('error'),
});

export const realtimeEventSchema = z.discriminatedUnion('type', [
  messageCreatedEventSchema,
  messageAckEventSchema,
  errorEventSchema,
]);

export type RealtimeEventDto = z.input<typeof realtimeEventSchema>;
export type RealtimeEvent = z.output<typeof realtimeEventSchema>;
