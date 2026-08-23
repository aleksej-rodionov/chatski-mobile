import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {render, waitFor} from '@testing-library/react-native';
import type {PropsWithChildren} from 'react';

import {messageOutbox} from '@/conversations';
import {usersApi} from '@/users';

import {MessageOutboxOwnerController} from './_layout';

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
});
