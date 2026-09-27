import {QueryClient, type InfiniteData, type Query, type QueryKey} from '@tanstack/react-query';

import type {Conversation, ConversationParticipant, Message, MessagesPage} from '@/domain';
import {realtimeConnection, type RealtimeConnectionStatus, type RealtimeEvent} from '@/realtime';

import {
  conversationQueryKey,
  conversationsQueryKey,
  messageHistoryQueryKey,
} from './conversation-queries';

type Unsubscribe = () => void;

type Realtime = {
  subscribe(listener: (event: RealtimeEvent) => void): Unsubscribe;
  subscribeStatus(listener: (status: RealtimeConnectionStatus) => void): Unsubscribe;
};

type StartOptions = {
  queryClient: QueryClient;
};

type ConversationResponse = {
  conversation: Conversation;
};

type ConversationsResponse = {
  conversations: Conversation[];
};

function compareMessagesNewestFirst(left: Message, right: Message): number {
  const createdAtDiff = right.createdAt.getTime() - left.createdAt.getTime();

  return createdAtDiff === 0 ? right.id.localeCompare(left.id) : createdAtDiff;
}

function upsertMessage(
  current: InfiniteData<MessagesPage> | undefined,
  message: Message,
  insertIfMissing: boolean,
): InfiniteData<MessagesPage> | undefined {
  if (!current) {
    return current;
  }

  let didReplace = false;
  const pages = current.pages.map(page => ({
    ...page,
    messages: page.messages.map(item => {
      if (item.id === message.id || item.clientMessageId === message.clientMessageId) {
        didReplace = true;
        return message;
      }

      return item;
    }),
  }));

  if (didReplace) {
    return {...current, pages};
  }

  if (!insertIfMissing) {
    return current;
  }

  const [firstPage, ...restPages] = pages;

  if (!firstPage) {
    return current;
  }

  return {
    ...current,
    pages: [
      {...firstPage, messages: [message, ...firstPage.messages].sort(compareMessagesNewestFirst)},
      ...restPages,
    ],
  };
}

function moveConversationToTop(
  current: ConversationsResponse | undefined,
  conversationId: string,
): ConversationsResponse | undefined {
  const conversations = current?.conversations;

  if (!conversations) {
    return current;
  }

  const conversation = conversations.find(item => item.id === conversationId);

  if (!conversation) {
    return current;
  }

  return {
    conversations: [conversation, ...conversations.filter(item => item.id !== conversationId)],
  };
}

function updateConversationParticipants(
  current: ConversationsResponse | undefined,
  conversationId: string,
  update: (participants: ConversationParticipant[]) => ConversationParticipant[],
): ConversationsResponse | undefined {
  if (!current) {
    return current;
  }

  return {
    conversations: current.conversations.map(conversation =>
      conversation.id === conversationId
        ? {...conversation, participants: update(conversation.participants)}
        : conversation,
    ),
  };
}

export class RealtimeQueryReconciler {
  private pendingRefetches = new Map<Query, object>();
  private previousStatus: RealtimeConnectionStatus | null = null;
  private queryClient: QueryClient | null = null;
  private unsubscribe: Unsubscribe[] = [];

  constructor(private readonly realtime: Realtime = realtimeConnection) {}

  start({queryClient}: StartOptions): void {
    this.stop();
    this.queryClient = queryClient;
    this.previousStatus = null;
    this.unsubscribe = [
      this.realtime.subscribe(event => {
        void this.handleEvent(event);
      }),
      this.realtime.subscribeStatus(status => {
        void this.handleStatus(status);
      }),
    ];
  }

  stop(): void {
    for (const unsubscribe of this.unsubscribe) {
      unsubscribe();
    }
    this.unsubscribe = [];
    this.pendingRefetches.clear();
    this.queryClient = null;
    this.previousStatus = null;
  }

  private async handleEvent(event: RealtimeEvent): Promise<void> {
    const queryClient = this.queryClient;

    if (!queryClient) {
      return;
    }

    if (event.type === 'participant.added' || event.type === 'participant.left') {
      const update = (participants: ConversationParticipant[]) =>
        event.type === 'participant.added'
          ? [
              ...participants,
              ...event.participants.filter(
                added => !participants.some(participant => participant.id === added.id),
              ),
            ]
          : participants.filter(participant => participant.id !== event.participant.id);
      const detailQueryKey = conversationQueryKey(event.conversationId);

      queryClient.setQueryData<ConversationsResponse>(conversationsQueryKey, current =>
        updateConversationParticipants(current, event.conversationId, update),
      );
      queryClient.setQueryData<ConversationResponse>(detailQueryKey, current =>
        current
          ? {
              conversation: {
                ...current.conversation,
                participants: update(current.conversation.participants),
              },
            }
          : current,
      );
      await Promise.all([
        this.invalidateAfterInFlight(queryClient, conversationsQueryKey),
        this.invalidateAfterInFlight(queryClient, detailQueryKey),
      ]);
      return;
    }

    if (
      event.type !== 'message.created' &&
      event.type !== 'message.ack' &&
      event.type !== 'message.updated' &&
      event.type !== 'message.deleted'
    ) {
      return;
    }

    const {message} = event;
    const historyQueryKey = messageHistoryQueryKey(message.conversationId);
    const insertIfMissing = event.type === 'message.created' || event.type === 'message.ack';

    queryClient.setQueryData<InfiniteData<MessagesPage>>(historyQueryKey, current =>
      upsertMessage(current, message, insertIfMissing),
    );
    queryClient.setQueryData<ConversationsResponse>(conversationsQueryKey, current =>
      moveConversationToTop(current, message.conversationId),
    );
    await Promise.all([
      this.invalidateAfterInFlight(queryClient, historyQueryKey),
      this.invalidateAfterInFlight(queryClient, conversationsQueryKey),
    ]);
  }

  private async invalidateAfterInFlight(
    queryClient: QueryClient,
    queryKey: QueryKey,
  ): Promise<void> {
    const filters = {exact: true, queryKey};
    const query = queryClient.getQueryCache().find(filters);
    const inFlight = query?.state.fetchStatus !== 'idle' ? query?.promise : undefined;

    if (query && inFlight) {
      if (this.pendingRefetches.has(query)) {
        return;
      }

      const pending = {};
      this.pendingRefetches.set(query, pending);
      // Do not cancel the current load. Its snapshot may predate the event.
      await queryClient.invalidateQueries({...filters, refetchType: 'none'});
      await inFlight.catch(() => undefined);

      if (this.pendingRefetches.get(query) !== pending) {
        return;
      }
      this.pendingRefetches.delete(query);
      if (queryClient.getQueryCache().find(filters) !== query) {
        return;
      }
    }

    // Active queries refetch; inactive queries stay stale until they are opened.
    await queryClient.invalidateQueries(filters, {cancelRefetch: false});
  }

  private async handleStatus(status: RealtimeConnectionStatus): Promise<void> {
    const queryClient = this.queryClient;
    const previousStatus = this.previousStatus;
    this.previousStatus = status;

    if (!queryClient || status !== 'open' || previousStatus === null || previousStatus === 'open') {
      return;
    }

    const queries = queryClient.getQueryCache().findAll({queryKey: conversationsQueryKey});

    await Promise.all(
      queries.map(query => this.invalidateAfterInFlight(queryClient, query.queryKey)),
    );
  }
}

export const realtimeQueryReconciler = new RealtimeQueryReconciler();
