import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import type {PropsWithChildren} from 'react';

import {authApi, useSession} from '@/auth';

import {usersApi} from '../users-api';
import {ProfileAndSearchScreen} from './profile-and-search';

jest.mock('@/auth/session-provider', () => ({useSession: jest.fn()}));

const user = {
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  email: 'me@example.com',
  emailVerified: true,
  id: '45b87159-58fb-420c-87e1-8343f702c9dc',
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  username: 'current_user',
};

function wrapper({children}: PropsWithChildren) {
  const client = new QueryClient({
    defaultOptions: {
      mutations: {gcTime: Number.POSITIVE_INFINITY},
      queries: {gcTime: Number.POSITIVE_INFINITY, retry: false},
    },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function mockSession(clearSession = jest.fn().mockResolvedValue(undefined)) {
  jest.mocked(useSession).mockReturnValue({
    clearSession,
    isBootstrapping: false,
    session: {accessToken: 'access-token', refreshToken: 'refresh-token'},
    setSession: jest.fn(),
  });
  jest.spyOn(usersApi, 'getCurrent').mockResolvedValue({user});
}

describe('<ProfileAndSearchScreen />', () => {
  it('loads the profile and updates a normalized username', async () => {
    mockSession();
    const update = jest.spyOn(usersApi, 'updateUsername').mockResolvedValue({
      user: {...user, username: 'new_name'},
    });
    await render(<ProfileAndSearchScreen />, {wrapper});
    await screen.findByText('me@example.com');

    await fireEvent.changeText(screen.getByLabelText('Username'), '  NEW_NAME  ');
    await fireEvent.press(screen.getByRole('button', {name: 'Save username'}));

    await waitFor(() => expect(update).toHaveBeenCalledWith('new_name', expect.anything()));
    expect(await screen.findByDisplayValue('new_name')).toBeOnTheScreen();
  });

  it('searches users and renders public usernames only', async () => {
    mockSession();
    const search = jest.spyOn(usersApi, 'search').mockResolvedValue({
      users: [{id: 'a8584b33-805d-40d9-854c-50cba835aada', username: 'alice'}],
    });
    await render(<ProfileAndSearchScreen />, {wrapper});

    await fireEvent.changeText(screen.getByLabelText('Search users'), 'Alice');

    expect(await screen.findByText('@alice')).toBeOnTheScreen();
    expect(search).toHaveBeenCalledWith('alice', expect.any(AbortSignal));
  });

  it('does not search invalid input', async () => {
    mockSession();
    const search = jest.spyOn(usersApi, 'search');
    await render(<ProfileAndSearchScreen />, {wrapper});

    await fireEvent.changeText(screen.getByLabelText('Search users'), 'a');

    expect(
      screen.getByText('Enter at least 2 username characters or a complete email.'),
    ).toBeOnTheScreen();
    expect(search).not.toHaveBeenCalled();
  });

  it('clears an outdated update error when the username changes', async () => {
    mockSession();
    jest.spyOn(usersApi, 'updateUsername').mockRejectedValue(new Error('conflict'));
    await render(<ProfileAndSearchScreen />, {wrapper});
    await screen.findByText('me@example.com');

    await fireEvent.changeText(screen.getByLabelText('Username'), 'taken_name');
    await fireEvent.press(screen.getByRole('button', {name: 'Save username'}));
    expect(await screen.findByText('Could not update your username.')).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText('Username'), 'available_name');

    expect(screen.queryByText('Could not update your username.')).not.toBeOnTheScreen();
  });

  it('keeps logout retryable when local session clearing fails', async () => {
    const clearSession = jest.fn().mockRejectedValue(new Error('storage unavailable'));
    mockSession(clearSession);
    const logout = jest.spyOn(authApi, 'logout');
    await render(<ProfileAndSearchScreen />, {wrapper});

    await fireEvent.press(screen.getByRole('button', {name: 'Log out'}));

    expect(
      await screen.findByText('Could not clear the local session. Try again.'),
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Log out'})).toBeEnabled();
    expect(logout).not.toHaveBeenCalled();
  });
});
