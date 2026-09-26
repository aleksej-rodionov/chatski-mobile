import {QueryClient, type InfiniteData} from '@tanstack/react-query';

import type {Conversation, Message, MessagesPage} from '@/domain';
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

export class RealtimeQueryReconciler {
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
    this.queryClient = null;
    this.previousStatus = null;
  }

  private async handleEvent(event: RealtimeEvent): Promise<void> {
    if (event.type !== 'message.created' && event.type !== 'message.ack') {
      return;
    }

    const queryClient = this.queryClient;

    if (!queryClient) {
      return;
    }

    const {message} = event;
    const historyQueryKey = messageHistoryQueryKey(message.conversationId);

    await queryClient.cancelQueries({queryKey: historyQueryKey});
    queryClient.setQueryData<InfiniteData<MessagesPage>>(historyQueryKey, current =>
      upsertMessage(current, message),
    );
    queryClient.setQueryData<ConversationsResponse>(conversationsQueryKey, current =>
      moveConversationToTop(current, message.conversationId),
    );
    await queryClient.invalidateQueries({exact: true, queryKey: conversationsQueryKey});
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
