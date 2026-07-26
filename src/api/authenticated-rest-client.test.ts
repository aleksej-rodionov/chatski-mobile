import type {SessionTokens} from '@/auth';

import {createApiErrorFixture} from '../../test/fixtures/api';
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
  return {
    json: jest.fn().mockResolvedValue(body),
    ok: status >= 200 && status < 300,
    status,
  } as unknown as Response;
}

function createStorage(tokens: SessionTokens | null = initialTokens) {
  let storedTokens = tokens;

  return {
    clear: jest.fn(async () => {
      storedTokens = null;
    }),
    restore: jest.fn(async () => storedTokens),
    save: jest.fn(async (nextTokens: SessionTokens) => {
      storedTokens = nextTokens;
    }),
  };
}

function createClient(
  fetchImplementation: jest.MockedFunction<typeof fetch>,
  storage = createStorage(),
) {
  const restClient = new RestClient({
    baseUrl: 'https://api.example.com/v1',
    fetch: fetchImplementation,
  });

  return {
    client: new AuthenticatedRestClient({restClient, storage}),
    storage,
  };
}

function getAuthorization(fetchImplementation: jest.MockedFunction<typeof fetch>, call: number) {
  const headers = fetchImplementation.mock.calls[call][1]?.headers as Headers;

  return headers.get('authorization');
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
    expect(storage.save).toHaveBeenCalledWith(rotatedTokens);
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
    expect(storage.save).toHaveBeenCalledTimes(1);
  });

  it('reuses tokens already rotated by another request instead of refreshing again', async () => {
    const storage = createStorage();
    const fetchImplementation = jest
      .fn()
      .mockImplementationOnce(async () => {
        await storage.save(rotatedTokens);
        return createResponse({error: {}}, 401);
      })
      .mockResolvedValueOnce(createResponse({ok: true}));
    const {client} = createClient(fetchImplementation, storage);

    await expect(client.request('/users/me')).resolves.toEqual({ok: true});

    expect(fetchImplementation).toHaveBeenCalledTimes(2);
    expect(getAuthorization(fetchImplementation, 1)).toBe('Bearer new-access-token');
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
    expect(storage.save).not.toHaveBeenCalled();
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
    expect(storage.clear).toHaveBeenCalledTimes(1);
    expect(storage.save).not.toHaveBeenCalled();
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
    expect(storage.save).not.toHaveBeenCalled();
  });
});
