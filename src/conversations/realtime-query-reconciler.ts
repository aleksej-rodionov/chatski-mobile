import {QueryClient, type InfiniteData, type Query, type QueryKey} from '@tanstack/react-query';

import type {Conversation, ConversationParticipant, Message, MessagesPage} from '@/domain';
import {realtimeConnection, type RealtimeConnectionStatus, type RealtimeEvent} from '@/realtime';

import {conversationsQueryKey, messageHistoryQueryKey} from './conversation-queries';

type Unsubscribe = () => void;

type Realtime = {
  subscribe(listener: (event: RealtimeEvent) => void): Unsubscribe;
  subscribeStatus(listener: (status: RealtimeConnectionStatus) => void): Unsubscribe;
};

type StartOptions = {
  queryClient: QueryClient;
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
  private pendingHistoryRefetches = new Map<Query, object>();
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
    this.pendingHistoryRefetches.clear();
    this.queryClient = null;
    this.previousStatus = null;
  }

  private async handleEvent(event: RealtimeEvent): Promise<void> {
    const queryClient = this.queryClient;

    if (!queryClient) {
      return;
    }

    if (event.type === 'participant.added') {
      queryClient.setQueryData<ConversationsResponse>(conversationsQueryKey, current =>
        updateConversationParticipants(current, event.conversationId, participants => [
          ...participants,
          ...event.participants.filter(
            added => !participants.some(participant => participant.id === added.id),
          ),
        ]),
      );
      await queryClient.invalidateQueries({exact: true, queryKey: conversationsQueryKey});
      return;
    }

    if (event.type === 'participant.left') {
      queryClient.setQueryData<ConversationsResponse>(conversationsQueryKey, current =>
        updateConversationParticipants(current, event.conversationId, participants =>
          participants.filter(participant => participant.id !== event.participant.id),
        ),
      );
      await queryClient.invalidateQueries({exact: true, queryKey: conversationsQueryKey});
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
      this.invalidateHistory(queryClient, historyQueryKey),
      queryClient.invalidateQueries({exact: true, queryKey: conversationsQueryKey}),
    ]);
  }

  private async invalidateHistory(queryClient: QueryClient, queryKey: QueryKey): Promise<void> {
    const filters = {exact: true, queryKey};
    const query = queryClient.getQueryCache().find(filters);
    const inFlight = query?.state.fetchStatus !== 'idle' ? query?.promise : undefined;

    if (query && inFlight) {
      if (this.pendingHistoryRefetches.has(query)) {
        return;
      }

      const pending = {};
      this.pendingHistoryRefetches.set(query, pending);
      // Do not cancel the initial load or pagination. Its snapshot may predate the event.
      await queryClient.invalidateQueries({...filters, refetchType: 'none'});
      await inFlight.catch(() => undefined);

      if (this.pendingHistoryRefetches.get(query) !== pending) {
        return;
      }
      this.pendingHistoryRefetches.delete(query);
      if (queryClient.getQueryCache().find(filters) !== query) {
        return;
      }
    }

    // Active histories refetch; inactive histories stay stale until they are opened.
    await queryClient.invalidateQueries(filters, {cancelRefetch: false});
  }

  private async handleStatus(status: RealtimeConnectionStatus): Promise<void> {
    const queryClient = this.queryClient;
    const previousStatus = this.previousStatus;
    this.previousStatus = status;

    if (!queryClient || status !== 'open' || previousStatus === null || previousStatus === 'open') {
      return;
    }

    await queryClient.invalidateQueries({queryKey: conversationsQueryKey});
  }
}

export const realtimeQueryReconciler = new RealtimeQueryReconciler();
