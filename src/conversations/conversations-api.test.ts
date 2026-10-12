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

  it('creates a group conversation with selected participants', async () => {
    const request = jest
      .spyOn(authenticatedRestClient, 'request')
      .mockResolvedValue({conversation: {}});

    await conversationsApi.createGroup([
      'a8584b33-805d-40d9-854c-50cba835aada',
      '28d61b1d-4d62-40fa-b10f-7642f8629532',
    ]);

    expect(request).toHaveBeenCalledWith(
      '/conversations',
      expect.objectContaining({
        json: {
          participantIds: [
            'a8584b33-805d-40d9-854c-50cba835aada',
            '28d61b1d-4d62-40fa-b10f-7642f8629532',
          ],
        },
        method: 'POST',
      }),
    );
  });

  it('loads one conversation by id', async () => {
    const request = jest
      .spyOn(authenticatedRestClient, 'request')
      .mockResolvedValue({conversation: {}});
    const signal = new AbortController().signal;

    await conversationsApi.get('9160fc10-55dc-4e55-a6f9-dbd1cf1673d7', signal);

    expect(request).toHaveBeenCalledWith(
      '/conversations/9160fc10-55dc-4e55-a6f9-dbd1cf1673d7',
      expect.objectContaining({signal}),
    );
  });

  it('adds participants to a group conversation', async () => {
    const request = jest
      .spyOn(authenticatedRestClient, 'request')
      .mockResolvedValue({conversation: {}});

    await conversationsApi.addParticipants('9160fc10-55dc-4e55-a6f9-dbd1cf1673d7', [
      'a8584b33-805d-40d9-854c-50cba835aada',
    ]);

    expect(request).toHaveBeenCalledWith(
      '/conversations/9160fc10-55dc-4e55-a6f9-dbd1cf1673d7/participants',
      expect.objectContaining({
        json: {participantIds: ['a8584b33-805d-40d9-854c-50cba835aada']},
        method: 'POST',
      }),
    );
  });

  it('leaves a group conversation', async () => {
    const request = jest.spyOn(authenticatedRestClient, 'request').mockResolvedValue(undefined);

    await conversationsApi.leave('9160fc10-55dc-4e55-a6f9-dbd1cf1673d7');

    expect(request).toHaveBeenCalledWith(
      '/conversations/9160fc10-55dc-4e55-a6f9-dbd1cf1673d7/participants/me',
      expect.objectContaining({method: 'DELETE'}),
    );
  });

  it('loads conversation messages with the backend cursor pair', async () => {
    const request = jest.spyOn(authenticatedRestClient, 'request').mockResolvedValue({
      messages: [],
      nextCursor: null,
    });
    const signal = new AbortController().signal;

    await conversationsApi.listMessages(
      '9160fc10-55dc-4e55-a6f9-dbd1cf1673d7',
      {
        beforeCreatedAt: new Date('2026-01-01T00:00:00.000Z'),
        beforeId: '1df57c3f-4382-45c8-811b-49090a2c409b',
      },
      signal,
    );

    expect(request).toHaveBeenCalledWith(
      '/conversations/9160fc10-55dc-4e55-a6f9-dbd1cf1673d7/messages',
      expect.objectContaining({
        query: {
          beforeCreatedAt: '2026-01-01T00:00:00.000Z',
          beforeId: '1df57c3f-4382-45c8-811b-49090a2c409b',
        },
        signal,
      }),
    );
  });

  it('marks a conversation as read', async () => {
    const request = jest.spyOn(authenticatedRestClient, 'request').mockResolvedValue(undefined);

    await conversationsApi.markRead('9160fc10-55dc-4e55-a6f9-dbd1cf1673d7');

    expect(request).toHaveBeenCalledWith(
      '/conversations/9160fc10-55dc-4e55-a6f9-dbd1cf1673d7/read',
      expect.objectContaining({method: 'POST'}),
    );
  });

  it('sends a message with its stable client id', async () => {
    const request = jest.spyOn(authenticatedRestClient, 'request').mockResolvedValue({message: {}});
    const signal = new AbortController().signal;

    await conversationsApi.sendMessage(
      {
        clientMessageId: '066fd745-b52c-4220-a496-7851cbdf5043',
        content: 'Hello',
        conversationId: '9160fc10-55dc-4e55-a6f9-dbd1cf1673d7',
      },
      signal,
    );

    expect(request).toHaveBeenCalledWith(
      '/conversations/9160fc10-55dc-4e55-a6f9-dbd1cf1673d7/messages',
      expect.objectContaining({
        json: {
          clientMessageId: '066fd745-b52c-4220-a496-7851cbdf5043',
          content: 'Hello',
        },
        method: 'POST',
        signal,
      }),
    );
  });
});
