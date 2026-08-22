import {fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import {useLocalSearchParams} from 'expo-router';
import {Text as MockText} from 'react-native';

import {authApi} from '@/auth';

import VerificationSent from '@/app/(auth)/verification-sent';

jest.mock('expo-router', () => ({
  Link: ({children}: {children: React.ReactNode}) => <MockText>{children}</MockText>,
  useLocalSearchParams: jest.fn(),
}));

describe('<VerificationSent />', () => {
  it('allows an existing user to enter an email and request a new link', async () => {
    jest.mocked(useLocalSearchParams).mockReturnValue({});
    const resendVerification = jest
      .spyOn(authApi, 'resendVerification')
      .mockResolvedValue(undefined);
    await render(<VerificationSent />);

    await fireEvent.changeText(screen.getByLabelText('Email'), ' User@Example.COM ');
    await fireEvent.press(screen.getByRole('button', {name: 'Resend email'}));

    await waitFor(() => expect(resendVerification).toHaveBeenCalledWith('user@example.com'));
    expect(
      screen.getByText('If the address is awaiting verification, a new link has been sent.'),
    ).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText('Email'), 'other@example.com');

    expect(
      screen.queryByText('If the address is awaiting verification, a new link has been sent.'),
    ).not.toBeOnTheScreen();
  });

  it('rejects a malformed email before resending', async () => {
    jest.mocked(useLocalSearchParams).mockReturnValue({});
    const resendVerification = jest.spyOn(authApi, 'resendVerification');
    await render(<VerificationSent />);

    await fireEvent.changeText(screen.getByLabelText('Email'), 'user@');
    await fireEvent.press(screen.getByRole('button', {name: 'Resend email'}));

    expect(screen.getByText('Enter a valid email address.')).toBeOnTheScreen();
    expect(resendVerification).not.toHaveBeenCalled();
  });

  it('prevents changing the email while resend is pending', async () => {
    jest.mocked(useLocalSearchParams).mockReturnValue({});
    jest.spyOn(authApi, 'resendVerification').mockReturnValue(new Promise(() => undefined));
    await render(<VerificationSent />);

    await fireEvent.changeText(screen.getByLabelText('Email'), 'user@example.com');
    await fireEvent.press(screen.getByRole('button', {name: 'Resend email'}));

    expect(screen.getByLabelText('Email')).toHaveProp('editable', false);
  });
});
