type JsonResponseOptions = {
  status?: number;
  headers?: Record<string, string>;
};

export function mockFetchJson(
  body: unknown,
  {status = 200, headers = {'content-type': 'application/json'}}: JsonResponseOptions = {},
) {
  const response = {
    headers: new Headers(headers),
    json: jest.fn().mockResolvedValue(body),
    ok: status >= 200 && status < 300,
    status,
  } as unknown as Response;
  const fetchMock = jest.spyOn(global, 'fetch');

  fetchMock.mockResolvedValue(response);

  return fetchMock;
}
