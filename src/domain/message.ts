import {z} from 'zod';

import {messageCursorSchema} from './cursor';
import {dateSchema, uuidSchema} from './shared';
import {conversationUserSchema} from './user';

export const messageSchema = z.object({
  id: uuidSchema,
  clientMessageId: uuidSchema,
  conversationId: uuidSchema,
  senderId: uuidSchema,
  sender: conversationUserSchema,
  content: z.string(),
  createdAt: dateSchema,
  updatedAt: dateSchema,
  deletedAt: dateSchema.nullable(),
});

export const messagesPageSchema = z.object({
  messages: z.array(messageSchema),
  nextCursor: messageCursorSchema.nullable(),
});

export type MessageDto = z.input<typeof messageSchema>;
export type Message = z.output<typeof messageSchema>;
export type MessagesPageDto = z.input<typeof messagesPageSchema>;
export type MessagesPage = z.output<typeof messagesPageSchema>;
