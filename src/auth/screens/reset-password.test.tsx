import {fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import {useLocalSearchParams} from 'expo-router';
import {Text as MockText} from 'react-native';

import {authApi, useSession} from '@/auth';

import ResetPassword from '@/app/reset-password';

jest.mock('expo-router', () => ({
  Link: ({children}: {children: React.ReactNode}) => <MockText>{children}</MockText>,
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
    expect(useSession().clearSession).toHaveBeenCalled();
  });

  it('rejects an incomplete deep link without making a request', async () => {
    jest.mocked(useLocalSearchParams).mockReturnValue({});
    const resetPassword = jest.spyOn(authApi, 'resetPassword');
    await render(<ResetPassword />);

    expect(screen.getByText('Invalid reset link')).toBeOnTheScreen();
    expect(resetPassword).not.toHaveBeenCalled();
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
});
