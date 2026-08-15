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
  private operationQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly store: SecureKeyValueStore = SecureStore) {}

  async save(tokens: SessionTokens): Promise<void> {
    const validatedTokens = sessionTokensSchema.parse(tokens);

    await this.runExclusive(() =>
      this.store.setItemAsync(SESSION_STORAGE_KEY, JSON.stringify(validatedTokens)),
    );
  }

  async restore(): Promise<SessionTokens | null> {
    return this.runExclusive(() => this.read());
  }

  async replace(expected: SessionTokens, tokens: SessionTokens): Promise<boolean> {
    const validatedExpected = sessionTokensSchema.parse(expected);
    const validatedTokens = sessionTokensSchema.parse(tokens);

    return this.runExclusive(async () => {
      const current = await this.read();

      if (!this.matches(current, validatedExpected)) {
        return false;
      }

      await this.store.setItemAsync(SESSION_STORAGE_KEY, JSON.stringify(validatedTokens));
      return true;
    });
  }

  async clearIfMatches(expected: SessionTokens): Promise<boolean> {
    const validatedExpected = sessionTokensSchema.parse(expected);

    return this.runExclusive(async () => {
      const current = await this.read();

      if (!this.matches(current, validatedExpected)) {
        return false;
      }

      await this.store.deleteItemAsync(SESSION_STORAGE_KEY);
      return true;
    });
  }

  async clear(): Promise<void> {
    await this.runExclusive(() => this.store.deleteItemAsync(SESSION_STORAGE_KEY));
  }

  private async read(): Promise<SessionTokens | null> {
    const storedValue = await this.store.getItemAsync(SESSION_STORAGE_KEY);

    if (storedValue === null) {
      return null;
    }

    try {
      return sessionTokensSchema.parse(JSON.parse(storedValue));
    } catch {
      await this.store.deleteItemAsync(SESSION_STORAGE_KEY);
      return null;
    }
  }

  private matches(left: SessionTokens | null, right: SessionTokens): boolean {
    return (
      left !== null &&
      left.accessToken === right.accessToken &&
      left.refreshToken === right.refreshToken
    );
  }

  private runExclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operationQueue.then(operation, operation);
    this.operationQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

export const sessionStorage = new SecureSessionStorage();
