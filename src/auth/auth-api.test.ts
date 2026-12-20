import {restClient} from '@/api';

import {authApi} from './auth-api';

describe('authApi', () => {
  it('logs in using the backend contract', async () => {
    const request = jest.spyOn(restClient, 'request').mockResolvedValue({});
    const input = {email: 'user@example.com', password: 'secure-password'};

    await authApi.login(input);

    expect(request).toHaveBeenCalledWith('/auth/login', {
      json: input,
      method: 'POST',
      responseSchema: expect.anything(),
    });
  });

  it('logs out with the refresh token', async () => {
    const request = jest.spyOn(restClient, 'request').mockResolvedValue(undefined);

    await authApi.logout('refresh-token');

    expect(request).toHaveBeenCalledWith('/auth/logout', {
      json: {refreshToken: 'refresh-token'},
      method: 'POST',
    });
  });

  it('requests password recovery without exposing account state', async () => {
    const request = jest.spyOn(restClient, 'request').mockResolvedValue(undefined);

    await authApi.forgotPassword('user@example.com');

    expect(request).toHaveBeenCalledWith('/auth/forgot-password', {
      json: {email: 'user@example.com'},
      method: 'POST',
    });
  });

  it('resets the password with the deep-link token', async () => {
    const request = jest.spyOn(restClient, 'request').mockResolvedValue(undefined);

    await authApi.resetPassword('reset-token', 'new-secure-password');

    expect(request).toHaveBeenCalledWith('/auth/reset-password', {
      json: {newPassword: 'new-secure-password', token: 'reset-token'},
      method: 'POST',
    });
  });

  it('registers using the backend contract', async () => {
    const request = jest.spyOn(restClient, 'request').mockResolvedValue({});
    const input = {
      email: 'user@example.com',
      password: 'secure-password',
      username: 'chatski_user',
    };

    await authApi.register(input);

    expect(request).toHaveBeenCalledWith('/auth/register', {
      json: input,
      method: 'POST',
      responseSchema: expect.anything(),
    });
  });

  it('resends verification without exposing account state', async () => {
    const request = jest.spyOn(restClient, 'request').mockResolvedValue(undefined);

    await authApi.resendVerification('user@example.com');

    expect(request).toHaveBeenCalledWith('/auth/resend-verification', {
      json: {email: 'user@example.com'},
      method: 'POST',
    });
  });

  it('submits the deep-link token for verification', async () => {
    const request = jest.spyOn(restClient, 'request').mockResolvedValue(undefined);

    await authApi.verifyEmail('verification-token');

    expect(request).toHaveBeenCalledWith('/auth/verify-email', {
      json: {token: 'verification-token'},
      method: 'POST',
    });
  });
});
