import {useInfiniteQuery, type InfiniteData} from '@tanstack/react-query';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {RestClientError} from '@/api';
import type {Message, MessageCursor, MessagesPage} from '@/domain';

import {conversationsApi} from '../conversations-api';

export const messageHistoryQueryKey = (conversationId: string) =>
  ['conversations', conversationId, 'messages'] as const;

function errorMessage(error: unknown, fallback: string) {
  return error instanceof RestClientError ? error.message : fallback;
}

function sortMessagesByHistoryOrder(messages: Message[]) {
  return [...messages].sort((left, right) => {
    const createdAtDiff = left.createdAt.getTime() - right.createdAt.getTime();

    return createdAtDiff === 0 ? left.id.localeCompare(right.id) : createdAtDiff;
  });
}

export function MessageHistoryScreen({conversationId}: {conversationId: string}) {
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
  const messages = history.data
    ? sortMessagesByHistoryOrder(history.data.pages.flatMap(page => page.messages))
    : [];

  return (
    <FlatList
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.container}
      data={messages}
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
          {history.isSuccess && messages.length === 0 ? (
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
        </View>
      }
      renderItem={({item}) => <MessageRow message={item} />}
    />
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

function MessageRow({message}: {message: Message}) {
  const isDeleted = message.deletedAt !== null;

  return (
    <View
      accessibilityLabel={`${message.sender.username}: ${
        isDeleted ? 'Deleted message' : message.content
      }`}
      style={[styles.messageRow, isDeleted && styles.deletedMessageRow]}
    >
      <Text selectable numberOfLines={1} style={styles.sender}>
        @{message.sender.username}
      </Text>
      <Text selectable style={[styles.content, isDeleted && styles.deletedContent]}>
        {isDeleted ? 'This message was deleted.' : message.content}
      </Text>
      <Text selectable style={styles.timestamp}>
        {message.createdAt.toLocaleString()}
      </Text>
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
  deletedContent: {color: '#68727d', fontStyle: 'italic'},
  deletedMessageRow: {backgroundColor: '#f4f6f8', borderStyle: 'dashed'},
  empty: {color: '#68727d', paddingVertical: 24, textAlign: 'center'},
  error: {color: '#c5221f', flex: 1},
  errorState: {alignItems: 'center', flexDirection: 'row', gap: 12},
  header: {gap: 16},
  heading: {color: '#17212b', fontSize: 28, fontWeight: '700'},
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
  pressed: {opacity: 0.7},
  retry: {color: '#1677ff', fontWeight: '600'},
  sender: {color: '#17212b', fontSize: 15, fontWeight: '700'},
  timestamp: {color: '#68727d', fontSize: 12},
});
