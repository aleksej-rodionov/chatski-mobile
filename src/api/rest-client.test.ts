import {z} from 'zod';

import {createApiErrorFixture} from '../../test/fixtures/api';
import {RestClient, RestClientError} from './rest-client';

function createResponse(body: unknown, status = 200) {
  const text = body === undefined ? '' : JSON.stringify(body);

  return {
    json: jest.fn(async () => JSON.parse(text) as unknown),
    ok: status >= 200 && status < 300,
    status,
    text: jest.fn().mockResolvedValue(text),
  } as unknown as Response;
}

function createClient(fetchImplementation: jest.MockedFunction<typeof fetch>) {
  return new RestClient({
    baseUrl: 'https://api.example.com/v1',
    fetch: fetchImplementation,
  });
}

describe('RestClient', () => {
  it('parses successful JSON responses', async () => {
    const response = createResponse({id: 'user-1'});
    const fetchImplementation = jest.fn().mockResolvedValue(response);
    const client = createClient(fetchImplementation);

    const result = client.request('/users/me', {
      responseSchema: z.object({id: z.string()}),
    });

    await expect(result).resolves.toEqual({id: 'user-1'});
    expect(fetchImplementation).toHaveBeenCalledWith(
      'https://api.example.com/v1/users/me',
      expect.objectContaining({headers: expect.any(Headers)}),
    );
  });

  it('returns undefined without parsing a 204 response', async () => {
    const response = createResponse(undefined, 204);
    const fetchImplementation = jest.fn().mockResolvedValue(response);
    const client = createClient(fetchImplementation);

    await expect(client.request('/auth/logout', {method: 'POST'})).resolves.toBeUndefined();
    expect(response.json).not.toHaveBeenCalled();
  });

  it('returns undefined for an empty 202 response', async () => {
    const response = createResponse(undefined, 202);
    const fetchImplementation = jest.fn().mockResolvedValue(response);
    const client = createClient(fetchImplementation);

    await expect(
      client.request('/auth/forgot-password', {json: {email: 'user@example.com'}, method: 'POST'}),
    ).resolves.toBeUndefined();
  });

  it('rejects an empty successful response when a response schema is expected', async () => {
    const response = createResponse(undefined);
    const fetchImplementation = jest.fn().mockResolvedValue(response);
    const client = createClient(fetchImplementation);

    const request = client.request('/users/me', {
      responseSchema: z.object({id: z.string()}),
    });

    await expect(request).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      status: 200,
    });
  });

  it('serializes query parameters and skips nullish values', async () => {
    const fetchImplementation = jest.fn().mockResolvedValue(createResponse([]));
    const client = createClient(fetchImplementation);

    await client.request('/messages?existing=value', {
      query: {
        active: true,
        beforeId: undefined,
        limit: 20,
        participant: ['user-1', 'user-2'],
        search: null,
      },
    });

    const requestedUrl = new URL(fetchImplementation.mock.calls[0][0] as string);

    expect(Object.fromEntries(requestedUrl.searchParams)).toEqual({
      active: 'true',
      existing: 'value',
      limit: '20',
      participant: 'user-2',
    });
    expect(requestedUrl.searchParams.getAll('participant')).toEqual(['user-1', 'user-2']);
  });

  it('serializes a JSON request body and preserves custom headers', async () => {
    const fetchImplementation = jest.fn().mockResolvedValue(createResponse({created: true}, 201));
    const client = createClient(fetchImplementation);

    await client.request('/users', {
      headers: {'x-request-id': 'request-1'},
      json: {username: 'snow'},
      method: 'POST',
    });

    const request = fetchImplementation.mock.calls[0][1];
    const headers = request?.headers as Headers;

    expect(request?.body).toBe('{"username":"snow"}');
    expect(headers.get('content-type')).toBe('application/json');
    expect(headers.get('x-request-id')).toBe('request-1');
  });

  it('forwards the cancellation signal and preserves AbortError', async () => {
    const abortError = Object.assign(new Error('Aborted'), {name: 'AbortError'});
    const fetchImplementation = jest.fn().mockRejectedValue(abortError);
    const client = createClient(fetchImplementation);
    const controller = new AbortController();

    const request = client.request('/messages', {signal: controller.signal});

    await expect(request).rejects.toBe(abortError);
    expect(fetchImplementation).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({signal: controller.signal}),
    );
  });

  it('preserves AbortError while parsing a successful response', async () => {
    const abortError = Object.assign(new Error('Aborted'), {name: 'AbortError'});
    const response = createResponse(undefined);
    jest.mocked(response.text).mockRejectedValue(abortError);
    const fetchImplementation = jest.fn().mockResolvedValue(response);
    const client = createClient(fetchImplementation);

    await expect(client.request('/messages')).rejects.toBe(abortError);
  });

  it('preserves AbortError while parsing an error response', async () => {
    const abortError = Object.assign(new Error('Aborted'), {name: 'AbortError'});
    const response = createResponse(undefined, 401);
    jest.mocked(response.json).mockRejectedValue(abortError);
    const fetchImplementation = jest.fn().mockResolvedValue(response);
    const client = createClient(fetchImplementation);

    await expect(client.request('/messages')).rejects.toBe(abortError);
  });

  it('normalizes backend API errors', async () => {
    const body = createApiErrorFixture({
      code: 'UNAUTHORIZED',
      message: 'Authentication is required',
      requestId: 'request-401',
    });
    const fetchImplementation = jest.fn().mockResolvedValue(createResponse(body, 401));
    const client = createClient(fetchImplementation);

    const request = client.request('/users/me');

    await expect(request).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      message: 'Authentication is required',
      name: 'RestClientError',
      requestId: 'request-401',
      status: 401,
    });
  });

  it('normalizes non-JSON HTTP errors', async () => {
    const response = createResponse(undefined, 502);
    jest.mocked(response.json).mockRejectedValue(new SyntaxError('Unexpected token'));
    const fetchImplementation = jest.fn().mockResolvedValue(response);
    const client = createClient(fetchImplementation);

    await expect(client.request('/users/me')).rejects.toMatchObject({
      code: 'HTTP_ERROR',
      message: 'Request failed with status 502',
      status: 502,
    });
  });

  it('normalizes network failures', async () => {
    const networkError = new TypeError('Network request failed');
    const fetchImplementation = jest.fn().mockRejectedValue(networkError);
    const client = createClient(fetchImplementation);

    const request = client.request('/users/me');

    await expect(request).rejects.toEqual(
      expect.objectContaining<Partial<RestClientError>>({
        cause: networkError,
        code: 'NETWORK_ERROR',
        status: null,
      }),
    );
  });

  it('normalizes invalid JSON in successful responses', async () => {
    const response = createResponse(undefined);
    jest.mocked(response.text).mockResolvedValue('<html>not json</html>');
    const fetchImplementation = jest.fn().mockResolvedValue(response);
    const client = createClient(fetchImplementation);

    await expect(client.request('/users/me')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      status: 200,
    });
  });

  it('normalizes successful JSON that does not match the response schema', async () => {
    const response = createResponse({id: 42});
    const fetchImplementation = jest.fn().mockResolvedValue(response);
    const client = createClient(fetchImplementation);

    const request = client.request('/users/me', {
      responseSchema: z.object({id: z.string()}),
    });

    await expect(request).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      status: 200,
    });
  });
});
