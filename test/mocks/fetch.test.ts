import {createApiErrorFixture} from '../fixtures/api';
import {mockFetchJson} from './fetch';

describe('mockFetchJson', () => {
  it('returns a reusable mocked JSON response', async () => {
    const body = createApiErrorFixture({code: 'UNAUTHORIZED'});
    const fetchMock = mockFetchJson(body, {status: 401});

    const response = await fetch('/session');

    expect(fetchMock).toHaveBeenCalledWith('/session');
    expect(response).toMatchObject({ok: false, status: 401});
    await expect(response.json()).resolves.toEqual(body);
  });
});
