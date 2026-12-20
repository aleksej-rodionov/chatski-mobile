import {restClient} from '@/api';
import {userSchema} from '@/domain';
import {z} from 'zod';

const registrationResponseSchema = z.object({user: userSchema});
const loginResponseSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  accessTokenExpiresIn: z.number().positive(),
  user: userSchema,
});

export type RegistrationInput = {
  email: string;
  password: string;
  username: string;
};

export type LoginInput = {
  email: string;
  password: string;
};

export const authApi = {
  login(input: LoginInput) {
    return restClient.request('/auth/login', {
      json: input,
      method: 'POST',
      responseSchema: loginResponseSchema,
    });
  },

  logout(refreshToken: string) {
    return restClient.request('/auth/logout', {
      json: {refreshToken},
      method: 'POST',
    });
  },

  forgotPassword(email: string) {
    return restClient.request('/auth/forgot-password', {
      json: {email},
      method: 'POST',
    });
  },

  resetPassword(token: string, newPassword: string) {
    return restClient.request('/auth/reset-password', {
      json: {newPassword, token},
      method: 'POST',
    });
  },

  register(input: RegistrationInput) {
    return restClient.request('/auth/register', {
      json: input,
      method: 'POST',
      responseSchema: registrationResponseSchema,
    });
  },

  resendVerification(email: string) {
    return restClient.request('/auth/resend-verification', {
      json: {email},
      method: 'POST',
    });
  },

  verifyEmail(token: string) {
    return restClient.request('/auth/verify-email', {
      json: {token},
      method: 'POST',
    });
  },
};
