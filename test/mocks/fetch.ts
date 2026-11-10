type JsonResponseOptions = {
  status?: number;
  headers?: Record<string, string>;
};

export function mockFetchJson(
  body: unknown,
  {status = 200, headers = {'content-type': 'application/json'}}: JsonResponseOptions = {},
) {
  const text = body === undefined ? '' : JSON.stringify(body);
  const response = {
    headers: new Headers(headers),
    json: jest.fn(async () => JSON.parse(text) as unknown),
    ok: status >= 200 && status < 300,
    status,
    text: jest.fn().mockResolvedValue(text),
  } as unknown as Response;
  const fetchMock = jest.spyOn(global, 'fetch');

  fetchMock.mockResolvedValue(response);

  return fetchMock;
}
