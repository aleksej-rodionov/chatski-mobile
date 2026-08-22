import type * as ExpoSecureStore from 'expo-secure-store';
import {waitFor} from '@testing-library/react-native';

import {SecureSessionStorage, type SessionTokens} from './session-storage';

const tokens: SessionTokens = {
  accessToken: 'access-token',
  refreshToken: 'refresh-token',
};

function createSecureStore() {
  return {
    deleteItemAsync: jest.fn<
      ReturnType<typeof ExpoSecureStore.deleteItemAsync>,
      Parameters<typeof ExpoSecureStore.deleteItemAsync>
    >(),
    getItemAsync: jest.fn<
      ReturnType<typeof ExpoSecureStore.getItemAsync>,
      Parameters<typeof ExpoSecureStore.getItemAsync>
    >(),
    setItemAsync: jest.fn<
      ReturnType<typeof ExpoSecureStore.setItemAsync>,
      Parameters<typeof ExpoSecureStore.setItemAsync>
    >(),
  };
}

describe('SecureSessionStorage', () => {
  it('saves both tokens in one secure value', async () => {
    const secureStore = createSecureStore();
    secureStore.setItemAsync.mockResolvedValue();
    const storage = new SecureSessionStorage(secureStore);

    await storage.save(tokens);

    expect(secureStore.setItemAsync).toHaveBeenCalledWith(
      'chatski.session.v1',
      JSON.stringify(tokens),
    );
  });

  it('rolls back an obsolete session before publishing it', async () => {
    const secureStore = createSecureStore();
    secureStore.getItemAsync.mockResolvedValue(null);
    secureStore.deleteItemAsync.mockResolvedValue();
    let finishWrite!: () => void;
    secureStore.setItemAsync.mockReturnValue(
      new Promise<void>(resolve => {
        finishWrite = resolve;
      }),
    );
    const storage = new SecureSessionStorage(secureStore);
    const listener = jest.fn();
    storage.subscribe(listener);
    let isCurrent = true;

    const save = storage.saveIfCurrent(tokens, () => isCurrent);
    await waitFor(() => expect(secureStore.setItemAsync).toHaveBeenCalled());
    isCurrent = false;
    finishWrite();

    await expect(save).resolves.toBe(false);
    expect(secureStore.deleteItemAsync).toHaveBeenCalledWith('chatski.session.v1');
    expect(listener).not.toHaveBeenCalled();
  });

  it('restores a valid token pair', async () => {
    const secureStore = createSecureStore();
    secureStore.getItemAsync.mockResolvedValue(JSON.stringify(tokens));
    const storage = new SecureSessionStorage(secureStore);

    await expect(storage.restore()).resolves.toEqual(tokens);
  });

  it('returns null when no session is stored', async () => {
    const secureStore = createSecureStore();
    secureStore.getItemAsync.mockResolvedValue(null);
    const storage = new SecureSessionStorage(secureStore);

    await expect(storage.restore()).resolves.toBeNull();
    expect(secureStore.deleteItemAsync).not.toHaveBeenCalled();
  });

  it('clears malformed stored data and returns null', async () => {
    const secureStore = createSecureStore();
    secureStore.getItemAsync.mockResolvedValue('{"accessToken":42}');
    secureStore.deleteItemAsync.mockResolvedValue();
    const storage = new SecureSessionStorage(secureStore);

    await expect(storage.restore()).resolves.toBeNull();
    expect(secureStore.deleteItemAsync).toHaveBeenCalledWith('chatski.session.v1');
  });

  it('clears the stored session', async () => {
    const secureStore = createSecureStore();
    secureStore.deleteItemAsync.mockResolvedValue();
    const storage = new SecureSessionStorage(secureStore);

    await storage.clear();

    expect(secureStore.deleteItemAsync).toHaveBeenCalledWith('chatski.session.v1');
  });

  it('replaces tokens only when the stored session matches', async () => {
    const secureStore = createSecureStore();
    const rotatedTokens = {accessToken: 'new-access', refreshToken: 'new-refresh'};
    secureStore.getItemAsync.mockResolvedValue(JSON.stringify(tokens));
    secureStore.setItemAsync.mockResolvedValue();
    const storage = new SecureSessionStorage(secureStore);
    const listener = jest.fn();
    storage.subscribe(listener);
    const snapshot = await storage.snapshot();

    await expect(storage.replace(snapshot, rotatedTokens)).resolves.toBe(true);
    expect(secureStore.setItemAsync).toHaveBeenCalledWith(
      'chatski.session.v1',
      JSON.stringify(rotatedTokens),
    );
    expect(listener).toHaveBeenCalledWith(rotatedTokens);

    secureStore.setItemAsync.mockClear();
    await expect(
      storage.replace({...snapshot, tokens: {...tokens, refreshToken: 'different'}}, rotatedTokens),
    ).resolves.toBe(false);
    expect(secureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it('clears tokens only when the stored session matches', async () => {
    const secureStore = createSecureStore();
    secureStore.getItemAsync.mockResolvedValue(JSON.stringify(tokens));
    secureStore.deleteItemAsync.mockResolvedValue();
    const storage = new SecureSessionStorage(secureStore);
    const listener = jest.fn();
    storage.subscribe(listener);
    const snapshot = await storage.snapshot();

    await expect(storage.clearIfMatches(snapshot)).resolves.toBe(true);
    expect(secureStore.deleteItemAsync).toHaveBeenCalledWith('chatski.session.v1');
    expect(listener).toHaveBeenCalledWith(null);

    secureStore.deleteItemAsync.mockClear();
    await expect(
      storage.clearIfMatches({...snapshot, tokens: {...tokens, accessToken: 'different'}}),
    ).resolves.toBe(false);
    expect(secureStore.deleteItemAsync).not.toHaveBeenCalled();
  });

  it('publishes successful session changes to subscribers', async () => {
    const secureStore = createSecureStore();
    secureStore.setItemAsync.mockResolvedValue();
    secureStore.deleteItemAsync.mockResolvedValue();
    const storage = new SecureSessionStorage(secureStore);
    const listener = jest.fn();
    const unsubscribe = storage.subscribe(listener);

    await storage.save(tokens);
    await storage.clear();

    expect(listener).toHaveBeenNthCalledWith(1, tokens);
    expect(listener).toHaveBeenNthCalledWith(2, null);

    unsubscribe();
    await storage.save(tokens);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
