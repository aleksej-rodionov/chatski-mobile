import {
  InfiniteQueryObserver,
  QueryClient,
  QueryObserver,
  type InfiniteData,
} from '@tanstack/react-query';
import {waitFor} from '@testing-library/react-native';

import type {Conversation, Message, MessagesPage} from '@/domain';
import type {RealtimeConnectionStatus, RealtimeEvent} from '@/realtime';

import {
  conversationQueryKey,
  conversationsQueryKey,
  messageHistoryQueryKey,
} from './conversation-queries';
import {RealtimeQueryReconciler} from './realtime-query-reconciler';

const conversationId = '9160fc10-55dc-4e55-a6f9-dbd1cf1673d7';
const secondConversationId = '526d2c2a-f863-4f57-b840-8041a1ca9f7d';
const sender = {id: '45b87159-58fb-420c-87e1-8343f702c9dc', username: 'alice'};
const participant = {id: 'cd17e248-6fd9-417b-a3a0-79cfdd0882c5', username: 'bob'};

class FakeRealtime {
  private eventListener: ((event: RealtimeEvent) => void) | null = null;
  private statusListener: ((status: RealtimeConnectionStatus) => void) | null = null;

  emitEvent(event: RealtimeEvent): void {
    this.eventListener?.(event);
  }

  emitStatus(status: RealtimeConnectionStatus): void {
    this.statusListener?.(status);
  }

  subscribe(listener: (event: RealtimeEvent) => void): () => void {
    this.eventListener = listener;
    return () => {
      this.eventListener = null;
    };
  }

  subscribeStatus(listener: (status: RealtimeConnectionStatus) => void): () => void {
    this.statusListener = listener;
    return () => {
      this.statusListener = null;
    };
  }
}

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {gcTime: Number.POSITIVE_INFINITY, retry: false},
    },
  });
}

function createMessage(overrides: Partial<Message> = {}): Message {
  const createdAt = new Date('2026-01-01T12:00:00.000Z');

  return {
    clientMessageId: '066fd745-b52c-4220-a496-7851cbdf5043',
    content: 'Hello',
    conversationId,
    createdAt,
    deletedAt: null,
    id: '1b52880a-9b76-486a-bc84-a73de8cae75a',
    sender,
    senderId: sender.id,
    updatedAt: createdAt,
    ...overrides,
  };
}

function createConversation(overrides: Partial<Conversation> = {}): Conversation {
  const createdAt = new Date('2026-01-01T00:00:00.000Z');

  return {
    createdAt,
    creator: sender,
    creatorId: sender.id,
    id: conversationId,
    participants: [
      {...sender, joinedAt: createdAt},
      {...participant, joinedAt: createdAt},
    ],
    type: 'DIRECT',
    unreadCount: 0,
    updatedAt: createdAt,
    ...overrides,
  };
}

function createHistory(messages: Message[]): InfiniteData<MessagesPage> {
  return {
    pageParams: [null],
    pages: [{messages, nextCursor: null}],
  };
}

describe('RealtimeQueryReconciler', () => {
  it('refetches in-flight conversation and history queries after reconnect', async () => {
    const queryClient = createQueryClient();
    const realtime = new FakeRealtime();
    const reconciler = new RealtimeQueryReconciler(realtime);
    const conversation = createConversation();
    const message = createMessage();
    const historyQueryKey = messageHistoryQueryKey(conversationId);
    let resolveConversations!: (response: {conversations: Conversation[]}) => void;
    let resolveHistory!: (page: MessagesPage) => void;
    const conversationsQueryFn = jest
      .fn()
      .mockReturnValueOnce(
        new Promise<{conversations: Conversation[]}>(resolve => {
          resolveConversations = resolve;
        }),
      )
      .mockResolvedValue({conversations: [conversation]});
    const historyQueryFn = jest
      .fn()
      .mockReturnValueOnce(
        new Promise<MessagesPage>(resolve => {
          resolveHistory = resolve;
        }),
      )
      .mockResolvedValue({messages: [message], nextCursor: null});
    const conversationsObserver = new QueryObserver(queryClient, {
      queryKey: conversationsQueryKey,
      queryFn: conversationsQueryFn,
      staleTime: Infinity,
    });
    const historyObserver = new InfiniteQueryObserver(queryClient, {
      queryKey: historyQueryKey,
      queryFn: historyQueryFn,
      initialPageParam: null,
      getNextPageParam: () => undefined,
      staleTime: Infinity,
    });
    const unsubscribeConversations = conversationsObserver.subscribe(() => undefined);
    const unsubscribeHistory = historyObserver.subscribe(() => undefined);
    const fetchingConversations = conversationsObserver.refetch({cancelRefetch: false});
    const fetchingHistory = historyObserver.refetch({cancelRefetch: false});

    reconciler.start({queryClient});
    realtime.emitStatus('closed');
    realtime.emitStatus('open');
    expect(conversationsQueryFn).toHaveBeenCalledTimes(1);
    expect(historyQueryFn).toHaveBeenCalledTimes(1);
    resolveConversations({conversations: []});
    resolveHistory({messages: [], nextCursor: null});
    await Promise.all([fetchingConversations, fetchingHistory]);

    await waitFor(() => {
      expect(conversationsQueryFn).toHaveBeenCalledTimes(2);
      expect(historyQueryFn).toHaveBeenCalledTimes(2);
      expect(queryClient.getQueryData(conversationsQueryKey)).toEqual({
        conversations: [conversation],
      });
      expect(queryClient.getQueryData(historyQueryKey)).toEqual(createHistory([message]));
    });
    reconciler.stop();
    unsubscribeConversations();
    unsubscribeHistory();
    queryClient.clear();
  });

  it('refetches the conversation list after an in-flight initial load settles', async () => {
    const queryClient = createQueryClient();
    const realtime = new FakeRealtime();
    const reconciler = new RealtimeQueryReconciler(realtime);
    const conversation = createConversation();
    let resolveConversations!: (response: {conversations: Conversation[]}) => void;
    const oldRequest = new Promise<{conversations: Conversation[]}>(resolve => {
      resolveConversations = resolve;
    });
    const queryFn = jest
      .fn()
      .mockReturnValueOnce(oldRequest)
      .mockResolvedValue({conversations: [conversation]});
    const observer = new QueryObserver(queryClient, {
      queryKey: conversationsQueryKey,
      queryFn,
      staleTime: Infinity,
    });
    const unsubscribe = observer.subscribe(() => undefined);
    const fetching = observer.refetch({cancelRefetch: false});

    reconciler.start({queryClient});
    realtime.emitEvent({type: 'message.created', message: createMessage()});
    expect(queryFn).toHaveBeenCalledTimes(1);
    resolveConversations({conversations: []});
    await fetching;

    await waitFor(() => {
      expect(queryFn).toHaveBeenCalledTimes(2);
      expect(queryClient.getQueryData(conversationsQueryKey)).toEqual({
        conversations: [conversation],
      });
      expect(queryClient.getQueryState(conversationsQueryKey)?.fetchStatus).toBe('idle');
    });
    reconciler.stop();
    unsubscribe();
    queryClient.clear();
  });

  it.each(['inactive', 'stopped', 'restarted', 'removed'])(
    'handles a pending history refetch when the history is %s',
    async scenario => {
      const queryClient = createQueryClient();
      const realtime = new FakeRealtime();
      const reconciler = new RealtimeQueryReconciler(realtime);
      const queryKey = messageHistoryQueryKey(conversationId);
      let resolveHistory!: (page: MessagesPage) => void;
      const queryFn = jest.fn(
        () =>
          new Promise<MessagesPage>(resolve => {
            resolveHistory = resolve;
          }),
      );
      const fetching = queryClient
        .fetchInfiniteQuery({
          queryKey,
          queryFn,
          initialPageParam: null,
          getNextPageParam: () => undefined,
        })
        .catch(() => undefined);
      reconciler.start({queryClient});
      realtime.emitEvent({type: 'message.created', message: createMessage()});
      if (scenario === 'stopped' || scenario === 'restarted') {
        reconciler.stop();
        if (scenario === 'restarted') reconciler.start({queryClient});
      } else if (scenario === 'removed') {
        queryClient.removeQueries({queryKey});
        queryClient.setQueryData(queryKey, createHistory([]));
      }
      resolveHistory({messages: [], nextCursor: null});
      await fetching;
      expect(queryFn).toHaveBeenCalledTimes(1);
      expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(scenario === 'inactive');
      reconciler.stop();
      queryClient.clear();
    },
  );

  it.each(['initial load', 'refresh', 'failed refresh'])(
    'refetches after an in-flight %s settles and coalesces realtime events',
    async scenario => {
      const queryClient = createQueryClient();
      const realtime = new FakeRealtime();
      const reconciler = new RealtimeQueryReconciler(realtime);
      const message = createMessage({content: 'Edited'});
      const queryKey = messageHistoryQueryKey(conversationId);
      let resolveHistory!: (page: MessagesPage) => void;
      let rejectHistory!: (error: Error) => void;
      const oldRequest = new Promise<MessagesPage>((resolve, reject) => {
        resolveHistory = resolve;
        rejectHistory = reject;
      });
      const queryFn = jest
        .fn()
        .mockReturnValueOnce(oldRequest)
        .mockResolvedValue({
          messages: [message],
          nextCursor: null,
        });
      if (scenario !== 'initial load') {
        queryClient.setQueryData(queryKey, createHistory([createMessage()]));
      }
      const observer = new InfiniteQueryObserver(queryClient, {
        queryKey,
        queryFn,
        initialPageParam: null,
        getNextPageParam: () => undefined,
        staleTime: Infinity,
      });
      const unsubscribe = observer.subscribe(() => undefined);
      const fetching = observer.refetch({cancelRefetch: false});
      reconciler.start({queryClient});
      realtime.emitEvent({type: 'message.created', message: createMessage()});
      realtime.emitEvent({type: 'message.updated', message});
      expect(queryFn).toHaveBeenCalledTimes(1);

      if (scenario === 'failed refresh') {
        rejectHistory(new Error('Request failed'));
      } else {
        resolveHistory({
          messages: scenario === 'initial load' ? [] : [createMessage()],
          nextCursor: null,
        });
      }
      await fetching;
      await waitFor(() => {
        expect(queryFn).toHaveBeenCalledTimes(2);
        expect(queryClient.getQueryData(queryKey)).toEqual(createHistory([message]));
        expect(queryClient.getQueryState(queryKey)?.fetchStatus).toBe('idle');
      });
      reconciler.stop();
      unsubscribe();
      queryClient.clear();
    },
  );

  it('adds incoming realtime messages to cached history in newest-first order', async () => {
    const queryClient = createQueryClient();
    const realtime = new FakeRealtime();
    const reconciler = new RealtimeQueryReconciler(realtime);
    const olderMessage = createMessage({
      clientMessageId: 'bfef3056-c260-4411-846f-e1bf63eb3f21',
      createdAt: new Date('2026-01-01T11:00:00.000Z'),
      id: '747d2f11-adf9-4f33-bbdc-8d584bc5241c',
      updatedAt: new Date('2026-01-01T11:00:00.000Z'),
    });
    const newerMessage = createMessage({
      clientMessageId: '89ba7c72-99ad-4797-a171-3852176904fc',
      createdAt: new Date('2026-01-01T13:00:00.000Z'),
      id: 'e1a73598-0bb4-4a72-b68d-a0a3c4634a66',
      updatedAt: new Date('2026-01-01T13:00:00.000Z'),
    });
    const queryKey = messageHistoryQueryKey(conversationId);
    queryClient.setQueryData(queryKey, createHistory([olderMessage]));

    reconciler.start({queryClient});
    realtime.emitEvent({message: newerMessage, type: 'message.created'});

    await waitFor(() =>
      expect(
        queryClient.getQueryData<InfiniteData<MessagesPage>>(queryKey)?.pages[0]?.messages,
      ).toEqual([newerMessage, olderMessage]),
    );
    queryClient.clear();
  });

  it('replaces existing cached messages by clientMessageId instead of duplicating them', async () => {
    const queryClient = createQueryClient();
    const realtime = new FakeRealtime();
    const reconciler = new RealtimeQueryReconciler(realtime);
    const optimisticMessage = createMessage({
      content: 'Optimistic',
      id: '747d2f11-adf9-4f33-bbdc-8d584bc5241c',
    });
    const confirmedMessage = createMessage({
      content: 'Confirmed',
      id: 'e1a73598-0bb4-4a72-b68d-a0a3c4634a66',
    });
    const queryKey = messageHistoryQueryKey(conversationId);
    queryClient.setQueryData(queryKey, createHistory([optimisticMessage]));

    reconciler.start({queryClient});
    realtime.emitEvent({message: confirmedMessage, type: 'message.ack', deduplicated: true});

    await waitFor(() =>
      expect(
        queryClient.getQueryData<InfiniteData<MessagesPage>>(queryKey)?.pages[0]?.messages,
      ).toEqual([confirmedMessage]),
    );
    queryClient.clear();
  });

  it.each(['message.updated', 'message.deleted'] as const)(
    'replaces cached messages for %s events',
    async type => {
      const queryClient = createQueryClient();
      const realtime = new FakeRealtime();
      const reconciler = new RealtimeQueryReconciler(realtime);
      const originalMessage = createMessage();
      const updatedMessage = createMessage({
        content: type === 'message.updated' ? 'Edited' : originalMessage.content,
        deletedAt: type === 'message.deleted' ? new Date('2026-01-01T13:00:00.000Z') : null,
        updatedAt: new Date('2026-01-01T13:00:00.000Z'),
      });
      const queryKey = messageHistoryQueryKey(conversationId);
      queryClient.setQueryData(queryKey, createHistory([originalMessage]));

      reconciler.start({queryClient});
      realtime.emitEvent({message: updatedMessage, type});

      await waitFor(() =>
        expect(
          queryClient.getQueryData<InfiniteData<MessagesPage>>(queryKey)?.pages[0]?.messages,
        ).toEqual([updatedMessage]),
      );
      queryClient.clear();
    },
  );

  it('does not insert an update-only event when the message is outside loaded pages', async () => {
    const queryClient = createQueryClient();
    const realtime = new FakeRealtime();
    const reconciler = new RealtimeQueryReconciler(realtime);
    const loadedMessage = createMessage();
    const offPageMessage = createMessage({
      clientMessageId: 'b55ff51c-f5a8-48f8-80dd-7214c83dbe81',
      createdAt: new Date('2025-12-01T12:00:00.000Z'),
      deletedAt: new Date('2026-01-01T13:00:00.000Z'),
      id: 'ff5f5ff2-e245-449f-9b7c-241f5a707c7e',
      updatedAt: new Date('2026-01-01T13:00:00.000Z'),
    });
    const queryKey = messageHistoryQueryKey(conversationId);
    queryClient.setQueryData(queryKey, createHistory([loadedMessage]));

    reconciler.start({queryClient});
    realtime.emitEvent({message: offPageMessage, type: 'message.deleted'});

    await waitFor(() => expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(true));
    expect(
      queryClient.getQueryData<InfiniteData<MessagesPage>>(queryKey)?.pages[0]?.messages,
    ).toEqual([loadedMessage]);
    queryClient.clear();
  });

  it('keeps an in-flight initial history request running after a message event', async () => {
    const queryClient = createQueryClient();
    const realtime = new FakeRealtime();
    const reconciler = new RealtimeQueryReconciler(realtime);
    const message = createMessage();
    const queryKey = messageHistoryQueryKey(conversationId);
    let resolveHistory: ((page: MessagesPage) => void) | undefined;
    const historyPromise = queryClient.fetchInfiniteQuery({
      getNextPageParam: () => undefined,
      initialPageParam: null,
      queryFn: () =>
        new Promise<MessagesPage>(resolve => {
          resolveHistory = resolve;
        }),
      queryKey,
    });

    reconciler.start({queryClient});
    realtime.emitEvent({message, type: 'message.created'});
    resolveHistory?.({messages: [message], nextCursor: null});

    await expect(historyPromise).resolves.toEqual(createHistory([message]));
    expect(queryClient.getQueryState(queryKey)?.status).toBe('success');
    queryClient.clear();
  });

  it('updates cached participants and invalidates the conversation list', async () => {
    const queryClient = createQueryClient();
    const realtime = new FakeRealtime();
    const reconciler = new RealtimeQueryReconciler(realtime);
    const joinedAt = new Date('2026-01-01T14:00:00.000Z');
    const addedParticipant = {
      id: '6775e74b-6fcf-4353-a770-580e87e9e868',
      joinedAt,
      username: 'carol',
    };
    queryClient.setQueryData(conversationsQueryKey, {
      conversations: [createConversation({type: 'GROUP'})],
    });
    queryClient.setQueryData(conversationQueryKey(conversationId), {
      conversation: createConversation({type: 'GROUP'}),
    });

    reconciler.start({queryClient});
    realtime.emitEvent({
      conversationId,
      participants: [addedParticipant],
      type: 'participant.added',
    });

    await waitFor(() =>
      expect(
        queryClient.getQueryData<{conversations: Conversation[]}>(conversationsQueryKey)
          ?.conversations[0]?.participants,
      ).toContainEqual(addedParticipant),
    );
    expect(
      queryClient.getQueryData<{conversation: Conversation}>(conversationQueryKey(conversationId))
        ?.conversation.participants,
    ).toContainEqual(addedParticipant);
    expect(queryClient.getQueryState(conversationsQueryKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(conversationQueryKey(conversationId))?.isInvalidated).toBe(
      true,
    );
    queryClient.clear();
  });

  it('removes a departed participant from the cached conversation', async () => {
    const queryClient = createQueryClient();
    const realtime = new FakeRealtime();
    const reconciler = new RealtimeQueryReconciler(realtime);
    const conversation = createConversation({type: 'GROUP'});
    queryClient.setQueryData(conversationsQueryKey, {conversations: [conversation]});
    queryClient.setQueryData(conversationQueryKey(conversationId), {conversation});

    reconciler.start({queryClient});
    realtime.emitEvent({
      conversationId,
      participant: conversation.participants[1]!,
      type: 'participant.left',
    });

    await waitFor(() =>
      expect(
        queryClient.getQueryData<{conversations: Conversation[]}>(conversationsQueryKey)
          ?.conversations[0]?.participants,
      ).toEqual([conversation.participants[0]]),
    );
    expect(
      queryClient.getQueryData<{conversation: Conversation}>(conversationQueryKey(conversationId))
        ?.conversation.participants,
    ).toEqual([conversation.participants[0]]);
    queryClient.clear();
  });

  it('moves a touched cached conversation to the top and invalidates the list for REST reconciliation', async () => {
    const queryClient = createQueryClient();
    const realtime = new FakeRealtime();
    const reconciler = new RealtimeQueryReconciler(realtime);
    const touchedConversation = createConversation();
    const firstConversation = createConversation({
      id: secondConversationId,
      participants: [{...participant, joinedAt: new Date('2026-01-01T00:00:00.000Z')}],
    });
    queryClient.setQueryData(conversationsQueryKey, {
      conversations: [firstConversation, touchedConversation],
    });

    reconciler.start({queryClient});
    realtime.emitEvent({message: createMessage(), type: 'message.created'});

    await waitFor(() =>
      expect(
        queryClient.getQueryData<{conversations: Conversation[]}>(conversationsQueryKey),
      ).toEqual({
        conversations: [touchedConversation, firstConversation],
      }),
    );
    expect(queryClient.getQueryState(conversationsQueryKey)?.isInvalidated).toBe(true);
    queryClient.clear();
  });

  it('invalidates conversations and cached histories after realtime reconnects', async () => {
    const queryClient = createQueryClient();
    const realtime = new FakeRealtime();
    const reconciler = new RealtimeQueryReconciler(realtime);
    const historyQueryKey = messageHistoryQueryKey(conversationId);
    queryClient.setQueryData(conversationsQueryKey, {conversations: [createConversation()]});
    queryClient.setQueryData(historyQueryKey, createHistory([createMessage()]));

    reconciler.start({queryClient});
    realtime.emitStatus('closed');
    realtime.emitStatus('open');

    await waitFor(() => {
      expect(queryClient.getQueryState(conversationsQueryKey)?.isInvalidated).toBe(true);
      expect(queryClient.getQueryState(historyQueryKey)?.isInvalidated).toBe(true);
    });
    queryClient.clear();
  });
});
