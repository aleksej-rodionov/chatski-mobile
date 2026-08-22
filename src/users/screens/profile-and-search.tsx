import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {useRef, useState} from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import {RestClientError} from '@/api';
import {authApi, useSession} from '@/auth';
import type {UserSummary} from '@/domain';

import {usernameSchema, userSearchSchema, usersApi} from '../users-api';

const currentUserQueryKey = ['users', 'me'] as const;

function errorMessage(error: unknown, fallback: string) {
  return error instanceof RestClientError ? error.message : fallback;
}

export function ProfileAndSearchScreen() {
  const {clearSession, session} = useSession();
  const queryClient = useQueryClient();
  const [usernameDraft, setUsernameDraft] = useState<string>();
  const [usernameError, setUsernameError] = useState<string>();
  const [search, setSearch] = useState('');
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string>();
  const logoutInFlight = useRef(false);
  const usernameUpdateInFlight = useRef(false);
  const normalizedSearch = search.trim().toLowerCase();
  const validSearch = userSearchSchema.safeParse(normalizedSearch);

  const profile = useQuery({
    queryKey: currentUserQueryKey,
    queryFn: ({signal}) => usersApi.getCurrent(signal),
  });
  const searchResults = useQuery({
    enabled: validSearch.success,
    queryKey: ['users', 'search', normalizedSearch],
    queryFn: ({signal}) => usersApi.search(normalizedSearch, signal),
  });
  const updateUsername = useMutation({
    mutationFn: usersApi.updateUsername,
    onSuccess: response => {
      queryClient.setQueryData(currentUserQueryKey, response);
      setUsernameDraft(undefined);
    },
  });
  const username = usernameDraft ?? profile.data?.user.username ?? '';

  function submitUsername() {
    if (usernameUpdateInFlight.current) return;

    const parsed = usernameSchema.safeParse(username);

    if (!parsed.success) {
      setUsernameError(parsed.error.issues[0]?.message);
      return;
    }

    setUsernameError(undefined);
    usernameUpdateInFlight.current = true;
    updateUsername.mutate(parsed.data, {
      onSettled: () => {
        usernameUpdateInFlight.current = false;
      },
    });
  }

  async function logout() {
    if (!session || logoutInFlight.current) return;

    logoutInFlight.current = true;
    setIsLoggingOut(true);
    setLogoutError(undefined);
    try {
      const refreshToken = session.refreshToken;
      await clearSession();
      void authApi.logout(refreshToken).catch(() => undefined);
    } catch {
      logoutInFlight.current = false;
      setIsLoggingOut(false);
      setLogoutError('Could not clear the local session. Try again.');
    }
  }

  const rows = validSearch.success ? (searchResults.data?.users ?? []) : [];

  return (
    <FlatList
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.container}
      data={rows}
      keyboardShouldPersistTaps="handled"
      keyExtractor={item => item.id}
      ListHeaderComponent={
        <View style={styles.header}>
          <View style={styles.section}>
            <Text selectable style={styles.sectionTitle}>
              Profile
            </Text>
            {profile.isPending ? <ActivityIndicator accessibilityLabel="Loading profile" /> : null}
            {profile.isError ? (
              <ErrorText
                message={errorMessage(profile.error, 'Could not load your profile.')}
                retry={() => void profile.refetch()}
              />
            ) : null}
            {profile.data ? (
              <>
                <Text selectable style={styles.email}>
                  {profile.data.user.email}
                </Text>
                <TextInput
                  accessibilityLabel="Username"
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!updateUsername.isPending}
                  onChangeText={value => {
                    setUsernameDraft(value);
                    setUsernameError(undefined);
                    updateUsername.reset();
                  }}
                  style={[styles.input, usernameError ? styles.inputError : null]}
                  value={username}
                />
                {usernameError ? <Text style={styles.error}>{usernameError}</Text> : null}
                {updateUsername.isError ? (
                  <Text selectable accessibilityLiveRegion="polite" style={styles.error}>
                    {errorMessage(updateUsername.error, 'Could not update your username.')}
                  </Text>
                ) : null}
                <ActionButton
                  disabled={updateUsername.isPending || username === profile.data.user.username}
                  label={updateUsername.isPending ? 'Saving…' : 'Save username'}
                  onPress={submitUsername}
                />
              </>
            ) : null}
          </View>

          <View style={styles.section}>
            <Text selectable style={styles.sectionTitle}>
              Find people
            </Text>
            <TextInput
              accessibilityLabel="Search users"
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={setSearch}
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
              <ErrorText
                message={errorMessage(searchResults.error, 'Could not search for users.')}
                retry={() => void searchResults.refetch()}
              />
            ) : null}
            {validSearch.success && searchResults.isSuccess && rows.length === 0 ? (
              <Text selectable style={styles.hint}>
                No users found.
              </Text>
            ) : null}
          </View>
        </View>
      }
      ListFooterComponent={
        <View>
          {logoutError ? (
            <Text selectable accessibilityLiveRegion="polite" style={styles.error}>
              {logoutError}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            disabled={isLoggingOut}
            onPress={() => void logout()}
            style={styles.logout}
          >
            {isLoggingOut ? (
              <ActivityIndicator color="#c5221f" />
            ) : (
              <Text style={styles.logoutText}>Log out</Text>
            )}
          </Pressable>
        </View>
      }
      renderItem={({item}) => <UserRow user={item} />}
    />
  );
}

function UserRow({user}: {user: UserSummary}) {
  return (
    <View style={styles.result}>
      <Text selectable style={styles.resultText}>
        @{user.username}
      </Text>
    </View>
  );
}

function ErrorText({message, retry}: {message: string; retry(): void}) {
  return (
    <View style={styles.inlineError}>
      <Text selectable accessibilityLiveRegion="polite" style={styles.error}>
        {message}
      </Text>
      <Pressable accessibilityRole="button" onPress={retry}>
        <Text style={styles.retry}>Retry</Text>
      </Pressable>
    </View>
  );
}

function ActionButton({
  disabled,
  label,
  onPress,
}: {
  disabled: boolean;
  label: string;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({pressed}) => [
        styles.button,
        disabled && styles.buttonDisabled,
        pressed && styles.pressed,
      ]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    alignItems: 'center',
    backgroundColor: '#1677ff',
    borderCurve: 'continuous',
    borderRadius: 12,
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  buttonDisabled: {opacity: 0.45},
  buttonText: {color: '#ffffff', fontSize: 16, fontWeight: '700'},
  container: {gap: 12, padding: 20, paddingBottom: 40},
  email: {color: '#59636e', fontSize: 15},
  error: {color: '#c5221f', fontSize: 14},
  header: {gap: 28},
  hint: {color: '#59636e', fontSize: 14, lineHeight: 20},
  inlineError: {alignItems: 'flex-start', gap: 8},
  input: {
    backgroundColor: '#f3f5f7',
    borderColor: '#d7dde2',
    borderCurve: 'continuous',
    borderRadius: 12,
    borderWidth: 1,
    color: '#11181c',
    fontSize: 16,
    minHeight: 50,
    paddingHorizontal: 14,
  },
  inputError: {borderColor: '#c5221f'},
  logout: {alignItems: 'center', padding: 18},
  logoutText: {color: '#c5221f', fontSize: 16, fontWeight: '600'},
  pressed: {opacity: 0.7},
  result: {
    borderBottomColor: '#e1e5e9',
    borderBottomWidth: StyleSheet.hairlineWidth,
    minHeight: 52,
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  resultText: {color: '#11181c', fontSize: 17, fontWeight: '500'},
  retry: {color: '#1677ff', fontSize: 14, fontWeight: '600'},
  section: {gap: 12},
  sectionTitle: {color: '#11181c', fontSize: 24, fontWeight: '700'},
});
