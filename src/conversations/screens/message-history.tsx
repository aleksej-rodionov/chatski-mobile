import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import {useIsFocused, useRouter} from 'expo-router';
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
import type {Conversation, ConversationUser, Message, MessageCursor, MessagesPage} from '@/domain';
import {userSearchSchema, usersApi} from '@/users';

import {
  conversationQueryKey,
  conversationsQueryKey,
  messageHistoryQueryKey,
} from '../conversation-queries';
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
  const router = useRouter();
  const [draft, setDraft] = useState('');
  const [participantSearch, setParticipantSearch] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  const [hasLeftConversation, setHasLeftConversation] = useState(false);
  const [isSendingDraft, setIsSendingDraft] = useState(false);
  const isSendingDraftRef = useRef(false);
  const leaveCleanupStartedRef = useRef(false);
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
  const conversation = useQuery({
    enabled: !hasLeftConversation,
    queryKey: conversationQueryKey(conversationId),
    queryFn: ({signal}) => conversationsApi.get(conversationId, signal),
    initialData: () => {
      const cached = queryClient
        .getQueryData<{conversations: Conversation[]}>(conversationsQueryKey)
        ?.conversations.find(item => item.id === conversationId);
      return cached ? {conversation: cached} : undefined;
    },
  });
  const normalizedParticipantSearch = participantSearch.trim().toLowerCase();
  const validParticipantSearch = userSearchSchema.safeParse(normalizedParticipantSearch);
  const participantResults = useQuery({
    enabled:
      !hasLeftConversation &&
      conversation.data?.conversation.type === 'GROUP' &&
      validParticipantSearch.success,
    queryKey: ['users', 'search', normalizedParticipantSearch],
    queryFn: ({signal}) => usersApi.search(normalizedParticipantSearch, signal),
  });
  const participantIds = new Set(
    conversation.data?.conversation.participants.map(participant => participant.id) ?? [],
  );
  const availableParticipants = (participantResults.data?.users ?? []).filter(
    user => !participantIds.has(user.id),
  );
  const updateConversationCaches = (updated: Conversation) => {
    queryClient.setQueryData(conversationQueryKey(conversationId), {conversation: updated});
    queryClient.setQueryData<{conversations: Conversation[]}>(conversationsQueryKey, current =>
      current
        ? {
            conversations: current.conversations.map(item =>
              item.id === conversationId ? updated : item,
            ),
          }
        : current,
    );
  };
  const addParticipant = useMutation({
    mutationFn: ({participantId}: {participantId: string; search: string}) =>
      conversationsApi.addParticipants(conversationId, [participantId]),
    onSuccess: ({conversation: updated}, {search: submittedSearch}) => {
      updateConversationCaches(updated);
      setParticipantSearch(currentSearch =>
        currentSearch.trim().toLowerCase() === submittedSearch ? '' : currentSearch,
      );
      void queryClient.invalidateQueries({
        exact: true,
        queryKey: conversationQueryKey(conversationId),
      });
      void queryClient.invalidateQueries({exact: true, queryKey: conversationsQueryKey});
    },
  });
  const outbox = useConversationOutbox(conversationId, currentUser?.id);
  const leaveConversation = useMutation({
    mutationFn: async () => {
      const resume = outbox.suspendConversationMessages();
      try {
        const {user} = await queryClient.ensureQueryData({
          queryKey: ['users', 'me'],
          queryFn: ({signal}) => usersApi.getCurrent(signal),
        });
        await conversationsApi.leave(conversationId);

        return {ownerId: user.id, resume};
      } catch (error) {
        resume();
        throw error;
      }
    },
    onSuccess: async ({ownerId, resume}) => {
      await queryClient.cancelQueries({exact: true, queryKey: conversationsQueryKey});
      queryClient.setQueryData<{conversations: Conversation[]}>(conversationsQueryKey, current =>
        current
          ? {
              conversations: current.conversations.filter(item => item.id !== conversationId),
            }
          : current,
      );
      void outbox.removeConversationMessages(ownerId).finally(resume);
      setHasLeftConversation(true);
    },
  });
  useEffect(() => {
    if (!hasLeftConversation || leaveCleanupStartedRef.current) {
      return;
    }

    leaveCleanupStartedRef.current = true;
    void (async () => {
      await queryClient.cancelQueries({queryKey: conversationQueryKey(conversationId)});
      queryClient.removeQueries({queryKey: conversationQueryKey(conversationId)});
      router.replace('/');
      void queryClient.invalidateQueries({exact: true, queryKey: conversationsQueryKey});
    })();
  }, [conversationId, hasLeftConversation, queryClient, router]);
  const history = useInfiniteQuery<
    MessagesPage,
    Error,
    InfiniteData<MessagesPage>,
    ReturnType<typeof messageHistoryQueryKey>,
    MessageCursor | null
  >({
    enabled: !hasLeftConversation,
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
  const isLeavingConversation = leaveConversation.isPending || hasLeftConversation;
  const canSend =
    normalizedDraft.length > 0 &&
    currentUser !== undefined &&
    !isSendingDraft &&
    !isLeavingConversation;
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
            conversations: current.conversations.map(item =>
              item.id === conversationId ? {...item, unreadCount} : item,
            ),
          }
        : current,
    );
  const getUnreadCount = () =>
    queryClient
      .getQueryData<UnreadCounts>(conversationsQueryKey)
      ?.conversations.find(item => item.id === conversationId)?.unreadCount;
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
          {conversation.isPending ? (
            <ActivityIndicator accessibilityLabel="Loading conversation details" />
          ) : null}
          {conversation.isError && !conversation.data ? (
            <ErrorState
              message={errorMessage(conversation.error, 'Could not load conversation details.')}
              retry={() => void conversation.refetch()}
            />
          ) : null}
          {conversation.data ? (
            <View style={styles.participantsSection}>
              <Text selectable style={styles.sectionTitle}>
                Participants
              </Text>
              <Text selectable style={styles.participantNames}>
                {conversation.data.conversation.participants
                  .map(participant => `@${participant.username}`)
                  .join(', ')}
              </Text>
              {conversation.data.conversation.type === 'GROUP' ? (
                <>
                  <TextInput
                    accessibilityLabel="Find people to add"
                    autoCapitalize="none"
                    autoCorrect={false}
                    onChangeText={value => {
                      setParticipantSearch(value);
                      if (addParticipant.isError) addParticipant.reset();
                    }}
                    placeholder="Username or exact email"
                    style={styles.participantInput}
                    value={participantSearch}
                  />
                  {normalizedParticipantSearch && !validParticipantSearch.success ? (
                    <Text selectable style={styles.hint}>
                      Enter at least 2 username characters or a complete email.
                    </Text>
                  ) : null}
                  {participantResults.isFetching ? (
                    <ActivityIndicator accessibilityLabel="Searching users" />
                  ) : null}
                  {participantResults.isError ? (
                    <ErrorState
                      message={errorMessage(
                        participantResults.error,
                        'Could not search for users.',
                      )}
                      retry={() => void participantResults.refetch()}
                    />
                  ) : null}
                  {addParticipant.isError ? (
                    <Text selectable accessibilityLiveRegion="polite" style={styles.error}>
                      {errorMessage(addParticipant.error, 'Could not add the participant.')}
                    </Text>
                  ) : null}
                  {availableParticipants.map(user => (
                    <View key={user.id} style={styles.participantResult}>
                      <Text selectable style={styles.participantName}>
                        @{user.username}
                      </Text>
                      <Pressable
                        accessibilityLabel={`Add @${user.username}`}
                        accessibilityRole="button"
                        accessibilityState={{
                          busy: addParticipant.isPending,
                          disabled: addParticipant.isPending || leaveConversation.isPending,
                        }}
                        disabled={addParticipant.isPending || leaveConversation.isPending}
                        onPress={() =>
                          addParticipant.mutate({
                            participantId: user.id,
                            search: normalizedParticipantSearch,
                          })
                        }
                      >
                        {addParticipant.isPending ? (
                          <ActivityIndicator />
                        ) : (
                          <Text style={styles.retry}>Add</Text>
                        )}
                      </Pressable>
                    </View>
                  ))}
                  {validParticipantSearch.success &&
                  participantResults.isSuccess &&
                  availableParticipants.length === 0 ? (
                    <Text selectable style={styles.hint}>
                      No users available to add.
                    </Text>
                  ) : null}
                  {leaveConversation.isError ? (
                    <Text selectable accessibilityLiveRegion="polite" style={styles.error}>
                      {errorMessage(leaveConversation.error, 'Could not leave the conversation.')}
                    </Text>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{
                      busy: leaveConversation.isPending,
                      disabled: leaveConversation.isPending || addParticipant.isPending,
                    }}
                    disabled={leaveConversation.isPending || addParticipant.isPending}
                    onPress={() => leaveConversation.mutate()}
                    style={({pressed}) => [
                      styles.leaveButton,
                      (leaveConversation.isPending || addParticipant.isPending) &&
                        styles.disabledButton,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.leaveButtonText}>Leave group</Text>
                  </Pressable>
                </>
              ) : null}
            </View>
          ) : null}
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
            isInputDisabled={profile.isPending || isLeavingConversation}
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
            item.kind === 'outbox' && item.item.status === 'failed' && !isLeavingConversation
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
  isInputDisabled,
  onChangeText,
  onSubmit,
  value,
}: {
  disabled: boolean;
  error: string | null;
  isInputDisabled: boolean;
  onChangeText(value: string): void;
  onSubmit(): Promise<void> | void;
  value: string;
}) {
  return (
    <View style={styles.composer}>
      <View style={styles.composerControls}>
        <TextInput
          accessibilityLabel="Message"
          editable={!isInputDisabled}
          multiline
          onChangeText={onChangeText}
          placeholder="Message"
          style={styles.input}
          value={value}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityState={{disabled}}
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
      accessibilityState={{busy: isLoading, disabled}}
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
  hint: {color: '#68727d', fontSize: 14},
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
  leaveButton: {alignSelf: 'flex-start', paddingVertical: 8},
  leaveButtonText: {color: '#c5221f', fontSize: 16, fontWeight: '600'},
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
  participantInput: {
    backgroundColor: '#ffffff',
    borderColor: '#c9ced6',
    borderCurve: 'continuous',
    borderRadius: 12,
    borderWidth: 1,
    color: '#17212b',
    fontSize: 16,
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  participantName: {color: '#17212b', fontSize: 16, fontWeight: '500'},
  participantNames: {color: '#68727d', fontSize: 15, lineHeight: 21},
  participantResult: {
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderCurve: 'continuous',
    borderRadius: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingHorizontal: 14,
  },
  participantsSection: {
    backgroundColor: '#f4f6f8',
    borderCurve: 'continuous',
    borderRadius: 16,
    gap: 10,
    padding: 16,
  },
  pressed: {opacity: 0.7},
  retry: {color: '#1677ff', fontWeight: '600'},
  sectionTitle: {color: '#17212b', fontSize: 18, fontWeight: '600'},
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
