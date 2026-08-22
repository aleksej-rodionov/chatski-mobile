import {authenticatedRestClient} from '@/api';
import {userSchema, userSummarySchema} from '@/domain';
import {z} from 'zod';

const currentUserResponseSchema = z.object({user: userSchema});
const searchUsersResponseSchema = z.object({users: z.array(userSummarySchema)});

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'Username must contain at least 3 characters.')
  .max(32, 'Username must contain at most 32 characters.')
  .regex(/^[a-z0-9_]+$/, 'Use only lowercase letters, numbers, and underscores.');

export const userSearchSchema = z.union([
  z.string().trim().toLowerCase().email().max(320),
  z
    .string()
    .trim()
    .toLowerCase()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9_]+$/),
]);

export const usersApi = {
  getCurrent(signal?: AbortSignal) {
    return authenticatedRestClient.request('/users/me', {
      responseSchema: currentUserResponseSchema,
      signal,
    });
  },

  search(query: string, signal?: AbortSignal) {
    return authenticatedRestClient.request('/users/search', {
      query: {q: query, limit: 10},
      responseSchema: searchUsersResponseSchema,
      signal,
    });
  },

  updateUsername(username: string) {
    return authenticatedRestClient.request('/users/me', {
      json: {username},
      method: 'PATCH',
      responseSchema: currentUserResponseSchema,
    });
  },
};
