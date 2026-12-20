import {apiErrorSchema} from '@/domain';
import type {ZodType} from 'zod';

type QueryPrimitive = boolean | number | string;

export type QueryValue = QueryPrimitive | null | undefined | readonly QueryPrimitive[];

export type QueryParameters = Readonly<Record<string, QueryValue>>;

export type RestRequestOptions<T = unknown> = Omit<RequestInit, 'body'> & {
  json?: unknown;
  query?: QueryParameters;
  responseSchema?: ZodType<T>;
};

type RestClientOptions = {
  baseUrl: string;
  fetch?: typeof fetch;
};

type RestClientErrorOptions = {
  cause?: unknown;
  code: string;
  message: string;
  requestId?: string;
  status: number | null;
};

export class RestClientError extends Error {
  readonly code: string;
  readonly requestId: string | undefined;
  readonly status: number | null;

  constructor({cause, code, message, requestId, status}: RestClientErrorOptions) {
    super(message, cause === undefined ? undefined : {cause});
    this.name = 'RestClientError';
    this.code = code;
    this.requestId = requestId;
    this.status = status;
  }
}

function appendQuery(url: URL, query: QueryParameters | undefined) {
  if (!query) {
    return;
  }

  for (const [key, value] of Object.entries(query)) {
    if (value === null || value === undefined) {
      continue;
    }

    const values = Array.isArray(value) ? value : [value];

    for (const item of values) {
      url.searchParams.append(key, String(item));
    }
  }
}

function isAbortError(error: unknown) {
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
  );
}

export class RestClient {
  private readonly baseUrl: string;
  private readonly fetch: typeof fetch;

  constructor({baseUrl, fetch: fetchImplementation = globalThis.fetch}: RestClientOptions) {
    this.baseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    this.fetch = fetchImplementation;
  }

  async request<T>(
    path: string,
    options: RestRequestOptions<T> & {responseSchema: ZodType<T>},
  ): Promise<T>;
  async request(path: string, options?: RestRequestOptions): Promise<unknown>;
  async request(path: string, options: RestRequestOptions = {}): Promise<unknown> {
    const {headers: inputHeaders, json, query, responseSchema, ...requestInit} = options;
    const url = new URL(path.replace(/^\//, ''), this.baseUrl);
    const headers = new Headers(inputHeaders);

    appendQuery(url, query);

    if (json !== undefined && !headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }

    let response: Response;

    try {
      response = await this.fetch(url.toString(), {
        ...requestInit,
        body: json === undefined ? undefined : JSON.stringify(json),
        headers,
      });
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }

      throw new RestClientError({
        cause: error,
        code: 'NETWORK_ERROR',
        message: 'The request could not be completed',
        status: null,
      });
    }

    if (!response.ok) {
      throw await this.createResponseError(response);
    }

    if (response.status === 204) {
      return undefined;
    }

    try {
      const text = await response.text();

      if (text.trim() === '' && !responseSchema) {
        return undefined;
      }

      const body: unknown = JSON.parse(text);

      return responseSchema ? responseSchema.parse(body) : body;
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }

      throw new RestClientError({
        cause: error,
        code: 'INVALID_RESPONSE',
        message: 'The server returned an invalid JSON response',
        status: response.status,
      });
    }
  }

  private async createResponseError(response: Response): Promise<RestClientError> {
    let body: unknown;

    try {
      body = await response.json();
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }

      return new RestClientError({
        code: 'HTTP_ERROR',
        message: `Request failed with status ${response.status}`,
        status: response.status,
      });
    }

    const parsedError = apiErrorSchema.safeParse(body);

    if (!parsedError.success) {
      return new RestClientError({
        code: 'HTTP_ERROR',
        message: `Request failed with status ${response.status}`,
        status: response.status,
      });
    }

    return new RestClientError({
      code: parsedError.data.error.code,
      message: parsedError.data.error.message,
      requestId: parsedError.data.error.requestId,
      status: response.status,
    });
  }
}
