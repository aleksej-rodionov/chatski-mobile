import type {SessionTokens} from '@/auth';
import {sessionStorage} from '@/auth';
import {z} from 'zod';

import {RestClient, RestClientError, type RestRequestOptions} from './rest-client';

const refreshResponseSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
});

type SessionStorage = {
  clear(): Promise<void>;
  restore(): Promise<SessionTokens | null>;
  save(tokens: SessionTokens): Promise<void>;
};

type AuthenticatedRestClientOptions = {
  restClient: RestClient;
  storage?: SessionStorage;
};

export class AuthenticatedRestClient {
  private refreshPromise: Promise<SessionTokens> | null = null;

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
          : await this.refresh(session.refreshToken);

      return this.requestWithAccessToken(path, options, refreshedSession.accessToken);
    }
  }

  private refresh(refreshToken: string): Promise<SessionTokens> {
    if (this.refreshPromise === null) {
      this.refreshPromise = this.rotateTokens(refreshToken).finally(() => {
        this.refreshPromise = null;
      });
    }

    return this.refreshPromise;
  }

  private async rotateTokens(refreshToken: string): Promise<SessionTokens> {
    try {
      const tokens = await this.restClient.request('/auth/refresh', {
        json: {refreshToken},
        method: 'POST',
        responseSchema: refreshResponseSchema,
      });

      await this.storage.save(tokens);

      return tokens;
    } catch (error) {
      await this.storage.clear();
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
