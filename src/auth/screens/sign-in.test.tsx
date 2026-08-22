import {fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import {Text as MockText} from 'react-native';

import {authApi, useSession} from '@/auth';

import SignIn from '@/app/(auth)/sign-in';

jest.mock('expo-router', () => ({
  Link: ({children, href}: {children: React.ReactNode; href: string}) => (
    <MockText accessibilityRole="link" testID={`link-${href}`}>
      {children}
    </MockText>
  ),
  useFocusEffect: (callback: () => void | (() => void)) =>
    jest.requireActual('react').useEffect(callback, [callback]),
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
      expect(setSession).toHaveBeenCalledWith(
        {
          accessToken: 'access-token',
          refreshToken: 'refresh-token',
        },
        expect.any(Function),
      ),
    );
    expect(authApi.login).toHaveBeenCalledWith({
      email: 'user@example.com',
      password: 'secure-password',
    });
  });

  it('prevents credential edits while login is pending', async () => {
    jest.mocked(useSession).mockReturnValue({
      clearSession: jest.fn(),
      isBootstrapping: false,
      session: null,
      setSession: jest.fn(),
    });
    jest.spyOn(authApi, 'login').mockReturnValue(new Promise(() => undefined));
    await render(<SignIn />);

    await fireEvent.changeText(screen.getByLabelText('Email'), 'user@example.com');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'secure-password');
    await fireEvent.press(screen.getByRole('button', {name: 'Sign in'}));

    await waitFor(() => {
      expect(screen.getByLabelText('Email')).toHaveProp('editable', false);
      expect(screen.getByLabelText('Password')).toHaveProp('editable', false);
      expect(screen.queryByTestId('link-./forgot-password')).not.toBeOnTheScreen();
      expect(screen.queryByTestId('link-./sign-up')).not.toBeOnTheScreen();
    });
  });

  it('ignores a login response after leaving the route', async () => {
    const setSession = jest.fn().mockResolvedValue(undefined);
    jest.mocked(useSession).mockReturnValue({
      clearSession: jest.fn(),
      isBootstrapping: false,
      session: null,
      setSession,
    });
    let resolveLogin!: (value: Awaited<ReturnType<typeof authApi.login>>) => void;
    const login = new Promise<Awaited<ReturnType<typeof authApi.login>>>(resolve => {
      resolveLogin = resolve;
    });
    jest.spyOn(authApi, 'login').mockReturnValue(login);
    const view = await render(<SignIn />);

    await fireEvent.changeText(screen.getByLabelText('Email'), 'user@example.com');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'secure-password');
    await fireEvent.press(screen.getByRole('button', {name: 'Sign in'}));
    await waitFor(() => expect(authApi.login).toHaveBeenCalled());
    await view.unmount();

    resolveLogin({accessToken: 'old-access-token', refreshToken: 'old-refresh-token'} as never);
    await login;
    await Promise.resolve();

    expect(setSession).not.toHaveBeenCalled();
  });

  it('cancels the session commit when the route loses focus during storage', async () => {
    let finishStorage!: () => void;
    const storage = new Promise<void>(resolve => {
      finishStorage = resolve;
    });
    let committed = false;
    const setSession = jest.fn(
      async (_tokens: unknown, isCurrent: () => boolean): Promise<boolean> => {
        await storage;
        committed = isCurrent();
        return committed;
      },
    );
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
    const view = await render(<SignIn />);

    await fireEvent.changeText(screen.getByLabelText('Email'), 'user@example.com');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'secure-password');
    await fireEvent.press(screen.getByRole('button', {name: 'Sign in'}));
    await waitFor(() => expect(setSession).toHaveBeenCalled());
    await view.unmount();

    finishStorage();
    await storage;
    await Promise.resolve();

    expect(committed).toBe(false);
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
