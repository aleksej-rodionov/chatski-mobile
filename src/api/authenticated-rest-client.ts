import type {SessionTokens} from '@/auth';
import {sessionStorage} from '@/auth';
import {z} from 'zod';

import {RestClient, RestClientError, type RestRequestOptions} from './rest-client';

const refreshResponseSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
});

type SessionStorage = {
  clearIfMatches(expected: SessionTokens): Promise<boolean>;
  replace(expected: SessionTokens, tokens: SessionTokens): Promise<boolean>;
  restore(): Promise<SessionTokens | null>;
};

type AuthenticatedRestClientOptions = {
  restClient: RestClient;
  storage?: SessionStorage;
};

export class AuthenticatedRestClient {
  private readonly refreshPromises = new Map<string, Promise<SessionTokens>>();

  constructor({restClient, storage = sessionStorage}: AuthenticatedRestClientOptions) {
    this.restClient = restClient;
    this.storage = storage;
  }

  private readonly restClient: RestClient;
  private readonly storage: SessionStorage;

  async request<T>(
    path: string,
    options: RestRequestOptions<T> & {responseSchema: z.ZodType<T>},
  ): Promise<T>;
  async request(path: string, options?: RestRequestOptions): Promise<unknown>;
  async request(path: string, options: RestRequestOptions = {}): Promise<unknown> {
    const session = await this.storage.restore();

    try {
      return await this.requestWithAccessToken(path, options, session?.accessToken);
    } catch (error) {
      if (!(error instanceof RestClientError) || error.status !== 401 || session === null) {
        throw error;
      }

      const currentSession = await this.storage.restore();

      if (currentSession === null) {
        throw error;
      }

      const refreshedSession =
        currentSession.accessToken !== session.accessToken
          ? currentSession
          : await this.refresh(session);

      return this.requestWithAccessToken(path, options, refreshedSession.accessToken);
    }
  }

  private refresh(session: SessionTokens): Promise<SessionTokens> {
    const existingPromise = this.refreshPromises.get(session.refreshToken);

    if (existingPromise !== undefined) {
      return existingPromise;
    }

    const promise = this.rotateTokens(session).finally(() => {
      this.refreshPromises.delete(session.refreshToken);
    });
    this.refreshPromises.set(session.refreshToken, promise);

    return promise;
  }

  private async rotateTokens(session: SessionTokens): Promise<SessionTokens> {
    try {
      const tokens = await this.restClient.request('/auth/refresh', {
        json: {refreshToken: session.refreshToken},
        method: 'POST',
        responseSchema: refreshResponseSchema,
      });

      const replaced = await this.storage.replace(session, tokens);

      if (!replaced) {
        throw new RestClientError({
          code: 'SESSION_CHANGED',
          message: 'The session changed while the access token was refreshing',
          status: null,
        });
      }

      return tokens;
    } catch (error) {
      await this.storage.clearIfMatches(session);
      throw error;
    }
  }

  private requestWithAccessToken(
    path: string,
    options: RestRequestOptions,
    accessToken: string | undefined,
  ): Promise<unknown> {
    const headers = new Headers(options.headers);

    if (accessToken !== undefined) {
      headers.set('authorization', `Bearer ${accessToken}`);
    }

    return this.restClient.request(path, {...options, headers});
  }
}
