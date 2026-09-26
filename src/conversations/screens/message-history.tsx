import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import {useIsFocused} from 'expo-router';
import {useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import {RestClientError} from '@/api';
import type {ConversationUser, Message, MessageCursor, MessagesPage} from '@/domain';
import {usersApi} from '@/users';

import {conversationsQueryKey, messageHistoryQueryKey} from '../conversation-queries';
import {conversationsApi} from '../conversations-api';
import type {OutgoingMessage} from '../message-outbox-storage';
import {useConversationOutbox} from '../use-message-outbox';

function errorMessage(error: unknown, fallback: string) {
  return error instanceof RestClientError ? error.message : fallback;
}

function sortMessagesByHistoryOrder(messages: Message[]) {
  return [...messages].sort((left, right) => {
    const createdAtDiff = left.createdAt.getTime() - right.createdAt.getTime();

    return createdAtDiff === 0 ? left.id.localeCompare(right.id) : createdAtDiff;
  });
}

type UnreadCounts = {conversations: {id: string; unreadCount: number}[]};

type VisibleMessage =
  | {createdAt: Date; id: string; kind: 'confirmed'; message: Message}
  | {
      createdAt: Date;
      id: string;
      item: OutgoingMessage;
      kind: 'outbox';
      sender: ConversationUser;
    };

function sortVisibleMessages(messages: VisibleMessage[]) {
  return [...messages].sort((left, right) => {
    const createdAtDiff = left.createdAt.getTime() - right.createdAt.getTime();

    return createdAtDiff === 0 ? left.id.localeCompare(right.id) : createdAtDiff;
  });
}

export function MessageHistoryScreen({conversationId}: {conversationId: string}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  const [isSendingDraft, setIsSendingDraft] = useState(false);
  const isSendingDraftRef = useRef(false);
  const readAttemptRef = useRef<{
    dataUpdatedAt: number;
    failed: boolean;
    marker: string;
  } | null>(null);
  const profile = useQuery({
    queryKey: ['users', 'me'],
    queryFn: ({signal}) => usersApi.getCurrent(signal),
  });
  const currentUser = profile.data?.user;
  const outbox = useConversationOutbox(conversationId, currentUser?.id);
  const history = useInfiniteQuery<
    MessagesPage,
    Error,
    InfiniteData<MessagesPage>,
    ReturnType<typeof messageHistoryQueryKey>,
    MessageCursor | null
  >({
    initialPageParam: null,
    queryKey: messageHistoryQueryKey(conversationId),
    queryFn: ({pageParam, signal}) =>
      conversationsApi.listMessages(conversationId, pageParam, signal),
    getNextPageParam: lastPage => lastPage.nextCursor,
  });
  const messages = useMemo(
    () =>
      history.data
        ? sortMessagesByHistoryOrder(history.data.pages.flatMap(page => page.messages))
        : [],
    [history.data],
  );
  const confirmedClientMessageIds = useMemo(
    () => new Set(messages.map(message => message.clientMessageId)),
    [messages],
  );
  const visibleMessages = sortVisibleMessages([
    ...messages.map((message): VisibleMessage => ({
      createdAt: message.createdAt,
      id: message.id,
      kind: 'confirmed',
      message,
    })),
    ...(currentUser
      ? outbox.messages
          .filter(message => !confirmedClientMessageIds.has(message.clientMessageId))
          .map((message): VisibleMessage => ({
            createdAt: message.createdAt,
            id: `outbox-${message.clientMessageId}`,
            item: message,
            kind: 'outbox',
            sender: currentUser,
          }))
      : []),
  ]);
  const normalizedDraft = draft.trim();
  const canSend = normalizedDraft.length > 0 && currentUser !== undefined && !isSendingDraft;
  const isFocused = useIsFocused();
  const isAppActive = useSyncExternalStore(
    onChange => {
      const subscription = AppState.addEventListener('change', onChange);
      return () => subscription.remove();
    },
    () => AppState.currentState !== 'background' && AppState.currentState !== 'inactive',
  );
  // Only this conversation's count is touched so concurrent realtime updates to the list survive.
  const setUnreadCount = (unreadCount: number) =>
    queryClient.setQueryData<UnreadCounts>(conversationsQueryKey, current =>
      current
        ? {
            conversations: current.conversations.map(conversation =>
              conversation.id === conversationId ? {...conversation, unreadCount} : conversation,
            ),
          }
        : current,
    );
  const getUnreadCount = () =>
    queryClient
      .getQueryData<UnreadCounts>(conversationsQueryKey)
      ?.conversations.find(conversation => conversation.id === conversationId)?.unreadCount;
  const markRead = useMutation({
    mutationFn: () => conversationsApi.markRead(conversationId),
    onMutate: async () => {
      await queryClient.cancelQueries({exact: true, queryKey: conversationsQueryKey});
      const previousUnreadCount = getUnreadCount();
      setUnreadCount(0);
      return {previousUnreadCount};
    },
    onError: (_error, _variables, context) => {
      // Keep a count refreshed while the request was pending; only undo our optimistic zero.
      if (context?.previousUnreadCount !== undefined && getUnreadCount() === 0) {
        setUnreadCount(context.previousUnreadCount);
      }
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({exact: true, queryKey: conversationsQueryKey});
    },
  });
  const latestMessageId = messages.at(-1)?.id ?? null;
  const historyUpdatedAt = history.dataUpdatedAt;
  // Cached or realtime-patched history may miss messages; wait until a full fetch has landed.
  const hasHistory = history.isSuccess && history.isFetchedAfterMount && !history.isRefetching;

  useEffect(() => {
    const readMarker = latestMessageId ?? 'empty';
    const lastAttempt = readAttemptRef.current;

    if (!isFocused || !isAppActive || !hasHistory || markRead.isPending) {
      return;
    }
    // A failed attempt is retried after the next successful history fetch (reconnect, pull-to-refresh).
    if (
      lastAttempt?.marker === readMarker &&
      (!lastAttempt.failed || lastAttempt.dataUpdatedAt === historyUpdatedAt)
    ) {
      return;
    }

    const attempt = {dataUpdatedAt: historyUpdatedAt, failed: false, marker: readMarker};
    readAttemptRef.current = attempt;
    markRead.mutate(undefined, {
      onError: () => {
        attempt.failed = true;
      },
    });
  }, [hasHistory, historyUpdatedAt, isAppActive, isFocused, latestMessageId, markRead]);

  async function sendDraft() {
    if (!canSend || isSendingDraftRef.current) {
      return;
    }

    const submittedDraft = draft;
    const submittedContent = normalizedDraft;
    isSendingDraftRef.current = true;
    setIsSendingDraft(true);
    try {
      await outbox.sendMessage(submittedContent);
      setDraft(currentDraft => (currentDraft === submittedDraft ? '' : currentDraft));
      setSendError(null);
    } catch {
      setSendError('Could not save the message. Try again.');
    } finally {
      isSendingDraftRef.current = false;
      setIsSendingDraft(false);
    }
  }

  return (
    <FlatList
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.container}
      data={visibleMessages}
      keyExtractor={item => item.id}
      refreshControl={
        <RefreshControl
          refreshing={history.isRefetching && !history.isPending && !history.isFetchingNextPage}
          onRefresh={() => void history.refetch()}
        />
      }
      ListHeaderComponent={
        <View style={styles.header}>
          <Text selectable style={styles.heading}>
            Messages
          </Text>
          {history.isPending ? <ActivityIndicator accessibilityLabel="Loading messages" /> : null}
          {history.isError ? (
            <ErrorState
              message={errorMessage(history.error, 'Could not load messages.')}
              retry={() => void history.refetch()}
            />
          ) : null}
          {history.isSuccess && visibleMessages.length === 0 ? (
            <Text selectable style={styles.empty}>
              No messages yet.
            </Text>
          ) : null}
          {history.hasNextPage ? (
            <LoadOlderMessagesButton
              disabled={history.isFetchingNextPage}
              isLoading={history.isFetchingNextPage}
              onPress={() => void history.fetchNextPage()}
            />
          ) : null}
          <MessageComposer
            disabled={!canSend}
            isBootstrappingUser={profile.isPending}
            onChangeText={value => {
              setDraft(value);
              if (sendError !== null) {
                setSendError(null);
              }
            }}
            error={sendError}
            onSubmit={sendDraft}
            value={draft}
          />
        </View>
      }
      renderItem={({item}) => (
        <MessageRow
          item={item}
          retry={
            item.kind === 'outbox' && item.item.status === 'failed'
              ? () => void outbox.retryMessage(item.item.clientMessageId)
              : undefined
          }
        />
      )}
    />
  );
}

function MessageComposer({
  disabled,
  error,
  isBootstrappingUser,
  onChangeText,
  onSubmit,
  value,
}: {
  disabled: boolean;
  error: string | null;
  isBootstrappingUser: boolean;
  onChangeText(value: string): void;
  onSubmit(): Promise<void> | void;
  value: string;
}) {
  return (
    <View style={styles.composer}>
      <View style={styles.composerControls}>
        <TextInput
          accessibilityLabel="Message"
          editable={!isBootstrappingUser}
          multiline
          onChangeText={onChangeText}
          placeholder="Message"
          style={styles.input}
          value={value}
        />
        <Pressable
          accessibilityRole="button"
          disabled={disabled}
          onPress={onSubmit}
          style={({pressed}) => [
            styles.sendButton,
            disabled && styles.disabledButton,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.sendButtonText}>Send</Text>
        </Pressable>
      </View>
      {error ? (
        <Text selectable accessibilityLiveRegion="polite" style={styles.composerError}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function LoadOlderMessagesButton({
  disabled,
  isLoading,
  onPress,
}: {
  disabled: boolean;
  isLoading: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({pressed}) => [styles.loadMore, pressed && styles.pressed]}
    >
      {isLoading ? (
        <ActivityIndicator accessibilityLabel="Loading older messages" />
      ) : (
        <Text style={styles.loadMoreText}>Load older messages</Text>
      )}
    </Pressable>
  );
}

function MessageRow({item, retry}: {item: VisibleMessage; retry?: () => void}) {
  const message =
    item.kind === 'confirmed'
      ? item.message
      : {
          content: item.item.content,
          deletedAt: null,
          sender: item.sender,
        };
  const isDeleted = message.deletedAt !== null;
  const status = item.kind === 'outbox' ? item.item.status : null;

  return (
    <View
      accessibilityLabel={`${message.sender.username}: ${
        isDeleted ? 'Deleted message' : message.content
      }`}
      style={[
        styles.messageRow,
        isDeleted && styles.deletedMessageRow,
        item.kind === 'outbox' && styles.pendingMessageRow,
      ]}
    >
      <Text selectable numberOfLines={1} style={styles.sender}>
        @{message.sender.username}
      </Text>
      <Text selectable style={[styles.content, isDeleted && styles.deletedContent]}>
        {isDeleted ? 'This message was deleted.' : message.content}
      </Text>
      <Text selectable style={styles.timestamp}>
        {item.createdAt.toLocaleString()}
      </Text>
      {status ? (
        <View style={styles.outboxStatusRow}>
          <Text selectable style={status === 'failed' ? styles.failedStatus : styles.pendingStatus}>
            {status === 'failed' ? 'Not sent' : 'Sending...'}
          </Text>
          {retry ? (
            <Pressable accessibilityRole="button" onPress={retry}>
              <Text style={styles.retry}>Retry</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function ErrorState({message, retry}: {message: string; retry(): void}) {
  return (
    <View style={styles.errorState}>
      <Text selectable accessibilityLiveRegion="polite" style={styles.error}>
        {message}
      </Text>
      <Pressable accessibilityRole="button" onPress={retry}>
        <Text style={styles.retry}>Retry</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {gap: 12, padding: 16, paddingBottom: 32},
  content: {color: '#17212b', fontSize: 16, lineHeight: 22},
  composer: {gap: 8},
  composerControls: {flexDirection: 'row', gap: 8},
  composerError: {color: '#c5221f'},
  deletedContent: {color: '#68727d', fontStyle: 'italic'},
  deletedMessageRow: {backgroundColor: '#f4f6f8', borderStyle: 'dashed'},
  disabledButton: {opacity: 0.45},
  empty: {color: '#68727d', paddingVertical: 24, textAlign: 'center'},
  error: {color: '#c5221f', flex: 1},
  errorState: {alignItems: 'center', flexDirection: 'row', gap: 12},
  failedStatus: {color: '#c5221f', fontSize: 12, fontWeight: '600'},
  header: {gap: 16},
  heading: {color: '#17212b', fontSize: 28, fontWeight: '700'},
  input: {
    backgroundColor: '#ffffff',
    borderColor: '#c9ced6',
    borderCurve: 'continuous',
    borderRadius: 12,
    borderWidth: 1,
    color: '#17212b',
    flex: 1,
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  loadMore: {
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderColor: '#c9ced6',
    borderCurve: 'continuous',
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 48,
  },
  loadMoreText: {color: '#1677ff', fontWeight: '600'},
  messageRow: {
    backgroundColor: '#ffffff',
    borderColor: '#e3e6ea',
    borderCurve: 'continuous',
    borderRadius: 16,
    borderWidth: 1,
    gap: 6,
    padding: 16,
  },
  outboxStatusRow: {alignItems: 'center', flexDirection: 'row', gap: 12},
  pendingMessageRow: {borderColor: '#a8c7fa'},
  pendingStatus: {color: '#68727d', fontSize: 12, fontWeight: '600'},
  pressed: {opacity: 0.7},
  retry: {color: '#1677ff', fontWeight: '600'},
  sendButton: {
    alignItems: 'center',
    alignSelf: 'flex-end',
    backgroundColor: '#1677ff',
    borderCurve: 'continuous',
    borderRadius: 12,
    justifyContent: 'center',
    minHeight: 48,
    paddingHorizontal: 18,
  },
  sendButtonText: {color: '#ffffff', fontWeight: '700'},
  sender: {color: '#17212b', fontSize: 15, fontWeight: '700'},
  timestamp: {color: '#68727d', fontSize: 12},
});
