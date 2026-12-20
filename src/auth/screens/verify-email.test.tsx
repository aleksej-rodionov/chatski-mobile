import {render, screen, waitFor} from '@testing-library/react-native';
import {useLocalSearchParams} from 'expo-router';
import {Text as MockText} from 'react-native';

import {authApi} from '@/auth';

import VerifyEmail from '@/app/(auth)/verify-email';

jest.mock('expo-router', () => ({
  Link: ({children}: {children: React.ReactNode}) => <MockText>{children}</MockText>,
  useLocalSearchParams: jest.fn(),
}));

describe('<VerifyEmail />', () => {
  it('verifies the token from the deep link', async () => {
    jest.mocked(useLocalSearchParams).mockReturnValue({token: 'verification-token'});
    jest.spyOn(authApi, 'verifyEmail').mockResolvedValue(undefined);

    await render(<VerifyEmail />);

    await waitFor(() => expect(screen.getByText('Email verified')).toBeOnTheScreen());
    expect(authApi.verifyEmail).toHaveBeenCalledWith('verification-token');
  });

  it('rejects a link without a token without making a request', async () => {
    jest.mocked(useLocalSearchParams).mockReturnValue({});
    const verifyEmail = jest.spyOn(authApi, 'verifyEmail');

    await render(<VerifyEmail />);

    expect(await screen.findByText('Verification failed')).toBeOnTheScreen();
    expect(screen.getByText('This verification link is incomplete.')).toBeOnTheScreen();
    expect(verifyEmail).not.toHaveBeenCalled();
  });

  it('returns to loading when the route receives a new token', async () => {
    jest.mocked(useLocalSearchParams).mockReturnValue({token: 'first-token'});
    const verifyEmail = jest
      .spyOn(authApi, 'verifyEmail')
      .mockResolvedValueOnce(undefined)
      .mockReturnValueOnce(new Promise(() => undefined));
    const view = await render(<VerifyEmail />);

    await waitFor(() => expect(screen.getByText('Email verified')).toBeOnTheScreen());
    jest.mocked(useLocalSearchParams).mockReturnValue({token: 'second-token'});
    await view.rerender(<VerifyEmail />);

    expect(screen.getByText('Verifying email')).toBeOnTheScreen();
    expect(verifyEmail).toHaveBeenLastCalledWith('second-token');
  });
});
