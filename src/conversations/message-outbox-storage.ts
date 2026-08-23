import AsyncStorage from '@react-native-async-storage/async-storage';
import {dateSchema, uuidSchema} from '@/domain/shared';
import {z} from 'zod';

const OUTBOX_STORAGE_KEY_PREFIX = 'chatski:message-outbox:v1';

const storedOutgoingMessageSchema = z.object({
  attemptCount: z.number().int().nonnegative(),
  clientMessageId: uuidSchema,
  content: z.string().min(1),
  conversationId: uuidSchema,
  createdAt: dateSchema,
  lastError: z.string().optional(),
  ownerId: uuidSchema,
  status: z.enum(['queued', 'sending', 'failed']),
  updatedAt: dateSchema,
});

const storedOutgoingMessagesSchema = z.array(storedOutgoingMessageSchema);

export type OutgoingMessageStatus = 'failed' | 'queued' | 'sending';

export type OutgoingMessage = z.output<typeof storedOutgoingMessageSchema>;

type KeyValueStorage = {
  getItem(key: string): Promise<string | null>;
  removeItem(key: string): Promise<void>;
  setItem(key: string, value: string): Promise<void>;
};

function serializeMessage(message: OutgoingMessage) {
  return {
    ...message,
    createdAt: message.createdAt.toISOString(),
    updatedAt: message.updatedAt.toISOString(),
  };
}

export class MessageOutboxStorage {
  constructor(private readonly storage: KeyValueStorage = AsyncStorage) {}

  async load(ownerId: string): Promise<OutgoingMessage[]> {
    const key = this.storageKey(ownerId);
    const raw = await this.storage.getItem(key);

    if (raw === null) {
      return [];
    }

    try {
      return storedOutgoingMessagesSchema.parse(JSON.parse(raw));
    } catch {
      await this.storage.removeItem(key);
      return [];
    }
  }

  async save(ownerId: string, messages: OutgoingMessage[]): Promise<void> {
    const key = this.storageKey(ownerId);

    if (messages.length === 0) {
      await this.storage.removeItem(key);
      return;
    }

    await this.storage.setItem(
      key,
      JSON.stringify(messages.map(message => serializeMessage(message))),
    );
  }

  private storageKey(ownerId: string): string {
    return `${OUTBOX_STORAGE_KEY_PREFIX}:${ownerId}`;
  }
}
