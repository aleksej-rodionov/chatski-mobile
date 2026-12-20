import {Text} from 'react-native';
import {Stack} from 'expo-router/stack';
import {renderRouter, screen} from 'expo-router/testing-library';

import {useSession} from '@/auth';

import {RootNavigator} from '@/app/_layout';

jest.mock('@/auth/session-provider', () => ({useSession: jest.fn()}));

function mockSession(session: {accessToken: string; refreshToken: string} | null) {
  jest.mocked(useSession).mockReturnValue({
    clearSession: jest.fn(),
    isBootstrapping: false,
    session,
    setSession: jest.fn(),
  });
}

const routes = {
  _layout: RootNavigator,
  '(app)/_layout': () => <Stack />,
  '(app)/index': () => <Text>Conversations</Text>,
  '(auth)/_layout': () => <Stack />,
  '(auth)/sign-in': () => <Text>Sign in</Text>,
  'reset-password': () => <Text>Reset password</Text>,
};

describe('<RootNavigator />', () => {
  it('redirects a signed-out user from the app root to sign-in', async () => {
    mockSession(null);

    await renderRouter(routes, {initialUrl: '/'});

    expect(screen).toHavePathname('/sign-in');
    expect(screen.getByText('Sign in')).toBeOnTheScreen();
  });

  it('redirects a signed-in user from sign-in to the app root', async () => {
    mockSession({accessToken: 'access-token', refreshToken: 'refresh-token'});

    await renderRouter(routes, {initialUrl: '/sign-in'});

    expect(screen).toHavePathname('/');
    expect(screen.getByText('Conversations')).toBeOnTheScreen();
  });
});
