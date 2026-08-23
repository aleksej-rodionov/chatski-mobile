import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {Link} from 'expo-router';
import {useState} from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import {RestClientError} from '@/api';
import type {Conversation, UserSummary} from '@/domain';
import {userSearchSchema, usersApi} from '@/users';

import {conversationsApi} from '../conversations-api';

export const conversationsQueryKey = ['conversations'] as const;

function errorMessage(error: unknown, fallback: string) {
  return error instanceof RestClientError ? error.message : fallback;
}

export function ConversationsScreen() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const normalizedSearch = search.trim().toLowerCase();
  const validSearch = userSearchSchema.safeParse(normalizedSearch);
  const profile = useQuery({
    queryKey: ['users', 'me'],
    queryFn: ({signal}) => usersApi.getCurrent(signal),
  });
  const conversations = useQuery({
    queryKey: conversationsQueryKey,
    queryFn: ({signal}) => conversationsApi.list(signal),
  });
  const searchResults = useQuery({
    enabled: validSearch.success,
    queryKey: ['users', 'search', normalizedSearch],
    queryFn: ({signal}) => usersApi.search(normalizedSearch, signal),
  });
  const createDirect = useMutation({
    mutationFn: ({participantId}: {participantId: string; search: string}) =>
      conversationsApi.createDirect(participantId),
    onSuccess: async ({conversation}, {search: submittedSearch}) => {
      await queryClient.cancelQueries({queryKey: conversationsQueryKey});
      queryClient.setQueryData<{conversations: Conversation[]}>(conversationsQueryKey, current => ({
        conversations: [
          conversation,
          ...(current?.conversations.filter(item => item.id !== conversation.id) ?? []),
        ],
      }));
      await queryClient.invalidateQueries({queryKey: conversationsQueryKey});
      setSearch(currentSearch =>
        currentSearch.trim().toLowerCase() === submittedSearch ? '' : currentSearch,
      );
    },
  });
  const currentUserId = profile.data?.user.id;
  const users = currentUserId
    ? (searchResults.data?.users ?? []).filter(user => user.id !== currentUserId)
    : [];
  const conversationRows = currentUserId ? (conversations.data?.conversations ?? []) : [];

  return (
    <FlatList
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.container}
      data={conversationRows}
      keyboardShouldPersistTaps="handled"
      keyExtractor={item => item.id}
      testID="conversations-list"
      refreshControl={
        <RefreshControl
          refreshing={conversations.isRefetching && !conversations.isPending}
          onRefresh={() => void conversations.refetch()}
        />
      }
      ListHeaderComponent={
        <View style={styles.header}>
          <View style={styles.headerActions}>
            <Text selectable style={styles.heading}>
              Conversations
            </Text>
            <Link href="./profile" asChild>
              <Pressable accessibilityRole="button" style={styles.profileButton}>
                <Text style={styles.profileButtonText}>Profile</Text>
              </Pressable>
            </Link>
          </View>

          <View style={styles.section}>
            <Text selectable style={styles.sectionTitle}>
              Start a direct conversation
            </Text>
            <TextInput
              accessibilityLabel="Find a person"
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={value => {
                setSearch(value);
                if (createDirect.isError) createDirect.reset();
              }}
              placeholder="Username or exact email"
              style={styles.input}
              value={search}
            />
            {normalizedSearch && !validSearch.success ? (
              <Text selectable style={styles.hint}>
                Enter at least 2 username characters or a complete email.
              </Text>
            ) : null}
            {searchResults.isFetching ? (
              <ActivityIndicator accessibilityLabel="Searching users" />
            ) : null}
            {searchResults.isError ? (
              <ErrorState
                message={errorMessage(searchResults.error, 'Could not search for users.')}
                retry={() => void searchResults.refetch()}
              />
            ) : null}
            {createDirect.isError ? (
              <Text selectable accessibilityLiveRegion="polite" style={styles.error}>
                {errorMessage(createDirect.error, 'Could not create the conversation.')}
              </Text>
            ) : null}
            {currentUserId
              ? users.map(user => (
                  <UserResult
                    disabled={createDirect.isPending}
                    key={user.id}
                    onPress={() =>
                      createDirect.mutate({participantId: user.id, search: normalizedSearch})
                    }
                    user={user}
                  />
                ))
              : null}
            {currentUserId &&
            validSearch.success &&
            searchResults.isSuccess &&
            users.length === 0 ? (
              <Text selectable style={styles.hint}>
                No users found.
              </Text>
            ) : null}
          </View>

          {profile.isPending || conversations.isPending ? (
            <ActivityIndicator accessibilityLabel="Loading conversations" />
          ) : null}
          {profile.isError && !profile.data ? (
            <ErrorState
              message={errorMessage(profile.error, 'Could not identify the current user.')}
              retry={() => void profile.refetch()}
            />
          ) : null}
          {conversations.isError ? (
            <ErrorState
              message={errorMessage(conversations.error, 'Could not load conversations.')}
              retry={() => void conversations.refetch()}
            />
          ) : null}
          {currentUserId &&
          conversations.isSuccess &&
          conversations.data.conversations.length === 0 ? (
            <Text selectable style={styles.empty}>
              No conversations yet. Find someone above to start one.
            </Text>
          ) : null}
        </View>
      }
      renderItem={({item}) => <ConversationRow conversation={item} currentUserId={currentUserId} />}
    />
  );
}

function UserResult({
  disabled,
  onPress,
  user,
}: {
  disabled: boolean;
  onPress(): void;
  user: UserSummary;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({pressed}) => [styles.userResult, pressed && styles.pressed]}
    >
      <Text selectable style={styles.username}>
        @{user.username}
      </Text>
      {disabled ? <ActivityIndicator /> : <Text style={styles.startText}>Start</Text>}
    </Pressable>
  );
}

function ConversationRow({
  conversation,
  currentUserId,
}: {
  conversation: Conversation;
  currentUserId: string | undefined;
}) {
  const otherParticipants = conversation.participants.filter(user => user.id !== currentUserId);
  const title =
    conversation.type === 'DIRECT'
      ? `@${otherParticipants[0]?.username ?? conversation.creator.username}`
      : otherParticipants.map(user => `@${user.username}`).join(', ') || 'Group conversation';

  return (
    <Link
      href={{
        pathname: '/conversations/[conversationId]',
        params: {conversationId: conversation.id},
      }}
      asChild
    >
      <Pressable
        accessibilityLabel={title}
        accessibilityRole="button"
        style={({pressed}) => [styles.conversationRow, pressed && styles.pressed]}
      >
        <View style={styles.conversationText}>
          <Text selectable numberOfLines={1} style={styles.conversationTitle}>
            {title}
          </Text>
          <Text selectable style={styles.conversationType}>
            {conversation.type === 'DIRECT' ? 'Direct conversation' : 'Group conversation'}
          </Text>
        </View>
        {conversation.unreadCount > 0 ? (
          <View accessibilityLabel={`${conversation.unreadCount} unread`} style={styles.badge}>
            <Text style={styles.badgeText}>{conversation.unreadCount}</Text>
          </View>
        ) : null}
      </Pressable>
    </Link>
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
  badge: {
    alignItems: 'center',
    backgroundColor: '#1677ff',
    borderRadius: 14,
    justifyContent: 'center',
    minHeight: 28,
    minWidth: 28,
    paddingHorizontal: 8,
  },
  badgeText: {color: '#ffffff', fontSize: 13, fontVariant: ['tabular-nums'], fontWeight: '700'},
  container: {gap: 12, padding: 16, paddingBottom: 32},
  conversationRow: {
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderColor: '#e3e6ea',
    borderCurve: 'continuous',
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    padding: 16,
  },
  conversationText: {flex: 1, gap: 4},
  conversationTitle: {color: '#17212b', fontSize: 17, fontWeight: '600'},
  conversationType: {color: '#68727d', fontSize: 14},
  empty: {color: '#68727d', paddingVertical: 24, textAlign: 'center'},
  error: {color: '#c5221f', flex: 1},
  errorState: {alignItems: 'center', flexDirection: 'row', gap: 12},
  header: {gap: 20},
  headerActions: {alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between'},
  heading: {color: '#17212b', fontSize: 28, fontWeight: '700'},
  hint: {color: '#68727d', fontSize: 14},
  input: {
    backgroundColor: '#ffffff',
    borderColor: '#c9ced6',
    borderCurve: 'continuous',
    borderRadius: 12,
    borderWidth: 1,
    color: '#17212b',
    fontSize: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  pressed: {opacity: 0.7},
  profileButton: {padding: 8},
  profileButtonText: {color: '#1677ff', fontSize: 16, fontWeight: '600'},
  retry: {color: '#1677ff', fontWeight: '600'},
  section: {
    backgroundColor: '#f4f6f8',
    borderCurve: 'continuous',
    borderRadius: 16,
    gap: 12,
    padding: 16,
  },
  sectionTitle: {color: '#17212b', fontSize: 18, fontWeight: '600'},
  startText: {color: '#1677ff', fontWeight: '600'},
  userResult: {
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderCurve: 'continuous',
    borderRadius: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingHorizontal: 14,
  },
  username: {color: '#17212b', fontSize: 16, fontWeight: '500'},
});
