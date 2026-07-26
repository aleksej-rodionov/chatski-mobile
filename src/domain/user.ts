import {z} from 'zod';

import {dateSchema, uuidSchema} from './shared';

export const userSummarySchema = z.object({
  id: uuidSchema,
  username: z.string(),
});

export const conversationUserSchema = userSummarySchema;

export const userSchema = userSummarySchema.extend({
  email: z.email(),
  emailVerified: z.boolean(),
  createdAt: dateSchema,
  updatedAt: dateSchema,
});

export type UserSummaryDto = z.input<typeof userSummarySchema>;
export type UserSummary = z.output<typeof userSummarySchema>;
export type ConversationUserDto = UserSummaryDto;
export type ConversationUser = UserSummary;
export type UserDto = z.input<typeof userSchema>;
export type User = z.output<typeof userSchema>;
