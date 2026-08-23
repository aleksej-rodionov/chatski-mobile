import {authenticatedRestClient} from '@/api';

import {conversationsApi} from './conversations-api';

describe('conversationsApi', () => {
  it('loads the authenticated conversation list', async () => {
    const request = jest
      .spyOn(authenticatedRestClient, 'request')
      .mockResolvedValue({conversations: []});
    const signal = new AbortController().signal;

    await conversationsApi.list(signal);

    expect(request).toHaveBeenCalledWith('/conversations', expect.objectContaining({signal}));
  });

  it('creates a direct conversation with the selected participant', async () => {
    const request = jest
      .spyOn(authenticatedRestClient, 'request')
      .mockResolvedValue({conversation: {}});

    await conversationsApi.createDirect('a8584b33-805d-40d9-854c-50cba835aada');

    expect(request).toHaveBeenCalledWith(
      '/conversations/direct',
      expect.objectContaining({
        json: {participantId: 'a8584b33-805d-40d9-854c-50cba835aada'},
        method: 'POST',
      }),
    );
  });
});
