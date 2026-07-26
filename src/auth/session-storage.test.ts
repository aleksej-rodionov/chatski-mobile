import type * as ExpoSecureStore from 'expo-secure-store';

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
});
