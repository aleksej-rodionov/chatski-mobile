import {useRef, useState} from 'react';
import {ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';

import {authApi, useSession} from '@/auth';

export default function Index() {
  const {clearSession, session} = useSession();
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string>();
  const logoutInFlight = useRef(false);

  async function logout() {
    if (logoutInFlight.current || !session) return;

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

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.container}>
      <View style={styles.content}>
        <Text selectable style={styles.title}>
          Chatski
        </Text>
        {logoutError ? (
          <Text selectable accessibilityLiveRegion="polite" style={styles.error}>
            {logoutError}
          </Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          disabled={isLoggingOut}
          onPress={() => void logout()}
          style={({pressed}) => [styles.button, pressed && styles.buttonPressed]}
        >
          {isLoggingOut ? (
            <ActivityIndicator color="#c5221f" />
          ) : (
            <Text style={styles.buttonText}>Log out</Text>
          )}
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  button: {padding: 14},
  buttonPressed: {opacity: 0.6},
  buttonText: {color: '#c5221f', fontSize: 16, fontWeight: '600'},
  content: {alignItems: 'center', gap: 24},
  error: {color: '#c5221f', fontSize: 14},
  title: {
    fontSize: 32,
    fontWeight: '600',
  },
});
