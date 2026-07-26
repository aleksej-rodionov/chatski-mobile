import {z} from 'zod';

import {dateSchema, uuidSchema} from './shared';

export const messageCursorSchema = z.object({
  beforeCreatedAt: dateSchema,
  beforeId: uuidSchema,
});

export type MessageCursorDto = z.input<typeof messageCursorSchema>;
export type MessageCursor = z.output<typeof messageCursorSchema>;
