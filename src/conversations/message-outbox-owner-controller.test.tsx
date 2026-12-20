import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act, render, waitFor} from '@testing-library/react-native';
import type {PropsWithChildren} from 'react';

import {messageOutbox} from '@/conversations';
import {realtimeConnection, type RealtimeConnectionStatus} from '@/realtime';
import {usersApi} from '@/users';

import {MessageOutboxOwnerController} from './message-outbox-owner-controller';

const user = {
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  email: 'alice@example.com',
  emailVerified: true,
  id: '45b87159-58fb-420c-87e1-8343f702c9dc',
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  username: 'alice',
};

function wrapper({children}: PropsWithChildren) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {gcTime: Number.POSITIVE_INFINITY, retry: false},
    },
  });

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

describe('<MessageOutboxOwnerController />', () => {
  it('hydrates the outbox when the authenticated app profile loads', async () => {
    jest.spyOn(usersApi, 'getCurrent').mockResolvedValue({user});
    const setOwner = jest.spyOn(messageOutbox, 'setOwner').mockResolvedValue();

    render(<MessageOutboxOwnerController />, {wrapper});

    await waitFor(() => expect(setOwner).toHaveBeenCalledWith(user.id));
  });

  it('refetches the profile on reconnect when owner hydration has no user yet', async () => {
    let statusListener: ((status: RealtimeConnectionStatus) => void) | null = null;
    jest.spyOn(realtimeConnection, 'subscribeStatus').mockImplementation(listener => {
      statusListener = listener;
      return jest.fn();
    });
    jest
      .spyOn(usersApi, 'getCurrent')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({user});
    const setOwner = jest.spyOn(messageOutbox, 'setOwner').mockResolvedValue();

    render(<MessageOutboxOwnerController />, {wrapper});

    await waitFor(() => expect(usersApi.getCurrent).toHaveBeenCalledTimes(1));
    const emitStatus = statusListener as unknown as (status: RealtimeConnectionStatus) => void;
    await act(async () => {
      emitStatus('open');
    });

    await waitFor(() => expect(usersApi.getCurrent).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(setOwner).toHaveBeenCalledWith(user.id));
  });

  it('refetches the profile once when realtime is already open after an initial miss', async () => {
    jest.spyOn(realtimeConnection, 'subscribeStatus').mockImplementation(listener => {
      listener('open');
      return jest.fn();
    });
    jest
      .spyOn(usersApi, 'getCurrent')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({user});
    const setOwner = jest.spyOn(messageOutbox, 'setOwner').mockResolvedValue();

    render(<MessageOutboxOwnerController />, {wrapper});

    await waitFor(() => expect(usersApi.getCurrent).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(setOwner).toHaveBeenCalledWith(user.id));
  });

  it('retries a failed profile refetch while realtime remains open', async () => {
    let rejectOpenStateRefetch!: (reason?: unknown) => void;
    const openStateRefetch = new Promise<never>((_resolve, reject) => {
      rejectOpenStateRefetch = reject;
    });
    jest.spyOn(realtimeConnection, 'subscribeStatus').mockImplementation(listener => {
      listener('open');
      return jest.fn();
    });
    jest
      .spyOn(usersApi, 'getCurrent')
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(openStateRefetch)
      .mockResolvedValueOnce({user});
    const setOwner = jest.spyOn(messageOutbox, 'setOwner').mockResolvedValue();

    render(<MessageOutboxOwnerController profileRefetchRetryDelayMs={1} />, {wrapper});

    await waitFor(() => expect(usersApi.getCurrent).toHaveBeenCalledTimes(2));
    await act(async () => {
      rejectOpenStateRefetch(new Error('temporarily unavailable'));
    });

    await waitFor(() => expect(usersApi.getCurrent).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(setOwner).toHaveBeenCalledWith(user.id));
  });

  it('retries profile hydration while realtime remains closed', async () => {
    jest.spyOn(realtimeConnection, 'subscribeStatus').mockImplementation(listener => {
      listener('closed');
      return jest.fn();
    });
    jest
      .spyOn(usersApi, 'getCurrent')
      .mockRejectedValueOnce(new Error('temporarily unavailable'))
      .mockResolvedValueOnce({user});
    const setOwner = jest.spyOn(messageOutbox, 'setOwner').mockResolvedValue();

    render(<MessageOutboxOwnerController profileRefetchRetryDelayMs={1} />, {wrapper});

    await waitFor(() => expect(usersApi.getCurrent).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(setOwner).toHaveBeenCalledWith(user.id));
  });

  it('retries owner hydration when the outbox storage load fails', async () => {
    jest.useFakeTimers();
    try {
      jest.spyOn(usersApi, 'getCurrent').mockResolvedValue({user});
      const setOwner = jest
        .spyOn(messageOutbox, 'setOwner')
        .mockRejectedValueOnce(new Error('storage unavailable'))
        .mockResolvedValueOnce();

      render(<MessageOutboxOwnerController />, {wrapper});

      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });

      await waitFor(() => expect(setOwner).toHaveBeenCalledTimes(1));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1000);
      });

      await waitFor(() => expect(setOwner).toHaveBeenCalledTimes(2));
      expect(setOwner).toHaveBeenLastCalledWith(user.id);
    } finally {
      jest.useRealTimers();
    }
  });
});
