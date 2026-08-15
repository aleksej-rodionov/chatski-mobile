import type {SessionSnapshot, SessionTokens} from '@/auth';
import {sessionStorage} from '@/auth';
import {z} from 'zod';

import {RestClient, RestClientError, type RestRequestOptions} from './rest-client';

const refreshResponseSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
});

type SessionStorage = {
  clearIfMatches(expected: SessionSnapshot): Promise<boolean>;
  replace(expected: SessionSnapshot, tokens: SessionTokens): Promise<boolean>;
  snapshot(): Promise<SessionSnapshot>;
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
    const sessionSnapshot = await this.storage.snapshot();
    const session = sessionSnapshot.tokens;

    try {
      return await this.requestWithAccessToken(path, options, session?.accessToken);
    } catch (error) {
      if (!(error instanceof RestClientError) || error.status !== 401 || session === null) {
        throw error;
      }

      const currentSnapshot = await this.storage.snapshot();
      const currentSession = currentSnapshot.tokens;

      if (currentSession === null) {
        throw error;
      }

      if (currentSnapshot.revision !== sessionSnapshot.revision) {
        throw this.sessionChangedError();
      }

      const refreshedSession =
        currentSession.accessToken !== session.accessToken
          ? currentSession
          : await this.waitForRefresh(this.refresh(sessionSnapshot), options.signal);

      return this.requestWithAccessToken(path, options, refreshedSession.accessToken);
    }
  }

  private refresh(sessionSnapshot: SessionSnapshot): Promise<SessionTokens> {
    const session = sessionSnapshot.tokens;

    if (session === null) {
      return Promise.reject(this.sessionChangedError());
    }

    const existingPromise = this.refreshPromises.get(session.refreshToken);

    if (existingPromise !== undefined) {
      return existingPromise;
    }

    const promise = this.rotateTokens(sessionSnapshot).finally(() => {
      this.refreshPromises.delete(session.refreshToken);
    });
    this.refreshPromises.set(session.refreshToken, promise);

    return promise;
  }

  private async rotateTokens(sessionSnapshot: SessionSnapshot): Promise<SessionTokens> {
    const session = sessionSnapshot.tokens;

    if (session === null) {
      throw this.sessionChangedError();
    }

    try {
      const tokens = await this.restClient.request('/auth/refresh', {
        json: {refreshToken: session.refreshToken},
        method: 'POST',
        responseSchema: refreshResponseSchema,
      });

      const replaced = await this.storage.replace(sessionSnapshot, tokens);

      if (!replaced) {
        throw this.sessionChangedError();
      }

      return tokens;
    } catch (error) {
      await this.storage.clearIfMatches(sessionSnapshot);
      throw error;
    }
  }

  private sessionChangedError(): RestClientError {
    return new RestClientError({
      code: 'SESSION_CHANGED',
      message: 'The session changed while the request was in flight',
      status: null,
    });
  }

  private waitForRefresh(
    refreshPromise: Promise<SessionTokens>,
    signal: AbortSignal | null | undefined,
  ): Promise<SessionTokens> {
    if (signal === null || signal === undefined) {
      return refreshPromise;
    }

    if (signal.aborted) {
      return Promise.reject(this.abortReason(signal));
    }

    return new Promise((resolve, reject) => {
      const onAbort = () => {
        reject(this.abortReason(signal));
      };

      signal.addEventListener('abort', onAbort, {once: true});
      void refreshPromise.then(
        tokens => {
          signal.removeEventListener('abort', onAbort);
          resolve(tokens);
        },
        error => {
          signal.removeEventListener('abort', onAbort);
          reject(error);
        },
      );
    });
  }

  private abortReason(signal: AbortSignal): unknown {
    return signal.reason ?? Object.assign(new Error('Aborted'), {name: 'AbortError'});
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
