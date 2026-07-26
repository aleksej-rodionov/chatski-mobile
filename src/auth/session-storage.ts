import * as SecureStore from 'expo-secure-store';
import {z} from 'zod';

const SESSION_STORAGE_KEY = 'chatski.session.v1';

const sessionTokensSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
});

export type SessionTokens = z.infer<typeof sessionTokensSchema>;

type SecureKeyValueStore = Pick<
  typeof SecureStore,
  'deleteItemAsync' | 'getItemAsync' | 'setItemAsync'
>;

export class SecureSessionStorage {
  constructor(private readonly store: SecureKeyValueStore = SecureStore) {}

  async save(tokens: SessionTokens): Promise<void> {
    const validatedTokens = sessionTokensSchema.parse(tokens);

    await this.store.setItemAsync(SESSION_STORAGE_KEY, JSON.stringify(validatedTokens));
  }

  async restore(): Promise<SessionTokens | null> {
    const storedValue = await this.store.getItemAsync(SESSION_STORAGE_KEY);

    if (storedValue === null) {
      return null;
    }

    try {
      return sessionTokensSchema.parse(JSON.parse(storedValue));
    } catch {
      await this.clear();
      return null;
    }
  }

  async clear(): Promise<void> {
    await this.store.deleteItemAsync(SESSION_STORAGE_KEY);
  }
}

export const sessionStorage = new SecureSessionStorage();
