import {fireEvent, render, screen, waitFor} from '@testing-library/react-native';

import {authApi, useSession} from '@/auth';

import Index from '@/app/(app)/index';

jest.mock('@/auth/session-provider', () => ({useSession: jest.fn()}));

describe('<Index />', () => {
  it('renders the product name', async () => {
    jest.mocked(useSession).mockReturnValue({
      clearSession: jest.fn(),
      isBootstrapping: false,
      session: {accessToken: 'access-token', refreshToken: 'refresh-token'},
      setSession: jest.fn(),
    });
    await render(<Index />);

    expect(screen.getByText('Chatski')).toBeOnTheScreen();
  });

  it('clears the local session without waiting for server logout', async () => {
    const clearSession = jest.fn().mockResolvedValue(undefined);
    jest.mocked(useSession).mockReturnValue({
      clearSession,
      isBootstrapping: false,
      session: {accessToken: 'access-token', refreshToken: 'refresh-token'},
      setSession: jest.fn(),
    });
    const logout = jest.spyOn(authApi, 'logout').mockReturnValue(new Promise(() => undefined));
    await render(<Index />);

    await fireEvent.press(screen.getByRole('button', {name: 'Log out'}));

    await waitFor(() => expect(clearSession).toHaveBeenCalled());
    expect(logout).toHaveBeenCalledWith('refresh-token');
  });

  it('keeps the session retryable when local clearing fails', async () => {
    const clearSession = jest.fn().mockRejectedValue(new Error('secure storage unavailable'));
    jest.mocked(useSession).mockReturnValue({
      clearSession,
      isBootstrapping: false,
      session: {accessToken: 'access-token', refreshToken: 'refresh-token'},
      setSession: jest.fn(),
    });
    const logout = jest.spyOn(authApi, 'logout');
    await render(<Index />);

    await fireEvent.press(screen.getByRole('button', {name: 'Log out'}));

    await waitFor(() => expect(screen.getByRole('button', {name: 'Log out'})).toBeEnabled());
    expect(screen.getByText('Could not clear the local session. Try again.')).toBeOnTheScreen();
    expect(logout).not.toHaveBeenCalled();
  });
});
