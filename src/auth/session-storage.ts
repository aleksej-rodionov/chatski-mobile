import * as SecureStore from 'expo-secure-store';
import {z} from 'zod';

const SESSION_STORAGE_KEY = 'chatski.session.v1';

const sessionTokensSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
});

export type SessionTokens = z.infer<typeof sessionTokensSchema>;

export type SessionSnapshot = {
  revision: number;
  tokens: SessionTokens | null;
};

export type SessionListener = (tokens: SessionTokens | null) => void;

type SecureKeyValueStore = Pick<
  typeof SecureStore,
  'deleteItemAsync' | 'getItemAsync' | 'setItemAsync'
>;

export class SecureSessionStorage {
  private readonly listeners = new Set<SessionListener>();
  private operationQueue: Promise<unknown> = Promise.resolve();
  private revision = 0;

  constructor(private readonly store: SecureKeyValueStore = SecureStore) {}

  subscribe(listener: SessionListener): () => void {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  }

  async save(tokens: SessionTokens): Promise<void> {
    const validatedTokens = sessionTokensSchema.parse(tokens);

    await this.runExclusive(async () => {
      await this.store.setItemAsync(SESSION_STORAGE_KEY, JSON.stringify(validatedTokens));
      this.revision += 1;
      this.publish(validatedTokens);
    });
  }

  async saveIfCurrent(tokens: SessionTokens, isCurrent: () => boolean): Promise<boolean> {
    const validatedTokens = sessionTokensSchema.parse(tokens);

    return this.runExclusive(async () => {
      const previous = await this.read();
      if (!isCurrent()) return false;

      await this.store.setItemAsync(SESSION_STORAGE_KEY, JSON.stringify(validatedTokens));
      if (!isCurrent()) {
        if (previous === null) {
          await this.store.deleteItemAsync(SESSION_STORAGE_KEY);
        } else {
          await this.store.setItemAsync(SESSION_STORAGE_KEY, JSON.stringify(previous));
        }
        return false;
      }

      this.revision += 1;
      this.publish(validatedTokens);
      return true;
    });
  }

  async restore(): Promise<SessionTokens | null> {
    return this.runExclusive(() => this.read());
  }

  async snapshot(): Promise<SessionSnapshot> {
    return this.runExclusive(async () => {
      const tokens = await this.read();

      return {revision: this.revision, tokens};
    });
  }

  async replace(expected: SessionSnapshot, tokens: SessionTokens): Promise<boolean> {
    const validatedTokens = sessionTokensSchema.parse(tokens);

    return this.runExclusive(async () => {
      const current = await this.read();

      if (this.revision !== expected.revision || !this.matches(current, expected.tokens)) {
        return false;
      }

      await this.store.setItemAsync(SESSION_STORAGE_KEY, JSON.stringify(validatedTokens));
      this.publish(validatedTokens);
      return true;
    });
  }

  async clearIfMatches(expected: SessionSnapshot): Promise<boolean> {
    return this.runExclusive(async () => {
      const current = await this.read();

      if (this.revision !== expected.revision || !this.matches(current, expected.tokens)) {
        return false;
      }

      await this.store.deleteItemAsync(SESSION_STORAGE_KEY);
      this.revision += 1;
      this.publish(null);
      return true;
    });
  }

  async clear(): Promise<void> {
    await this.runExclusive(async () => {
      await this.store.deleteItemAsync(SESSION_STORAGE_KEY);
      this.revision += 1;
      this.publish(null);
    });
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
      this.revision += 1;
      this.publish(null);
      return null;
    }
  }

  private matches(left: SessionTokens | null, right: SessionTokens | null): boolean {
    if (left === null || right === null) {
      return left === right;
    }

    return left.accessToken === right.accessToken && left.refreshToken === right.refreshToken;
  }

  private publish(tokens: SessionTokens | null): void {
    this.listeners.forEach(listener => listener(tokens));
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
