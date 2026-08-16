import {Link, useLocalSearchParams} from 'expo-router';
import {useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, View} from 'react-native';

import {RestClientError} from '@/api';
import {authApi} from '@/auth';
import {AuthScreen} from '@/auth/components/auth-screen';

export default function VerificationSent() {
  const {email} = useLocalSearchParams<{email?: string}>();
  const normalizedEmail = typeof email === 'string' ? email : '';
  const [isSending, setIsSending] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();

  async function resend() {
    if (!normalizedEmail) {
      setError('Return to registration and enter your email address.');
      return;
    }

    setIsSending(true);
    setError(undefined);
    setMessage(undefined);
    try {
      await authApi.resendVerification(normalizedEmail);
      setMessage('If the address is awaiting verification, a new link has been sent.');
    } catch (requestError) {
      setError(
        requestError instanceof RestClientError
          ? requestError.message
          : 'Could not resend the email. Try again.',
      );
    } finally {
      setIsSending(false);
    }
  }

  return (
    <AuthScreen
      title="Check your email"
      description={
        normalizedEmail
          ? `We sent a verification link to ${normalizedEmail}.`
          : 'Open the verification link sent to your email address.'
      }
    >
      <View style={styles.actions}>
        {message ? (
          <Text selectable style={styles.success}>
            {message}
          </Text>
        ) : null}
        {error ? (
          <Text selectable style={styles.error}>
            {error}
          </Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          disabled={isSending}
          onPress={() => void resend()}
          style={({pressed}) => [styles.button, pressed && styles.buttonPressed]}
        >
          {isSending ? <ActivityIndicator /> : <Text style={styles.buttonText}>Resend email</Text>}
        </Pressable>
        <Link href="./sign-in" style={styles.link}>
          Back to sign in
        </Link>
      </View>
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  actions: {gap: 16},
  button: {
    alignItems: 'center',
    backgroundColor: '#e8f3ff',
    borderCurve: 'continuous',
    borderRadius: 12,
    justifyContent: 'center',
    minHeight: 50,
  },
  buttonPressed: {opacity: 0.75},
  buttonText: {color: '#0969c3', fontSize: 16, fontWeight: '700'},
  error: {color: '#c5221f'},
  link: {color: '#0969c3', textAlign: 'center'},
  success: {color: '#19733b', lineHeight: 21},
});
