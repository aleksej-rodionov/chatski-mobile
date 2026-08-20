import {fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import {Text as MockText} from 'react-native';

import {authApi} from '@/auth';

import ForgotPassword from '@/app/(auth)/forgot-password';

jest.mock('expo-router', () => ({
  Link: ({children}: {children: React.ReactNode}) => <MockText>{children}</MockText>,
}));

describe('<ForgotPassword />', () => {
  it('requests a reset link and always shows the neutral confirmation', async () => {
    jest.spyOn(authApi, 'forgotPassword').mockResolvedValue(undefined);
    await render(<ForgotPassword />);

    await fireEvent.changeText(screen.getByLabelText('Email'), ' USER@example.com ');
    await fireEvent.press(screen.getByRole('button', {name: 'Send reset link'}));

    await waitFor(() => expect(screen.getByText('Check your email')).toBeOnTheScreen());
    expect(authApi.forgotPassword).toHaveBeenCalledWith('user@example.com');
    expect(screen.getByText(/If an account exists/)).toBeOnTheScreen();
  });
});
