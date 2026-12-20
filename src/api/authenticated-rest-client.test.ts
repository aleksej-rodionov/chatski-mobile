import type {SessionSnapshot, SessionTokens} from '@/auth';

import {createApiErrorFixture} from '../../test/fixtures/api';
import {createAccessTokenFixture} from '../../test/fixtures/jwt';
import {AuthenticatedRestClient} from './authenticated-rest-client';
import {RestClient} from './rest-client';

const initialTokens: SessionTokens = {
  accessToken: 'old-access-token',
  refreshToken: 'old-refresh-token',
};

const rotatedTokens: SessionTokens = {
  accessToken: 'new-access-token',
  refreshToken: 'new-refresh-token',
};

function createResponse(body: unknown, status = 200) {
  const text = body === undefined ? '' : JSON.stringify(body);

  return {
    json: jest.fn(async () => JSON.parse(text) as unknown),
    ok: status >= 200 && status < 300,
    status,
    text: jest.fn().mockResolvedValue(text),
  } as unknown as Response;
}

function createStorage(tokens: SessionTokens | null = initialTokens) {
  let storedTokens = tokens;
  let revision = 0;

  const matches = (expected: SessionTokens) =>
    storedTokens?.accessToken === expected.accessToken &&
    storedTokens.refreshToken === expected.refreshToken;

  return {
    clear: jest.fn(async () => {
      storedTokens = null;
      revision += 1;
    }),
    restore: jest.fn(async () => storedTokens),
    snapshot: jest.fn(async () => ({revision, tokens: storedTokens})),
    replace: jest.fn(async (expected: SessionSnapshot, nextTokens: SessionTokens) => {
      if (revision !== expected.revision || expected.tokens === null || !matches(expected.tokens)) {
        return false;
      }

      storedTokens = nextTokens;
      return true;
    }),
    clearIfMatches: jest.fn(async (expected: SessionSnapshot) => {
      if (revision !== expected.revision || expected.tokens === null || !matches(expected.tokens)) {
        return false;
      }

      storedTokens = null;
      revision += 1;
      return true;
    }),
    save: jest.fn(async (nextTokens: SessionTokens) => {
      storedTokens = nextTokens;
      revision += 1;
    }),
  };
}

const now = Date.parse('2026-11-11T12:00:00.000Z');

function createClient(
  fetchImplementation: jest.MockedFunction<typeof fetch>,
  storage = createStorage(),
) {
  const restClient = new RestClient({
    baseUrl: 'https://api.example.com/v1',
    fetch: fetchImplementation,
  });

  return {
    client: new AuthenticatedRestClient({now: () => now, restClient, storage}),
    storage,
  };
}

function refreshCalls(fetchImplementation: jest.MockedFunction<typeof fetch>) {
  return fetchImplementation.mock.calls.filter(([url]) => String(url).endsWith('/auth/refresh'));
}

function getAuthorization(fetchImplementation: jest.MockedFunction<typeof fetch>, call: number) {
  const headers = fetchImplementation.mock.calls[call][1]?.headers as Headers;

  return headers.get('authorization');
}

async function waitForFetchCalls(
  fetchImplementation: jest.MockedFunction<typeof fetch>,
  count: number,
) {
  while (fetchImplementation.mock.calls.length < count) {
    await Promise.resolve();
  }
}

describe('AuthenticatedRestClient', () => {
  it('adds the stored access token and preserves request headers', async () => {
    const fetchImplementation = jest.fn().mockResolvedValue(createResponse({id: 'user-1'}));
    const {client} = createClient(fetchImplementation);

    await client.request('/users/me', {headers: {'x-request-id': 'request-1'}});

    const headers = fetchImplementation.mock.calls[0][1]?.headers as Headers;
    expect(headers.get('authorization')).toBe('Bearer old-access-token');
    expect(headers.get('x-request-id')).toBe('request-1');
  });

  it('does not add authorization when there is no stored session', async () => {
    const fetchImplementation = jest.fn().mockResolvedValue(createResponse({public: true}));
    const {client} = createClient(fetchImplementation, createStorage(null));

    await client.request('/public');

    expect(getAuthorization(fetchImplementation, 0)).toBeNull();
  });

  it('rotates tokens after a 401 and retries the request once', async () => {
    const fetchImplementation = jest
      .fn()
      .mockResolvedValueOnce(createResponse({error: {}}, 401))
      .mockResolvedValueOnce(createResponse({...rotatedTokens, user: {id: 'user-1'}}))
      .mockResolvedValueOnce(createResponse({id: 'user-1'}));
    const {client, storage} = createClient(fetchImplementation);

    await expect(client.request('/users/me')).resolves.toEqual({id: 'user-1'});

    expect(fetchImplementation).toHaveBeenNthCalledWith(
      2,
      'https://api.example.com/v1/auth/refresh',
      expect.objectContaining({
        body: JSON.stringify({refreshToken: initialTokens.refreshToken}),
        method: 'POST',
      }),
    );
    expect(getAuthorization(fetchImplementation, 0)).toBe('Bearer old-access-token');
    expect(getAuthorization(fetchImplementation, 2)).toBe('Bearer new-access-token');
    expect(storage.replace).toHaveBeenCalledWith(
      {revision: 0, tokens: initialTokens},
      rotatedTokens,
    );
  });

  it('shares one refresh across concurrent 401 responses', async () => {
    let resolveRefresh!: (response: Response) => void;
    const refreshResponse = new Promise<Response>(resolve => {
      resolveRefresh = resolve;
    });
    const fetchImplementation = jest.fn((url: string | URL | Request) => {
      if (String(url).endsWith('/auth/refresh')) {
        return refreshResponse;
      }

      const authorization = getAuthorization(
        fetchImplementation as jest.MockedFunction<typeof fetch>,
        fetchImplementation.mock.calls.length - 1,
      );

      return Promise.resolve(
        authorization === 'Bearer old-access-token'
          ? createResponse({error: {}}, 401)
          : createResponse({ok: true}),
      );
    }) as jest.MockedFunction<typeof fetch>;
    const {client, storage} = createClient(fetchImplementation);

    const firstRequest = client.request('/messages');
    const secondRequest = client.request('/conversations');

    await Promise.resolve();
    await Promise.resolve();
    resolveRefresh(createResponse(rotatedTokens));

    await expect(Promise.all([firstRequest, secondRequest])).resolves.toEqual([
      {ok: true},
      {ok: true},
    ]);
    expect(
      fetchImplementation.mock.calls.filter(([url]) => String(url).endsWith('/auth/refresh')),
    ).toHaveLength(1);
    expect(storage.replace).toHaveBeenCalledTimes(1);
  });

  it('aborts one caller waiting for refresh without cancelling the shared refresh', async () => {
    let resolveRefresh!: (response: Response) => void;
    const refreshResponse = new Promise<Response>(resolve => {
      resolveRefresh = resolve;
    });
    const fetchImplementation = jest.fn((url: string | URL | Request) => {
      if (String(url).endsWith('/auth/refresh')) {
        return refreshResponse;
      }

      const authorization = getAuthorization(
        fetchImplementation as jest.MockedFunction<typeof fetch>,
        fetchImplementation.mock.calls.length - 1,
      );

      return Promise.resolve(
        authorization === 'Bearer old-access-token'
          ? createResponse({error: {}}, 401)
          : createResponse({ok: true}),
      );
    }) as jest.MockedFunction<typeof fetch>;
    const {client} = createClient(fetchImplementation);
    const controller = new AbortController();
    const abortError = Object.assign(new Error('Aborted'), {name: 'AbortError'});

    const abortedRequest = client.request('/messages', {signal: controller.signal});
    const activeRequest = client.request('/conversations');
    await waitForFetchCalls(fetchImplementation, 3);
    controller.abort(abortError);

    await expect(abortedRequest).rejects.toBe(abortError);
    resolveRefresh(createResponse(rotatedTokens));
    await expect(activeRequest).resolves.toEqual({ok: true});
    expect(
      fetchImplementation.mock.calls.filter(([url]) => String(url).endsWith('/auth/refresh')),
    ).toHaveLength(1);
  });

  it('does not restore logged-out session when refresh succeeds later', async () => {
    let resolveRefresh!: (response: Response) => void;
    const refreshResponse = new Promise<Response>(resolve => {
      resolveRefresh = resolve;
    });
    const fetchImplementation = jest
      .fn()
      .mockResolvedValueOnce(createResponse({error: {}}, 401))
      .mockReturnValueOnce(refreshResponse);
    const storage = createStorage();
    const {client} = createClient(fetchImplementation, storage);

    const request = client.request('/users/me');
    await waitForFetchCalls(fetchImplementation, 2);
    await storage.clear();
    resolveRefresh(createResponse(rotatedTokens));

    await expect(request).rejects.toMatchObject({code: 'SESSION_CHANGED'});
    await expect(storage.restore()).resolves.toBeNull();
  });

  it('does not clear a new login when stale refresh fails', async () => {
    let resolveRefresh!: (response: Response) => void;
    const refreshResponse = new Promise<Response>(resolve => {
      resolveRefresh = resolve;
    });
    const fetchImplementation = jest
      .fn()
      .mockResolvedValueOnce(createResponse({error: {}}, 401))
      .mockReturnValueOnce(refreshResponse);
    const storage = createStorage();
    const {client} = createClient(fetchImplementation, storage);
    const newLoginTokens = {
      accessToken: 'other-access-token',
      refreshToken: 'other-refresh-token',
    };

    const request = client.request('/users/me');
    await waitForFetchCalls(fetchImplementation, 2);
    await storage.save(newLoginTokens);
    resolveRefresh(
      createResponse(
        createApiErrorFixture({
          code: 'INVALID_REFRESH_TOKEN',
          message: 'Invalid or expired refresh token',
          requestId: 'request-refresh',
        }),
        401,
      ),
    );

    await expect(request).rejects.toMatchObject({code: 'INVALID_REFRESH_TOKEN'});
    await expect(storage.restore()).resolves.toEqual(newLoginTokens);
  });

  it('reuses tokens already rotated by another request instead of refreshing again', async () => {
    const storage = createStorage();
    const fetchImplementation = jest
      .fn()
      .mockImplementationOnce(async () => {
        await storage.replace(await storage.snapshot(), rotatedTokens);
        return createResponse({error: {}}, 401);
      })
      .mockResolvedValueOnce(createResponse({ok: true}));
    const {client} = createClient(fetchImplementation, storage);

    await expect(client.request('/users/me')).resolves.toEqual({ok: true});

    expect(fetchImplementation).toHaveBeenCalledTimes(2);
    expect(getAuthorization(fetchImplementation, 1)).toBe('Bearer new-access-token');
  });

  it('does not retry an in-flight request after a new login', async () => {
    const storage = createStorage();
    const newLoginTokens = {
      accessToken: 'other-access-token',
      refreshToken: 'other-refresh-token',
    };
    const fetchImplementation = jest.fn().mockImplementationOnce(async () => {
      await storage.save(newLoginTokens);
      return createResponse({error: {}}, 401);
    });
    const {client} = createClient(fetchImplementation, storage);

    await expect(client.request('/messages', {method: 'POST'})).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
    expect(fetchImplementation).toHaveBeenCalledTimes(1);
    await expect(storage.restore()).resolves.toEqual(newLoginTokens);
  });

  it('does not restore a session cleared while a request was in flight', async () => {
    const storage = createStorage();
    const fetchImplementation = jest.fn().mockImplementationOnce(async () => {
      await storage.clear();
      return createResponse({error: {}}, 401);
    });
    const {client} = createClient(fetchImplementation, storage);

    await expect(client.request('/users/me')).rejects.toMatchObject({status: 401});

    expect(fetchImplementation).toHaveBeenCalledTimes(1);
    expect(storage.replace).not.toHaveBeenCalled();
  });

  it('clears the session and preserves the refresh failure', async () => {
    const refreshError = createApiErrorFixture({
      code: 'INVALID_REFRESH_TOKEN',
      message: 'Invalid or expired refresh token',
      requestId: 'request-refresh',
    });
    const fetchImplementation = jest
      .fn()
      .mockResolvedValueOnce(createResponse({error: {}}, 401))
      .mockResolvedValueOnce(createResponse(refreshError, 401));
    const {client, storage} = createClient(fetchImplementation);

    await expect(client.request('/users/me')).rejects.toMatchObject({
      code: 'INVALID_REFRESH_TOKEN',
      message: 'Invalid or expired refresh token',
      requestId: 'request-refresh',
      status: 401,
    });
    expect(storage.clearIfMatches).toHaveBeenCalledWith({revision: 0, tokens: initialTokens});
    expect(storage.replace).not.toHaveBeenCalled();
  });

  it('does not refresh or retry a second 401', async () => {
    const fetchImplementation = jest
      .fn()
      .mockResolvedValueOnce(createResponse({error: {}}, 401))
      .mockResolvedValueOnce(createResponse(rotatedTokens))
      .mockResolvedValueOnce(createResponse({error: {}}, 401));
    const {client} = createClient(fetchImplementation);

    await expect(client.request('/users/me')).rejects.toMatchObject({status: 401});

    expect(fetchImplementation).toHaveBeenCalledTimes(3);
  });

  it('does not refresh for non-401 failures', async () => {
    const fetchImplementation = jest.fn().mockResolvedValue(createResponse({error: {}}, 500));
    const {client, storage} = createClient(fetchImplementation);

    await expect(client.request('/users/me')).rejects.toMatchObject({status: 500});

    expect(fetchImplementation).toHaveBeenCalledTimes(1);
    expect(storage.replace).not.toHaveBeenCalled();
  });

  describe('freshSessionTokens', () => {
    const validTokens: SessionTokens = {
      accessToken: createAccessTokenFixture(now + 10 * 60_000),
      refreshToken: 'valid-refresh-token',
    };

    it('returns the stored session while the access token stays valid', async () => {
      const fetchImplementation = jest.fn() as jest.MockedFunction<typeof fetch>;
      const {client} = createClient(fetchImplementation, createStorage(validTokens));

      await expect(client.freshSessionTokens()).resolves.toEqual(validTokens);
      expect(fetchImplementation).not.toHaveBeenCalled();
    });

    it('returns null without a stored session', async () => {
      const fetchImplementation = jest.fn() as jest.MockedFunction<typeof fetch>;
      const {client} = createClient(fetchImplementation, createStorage(null));

      await expect(client.freshSessionTokens()).resolves.toBeNull();
      expect(fetchImplementation).not.toHaveBeenCalled();
    });

    it('rotates an access token that expires within 30 seconds', async () => {
      const expiringTokens = {
        accessToken: createAccessTokenFixture(now + 30_000),
        refreshToken: 'expiring-refresh-token',
      };
      const fetchImplementation = jest.fn().mockResolvedValue(createResponse(rotatedTokens));
      const {client, storage} = createClient(fetchImplementation, createStorage(expiringTokens));

      await expect(client.freshSessionTokens()).resolves.toEqual(rotatedTokens);
      expect(refreshCalls(fetchImplementation)).toHaveLength(1);
      expect(storage.replace).toHaveBeenCalledWith(
        {revision: 0, tokens: expiringTokens},
        rotatedTokens,
      );
    });

    it('rotates a rejected access token even before it expires', async () => {
      const fetchImplementation = jest.fn().mockResolvedValue(createResponse(rotatedTokens));
      const {client} = createClient(fetchImplementation, createStorage(validTokens));

      await expect(
        client.freshSessionTokens({rejectedAccessToken: validTokens.accessToken}),
      ).resolves.toEqual(rotatedTokens);
      expect(refreshCalls(fetchImplementation)).toHaveLength(1);
    });

    it('keeps a stored token that differs from the rejected one', async () => {
      const fetchImplementation = jest.fn() as jest.MockedFunction<typeof fetch>;
      const {client} = createClient(fetchImplementation, createStorage(validTokens));

      await expect(
        client.freshSessionTokens({rejectedAccessToken: 'previous-access-token'}),
      ).resolves.toEqual(validTokens);
      expect(fetchImplementation).not.toHaveBeenCalled();
    });

    it('does not refresh a just-rotated token again when the device clock runs ahead', async () => {
      const skewedTokens = {
        accessToken: createAccessTokenFixture(now - 60_000),
        refreshToken: 'skewed-refresh-token',
      };
      const fetchImplementation = jest.fn().mockResolvedValue(createResponse(skewedTokens));
      const {client} = createClient(fetchImplementation);

      await expect(client.freshSessionTokens()).resolves.toEqual(skewedTokens);
      await expect(client.freshSessionTokens()).resolves.toEqual(skewedTokens);
      expect(refreshCalls(fetchImplementation)).toHaveLength(1);

      fetchImplementation.mockResolvedValue(createResponse(rotatedTokens));
      await expect(
        client.freshSessionTokens({rejectedAccessToken: skewedTokens.accessToken}),
      ).resolves.toEqual(rotatedTokens);
      expect(refreshCalls(fetchImplementation)).toHaveLength(2);
    });

    it('shares the refresh with a concurrent REST retry', async () => {
      let resolveRefresh!: (response: Response) => void;
      const refreshResponse = new Promise<Response>(resolve => {
        resolveRefresh = resolve;
      });
      const fetchImplementation = jest.fn((url: string | URL | Request) =>
        String(url).endsWith('/auth/refresh')
          ? refreshResponse
          : Promise.resolve(
              fetchImplementation.mock.calls.length === 1
                ? createResponse({error: {}}, 401)
                : createResponse({ok: true}),
            ),
      ) as jest.MockedFunction<typeof fetch>;
      const {client} = createClient(fetchImplementation);

      const request = client.request('/conversations');
      await waitForFetchCalls(fetchImplementation, 2);
      const realtimeTokens = client.freshSessionTokens();
      resolveRefresh(createResponse(rotatedTokens));

      await expect(request).resolves.toEqual({ok: true});
      await expect(realtimeTokens).resolves.toEqual(rotatedTokens);
      expect(refreshCalls(fetchImplementation)).toHaveLength(1);
    });

    it('clears the session when the refresh fails', async () => {
      const fetchImplementation = jest.fn().mockResolvedValue(
        createResponse(
          createApiErrorFixture({
            code: 'INVALID_REFRESH_TOKEN',
            message: 'Invalid or expired refresh token',
            requestId: 'request-refresh',
          }),
          401,
        ),
      );
      const {client, storage} = createClient(fetchImplementation, createStorage(validTokens));

      await expect(
        client.freshSessionTokens({rejectedAccessToken: validTokens.accessToken}),
      ).rejects.toMatchObject({code: 'INVALID_REFRESH_TOKEN'});
      expect(storage.clearIfMatches).toHaveBeenCalledWith({revision: 0, tokens: validTokens});
    });
  });
});
