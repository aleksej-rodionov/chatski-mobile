import {z} from 'zod';

import {dateSchema, uuidSchema} from './shared';
import {conversationUserSchema} from './user';

export const conversationTypeSchema = z.enum(['DIRECT', 'GROUP']);

export const conversationParticipantSchema = conversationUserSchema.extend({
  joinedAt: dateSchema,
});

export const conversationSchema = z.object({
  id: uuidSchema,
  creatorId: uuidSchema,
  type: conversationTypeSchema,
  unreadCount: z.number().int().nonnegative(),
  creator: conversationUserSchema,
  participants: z.array(conversationParticipantSchema),
  createdAt: dateSchema,
  updatedAt: dateSchema,
});

export type ConversationType = z.infer<typeof conversationTypeSchema>;
export type ConversationParticipantDto = z.input<typeof conversationParticipantSchema>;
export type ConversationParticipant = z.output<typeof conversationParticipantSchema>;
export type ConversationDto = z.input<typeof conversationSchema>;
export type Conversation = z.output<typeof conversationSchema>;
