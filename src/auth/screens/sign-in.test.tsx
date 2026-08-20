import {fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import {Text as MockText} from 'react-native';

import {authApi, useSession} from '@/auth';

import SignIn from '@/app/(auth)/sign-in';

jest.mock('expo-router', () => ({
  Link: ({children}: {children: React.ReactNode}) => <MockText>{children}</MockText>,
}));

jest.mock('@/auth/session-provider', () => ({useSession: jest.fn()}));

describe('<SignIn />', () => {
  it('logs in and saves the returned session', async () => {
    const setSession = jest.fn().mockResolvedValue(undefined);
    jest.mocked(useSession).mockReturnValue({
      clearSession: jest.fn(),
      isBootstrapping: false,
      session: null,
      setSession,
    });
    jest.spyOn(authApi, 'login').mockResolvedValue({
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
    } as never);
    await render(<SignIn />);

    await fireEvent.changeText(screen.getByLabelText('Email'), ' User@Example.COM ');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'secure-password');
    await fireEvent.press(screen.getByRole('button', {name: 'Sign in'}));

    await waitFor(() =>
      expect(setSession).toHaveBeenCalledWith({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
      }),
    );
    expect(authApi.login).toHaveBeenCalledWith({
      email: 'user@example.com',
      password: 'secure-password',
    });
  });

  it('shows validation errors without making a request', async () => {
    jest.mocked(useSession).mockReturnValue({
      clearSession: jest.fn(),
      isBootstrapping: false,
      session: null,
      setSession: jest.fn(),
    });
    const login = jest.spyOn(authApi, 'login');
    await render(<SignIn />);

    await fireEvent.press(screen.getByRole('button', {name: 'Sign in'}));

    expect(screen.getByText('Enter a valid email address.')).toBeOnTheScreen();
    expect(screen.getByText('Enter your password.')).toBeOnTheScreen();
    expect(login).not.toHaveBeenCalled();
  });
});
