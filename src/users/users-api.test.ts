import {authenticatedRestClient} from '@/api';

import {usersApi} from './users-api';

describe('usersApi', () => {
  it('loads and validates the current profile', async () => {
    const request = jest.spyOn(authenticatedRestClient, 'request').mockResolvedValue({user: {}});

    await usersApi.getCurrent();

    expect(request).toHaveBeenCalledWith('/users/me', expect.objectContaining({signal: undefined}));
  });

  it('updates the username through the authenticated endpoint', async () => {
    const request = jest.spyOn(authenticatedRestClient, 'request').mockResolvedValue({user: {}});

    await usersApi.updateUsername('new_name');

    expect(request).toHaveBeenCalledWith(
      '/users/me',
      expect.objectContaining({json: {username: 'new_name'}, method: 'PATCH'}),
    );
  });

  it('searches with the backend limit', async () => {
    const request = jest.spyOn(authenticatedRestClient, 'request').mockResolvedValue({users: []});

    await usersApi.search('alice');

    expect(request).toHaveBeenCalledWith(
      '/users/search',
      expect.objectContaining({query: {limit: 10, q: 'alice'}, signal: undefined}),
    );
  });
});
