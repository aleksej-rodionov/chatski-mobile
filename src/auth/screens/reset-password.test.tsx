import {fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import {useLocalSearchParams} from 'expo-router';
import {Text as MockText} from 'react-native';

import {authApi, useSession} from '@/auth';

import ResetPassword from '@/app/reset-password';

jest.mock('expo-router', () => ({
  Link: ({children}: {children: React.ReactNode}) => <MockText>{children}</MockText>,
  useFocusEffect: (callback: () => void | (() => void)) =>
    jest.requireActual('react').useEffect(callback, [callback]),
  useLocalSearchParams: jest.fn(),
}));

jest.mock('@/auth/session-provider', () => ({useSession: jest.fn()}));

describe('<ResetPassword />', () => {
  beforeEach(() => {
    jest.mocked(useSession).mockReturnValue({
      clearSession: jest.fn().mockResolvedValue(undefined),
      isBootstrapping: false,
      session: null,
      setSession: jest.fn(),
    });
  });

  it('resets the password using the deep-link token', async () => {
    jest.mocked(useLocalSearchParams).mockReturnValue({token: 'reset-token'});
    jest.spyOn(authApi, 'resetPassword').mockResolvedValue(undefined);
    await render(<ResetPassword />);

    await fireEvent.changeText(screen.getByLabelText('New password'), 'new-secure-password');
    await fireEvent.changeText(
      screen.getByLabelText('Confirm new password'),
      'new-secure-password',
    );
    await fireEvent.press(screen.getByRole('button', {name: 'Reset password'}));

    await waitFor(() => expect(screen.getByText('Password updated')).toBeOnTheScreen());
    expect(authApi.resetPassword).toHaveBeenCalledWith('reset-token', 'new-secure-password');
    expect(useSession().clearSession).not.toHaveBeenCalled();
  });

  it('prevents password edits while the reset request is pending', async () => {
    jest.mocked(useLocalSearchParams).mockReturnValue({token: 'reset-token'});
    jest.spyOn(authApi, 'resetPassword').mockReturnValue(new Promise(() => undefined));
    await render(<ResetPassword />);

    await fireEvent.changeText(screen.getByLabelText('New password'), 'new-secure-password');
    await fireEvent.changeText(
      screen.getByLabelText('Confirm new password'),
      'new-secure-password',
    );
    await fireEvent.press(screen.getByRole('button', {name: 'Reset password'}));

    await waitFor(() => {
      expect(screen.getByLabelText('New password')).toHaveProp('editable', false);
      expect(screen.getByLabelText('Confirm new password')).toHaveProp('editable', false);
    });
  });

  it('rejects an incomplete deep link without making a request', async () => {
    jest.mocked(useLocalSearchParams).mockReturnValue({});
    const resetPassword = jest.spyOn(authApi, 'resetPassword');
    await render(<ResetPassword />);

    expect(screen.getByText('Invalid reset link')).toBeOnTheScreen();
    expect(screen.getByText('Request a new link')).toBeOnTheScreen();
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it('returns to the app for an incomplete link when a session is active', async () => {
    jest.mocked(useSession).mockReturnValue({
      clearSession: jest.fn().mockResolvedValue(undefined),
      isBootstrapping: false,
      session: {accessToken: 'access-token', refreshToken: 'refresh-token'},
      setSession: jest.fn(),
    });
    jest.mocked(useLocalSearchParams).mockReturnValue({});
    await render(<ResetPassword />);

    expect(screen.getByText('Return to Chatski')).toBeOnTheScreen();
    expect(screen.queryByText('Request a new link')).not.toBeOnTheScreen();
  });

  it('resets form state when the deep-link token changes', async () => {
    jest.mocked(useLocalSearchParams).mockReturnValue({token: 'first-token'});
    jest.spyOn(authApi, 'resetPassword').mockResolvedValue(undefined);
    const view = await render(<ResetPassword />);

    await fireEvent.changeText(screen.getByLabelText('New password'), 'new-secure-password');
    await fireEvent.changeText(
      screen.getByLabelText('Confirm new password'),
      'new-secure-password',
    );
    await fireEvent.press(screen.getByRole('button', {name: 'Reset password'}));
    await waitFor(() => expect(screen.getByText('Password updated')).toBeOnTheScreen());

    jest.mocked(useLocalSearchParams).mockReturnValue({token: 'second-token'});
    await view.rerender(<ResetPassword />);

    expect(screen.getByLabelText('New password')).toHaveProp('value', '');
    expect(screen.getByLabelText('Confirm new password')).toHaveProp('value', '');
    expect(screen.queryByText('Password updated')).not.toBeOnTheScreen();
  });

  it('reports success when local session cleanup fails', async () => {
    jest.mocked(useSession).mockReturnValue({
      clearSession: jest.fn().mockRejectedValue(new Error('SecureStore unavailable')),
      isBootstrapping: false,
      session: {accessToken: 'access-token', refreshToken: 'refresh-token'},
      setSession: jest.fn(),
    });
    jest.mocked(useLocalSearchParams).mockReturnValue({token: 'reset-token'});
    jest.spyOn(authApi, 'resetPassword').mockResolvedValue(undefined);
    await render(<ResetPassword />);

    await fireEvent.changeText(screen.getByLabelText('New password'), 'new-secure-password');
    await fireEvent.changeText(
      screen.getByLabelText('Confirm new password'),
      'new-secure-password',
    );
    await fireEvent.press(screen.getByRole('button', {name: 'Reset password'}));

    await waitFor(() => expect(screen.getByText('Password updated')).toBeOnTheScreen());
    await waitFor(() =>
      expect(screen.getByText(/local session could not be cleared/)).toBeOnTheScreen(),
    );
    expect(screen.queryByText('Could not reset password. Try again.')).not.toBeOnTheScreen();
  });

  it('shows reset success without waiting for local session cleanup', async () => {
    jest.mocked(useSession).mockReturnValue({
      clearSession: jest.fn().mockReturnValue(new Promise(() => undefined)),
      isBootstrapping: false,
      session: {accessToken: 'access-token', refreshToken: 'refresh-token'},
      setSession: jest.fn(),
    });
    jest.mocked(useLocalSearchParams).mockReturnValue({token: 'reset-token'});
    jest.spyOn(authApi, 'resetPassword').mockResolvedValue(undefined);
    await render(<ResetPassword />);

    await fireEvent.changeText(screen.getByLabelText('New password'), 'new-secure-password');
    await fireEvent.changeText(
      screen.getByLabelText('Confirm new password'),
      'new-secure-password',
    );
    await fireEvent.press(screen.getByRole('button', {name: 'Reset password'}));

    await waitFor(() => expect(screen.getByText('Password updated')).toBeOnTheScreen());
  });

  it('does not clear a newer session after leaving the route', async () => {
    const clearSession = jest.fn().mockResolvedValue(undefined);
    jest.mocked(useSession).mockReturnValue({
      clearSession,
      isBootstrapping: false,
      session: {accessToken: 'old-access-token', refreshToken: 'old-refresh-token'},
      setSession: jest.fn(),
    });
    jest.mocked(useLocalSearchParams).mockReturnValue({token: 'reset-token'});
    let resolveReset!: () => void;
    const reset = new Promise<void>(resolve => {
      resolveReset = resolve;
    });
    jest.spyOn(authApi, 'resetPassword').mockReturnValue(reset);
    const view = await render(<ResetPassword />);

    await fireEvent.changeText(screen.getByLabelText('New password'), 'new-secure-password');
    await fireEvent.changeText(
      screen.getByLabelText('Confirm new password'),
      'new-secure-password',
    );
    await fireEvent.press(screen.getByRole('button', {name: 'Reset password'}));
    await waitFor(() => expect(authApi.resetPassword).toHaveBeenCalled());
    await view.unmount();

    resolveReset();
    await reset;
    await Promise.resolve();

    expect(clearSession).not.toHaveBeenCalled();
  });
});
