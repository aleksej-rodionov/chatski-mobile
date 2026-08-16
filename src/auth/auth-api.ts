import {restClient} from '@/api';
import {userSchema} from '@/domain';
import {z} from 'zod';

const registrationResponseSchema = z.object({user: userSchema});

export type RegistrationInput = {
  email: string;
  password: string;
  username: string;
};

export const authApi = {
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
