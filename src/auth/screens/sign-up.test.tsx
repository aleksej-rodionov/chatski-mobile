import {fireEvent, render, screen} from '@testing-library/react-native';
import {router} from 'expo-router';
import {Text as MockText} from 'react-native';

import {authApi} from '@/auth';

import SignUp from '@/app/(auth)/sign-up';

jest.mock('expo-router', () => ({
  Link: ({children}: {children: React.ReactNode}) => <MockText>{children}</MockText>,
  router: {replace: jest.fn()},
}));

describe('<SignUp />', () => {
  it('does not navigate when registration completes after unmount', async () => {
    let resolveRegistration: (() => void) | undefined;
    jest.spyOn(authApi, 'register').mockReturnValue(
      new Promise(resolve => {
        resolveRegistration = () => resolve(undefined as never);
      }),
    );
    const view = await render(<SignUp />);

    await fireEvent.changeText(screen.getByLabelText('Email'), 'user@example.com');
    await fireEvent.changeText(screen.getByLabelText('Username'), 'chatski_user');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'secure-password');
    await fireEvent.press(screen.getByRole('button', {name: 'Create account'}));
    await view.unmount();
    resolveRegistration?.();
    await Promise.resolve();

    expect(router.replace).not.toHaveBeenCalled();
  });
});
