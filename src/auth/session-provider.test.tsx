import {act, renderHook, waitFor} from '@testing-library/react-native';
import type {PropsWithChildren} from 'react';

import type {SessionTokens} from './session-storage';
import {SessionProvider, useSession} from './session-provider';

const tokens: SessionTokens = {
  accessToken: 'access-token',
  refreshToken: 'refresh-token',
};

function createStorage(restoredSession: SessionTokens | null = null) {
  const listeners = new Set<(tokens: SessionTokens | null) => void>();

  return {
    clear: jest.fn<Promise<void>, []>().mockResolvedValue(),
    restore: jest.fn<Promise<SessionTokens | null>, []>().mockResolvedValue(restoredSession),
    save: jest.fn<Promise<void>, [SessionTokens]>().mockResolvedValue(),
    saveIfCurrent: jest
      .fn<Promise<boolean>, [SessionTokens, () => boolean]>()
      .mockImplementation(async (_tokens, isCurrent) => isCurrent()),
    subscribe: jest.fn((listener: (tokens: SessionTokens | null) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    publish(session: SessionTokens | null) {
      listeners.forEach(listener => listener(session));
    },
  };
}

describe('SessionProvider', () => {
  it('restores the stored session during bootstrap', async () => {
    const storage = createStorage(tokens);
    const wrapper = ({children}: PropsWithChildren) => (
      <SessionProvider storage={storage}>{children}</SessionProvider>
    );
    const {result} = await renderHook(() => useSession(), {wrapper});

    await waitFor(() => {
      expect(result.current.isBootstrapping).toBe(false);
    });
    expect(result.current.session).toEqual(tokens);
  });

  it('fails closed when session restoration fails', async () => {
    const storage = createStorage();
    storage.restore.mockRejectedValue(new Error('SecureStore is unavailable'));
    const wrapper = ({children}: PropsWithChildren) => (
      <SessionProvider storage={storage}>{children}</SessionProvider>
    );
    const {result} = await renderHook(() => useSession(), {wrapper});

    await waitFor(() => {
      expect(result.current.isBootstrapping).toBe(false);
    });
    expect(result.current.session).toBeNull();
  });

  it('persists session changes before publishing them', async () => {
    const storage = createStorage();
    const wrapper = ({children}: PropsWithChildren) => (
      <SessionProvider storage={storage}>{children}</SessionProvider>
    );
    const {result} = await renderHook(() => useSession(), {wrapper});

    await waitFor(() => {
      expect(result.current.isBootstrapping).toBe(false);
    });

    await act(async () => {
      await result.current.setSession(tokens);
    });
    expect(storage.saveIfCurrent).toHaveBeenCalledWith(tokens, expect.any(Function));
    expect(result.current.session).toEqual(tokens);

    await act(async () => {
      await result.current.clearSession();
    });
    expect(storage.clear).toHaveBeenCalled();
    expect(result.current.session).toBeNull();
  });

  it('synchronizes when another storage consumer clears the session', async () => {
    const storage = createStorage(tokens);
    const wrapper = ({children}: PropsWithChildren) => (
      <SessionProvider storage={storage}>{children}</SessionProvider>
    );
    const {result} = await renderHook(() => useSession(), {wrapper});

    await waitFor(() => {
      expect(result.current.session).toEqual(tokens);
    });

    await act(async () => {
      storage.publish(null);
    });

    expect(result.current.session).toBeNull();
  });

  it('requires a provider', async () => {
    await expect(renderHook(() => useSession())).rejects.toThrow(
      'useSession must be used within a SessionProvider',
    );
  });
});
