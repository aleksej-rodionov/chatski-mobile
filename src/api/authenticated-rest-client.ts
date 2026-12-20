import {accessTokenExpiresWithin} from '@/auth/access-token';
import {sessionStorage, type SessionSnapshot, type SessionTokens} from '@/auth/session-storage';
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
  now?: () => number;
  restClient: RestClient;
  storage?: SessionStorage;
};

export type FreshSessionTokensOptions = {
  /** Access token the server already rejected; it is refreshed even if it has not expired. */
  rejectedAccessToken?: string | null;
};

// Refresh slightly early so a connection does not start with a token about to expire.
const ACCESS_TOKEN_MIN_VALIDITY_MS = 30_000;

export class AuthenticatedRestClient {
  private readonly refreshPromises = new Map<string, Promise<SessionTokens>>();
  // Issued by the server moments ago, so it is valid even if the device clock says otherwise.
  private lastRotatedAccessToken: string | null = null;

  constructor({
    now = Date.now,
    restClient,
    storage = sessionStorage,
  }: AuthenticatedRestClientOptions) {
    this.now = now;
    this.restClient = restClient;
    this.storage = storage;
  }

  private readonly now: () => number;
  private readonly restClient: RestClient;
  private readonly storage: SessionStorage;

  /**
   * Returns the stored session, rotating it first when the access token is expired, about to
   * expire, or was rejected. A token this client just rotated is only refreshed once rejected, so a
   * skewed device clock cannot cause a refresh loop. Shares the in-flight refresh with REST
   * requests; a failed refresh clears the session just like a failed REST retry.
   */
  async freshSessionTokens({
    rejectedAccessToken = null,
  }: FreshSessionTokensOptions = {}): Promise<SessionTokens | null> {
    const sessionSnapshot = await this.storage.snapshot();
    const session = sessionSnapshot.tokens;

    if (session === null) {
      return null;
    }

    const needsRefresh =
      session.accessToken === rejectedAccessToken ||
      (session.accessToken !== this.lastRotatedAccessToken &&
        accessTokenExpiresWithin(session.accessToken, ACCESS_TOKEN_MIN_VALIDITY_MS, this.now()));

    return needsRefresh ? this.refresh(sessionSnapshot) : session;
  }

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

      // Set before storing: replace() notifies session listeners that may reconnect right away.
      this.lastRotatedAccessToken = tokens.accessToken;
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
