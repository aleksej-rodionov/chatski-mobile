import {Link, useLocalSearchParams} from 'expo-router';
import {useRef, useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, View} from 'react-native';

import {RestClientError} from '@/api';
import {authApi, validateEmail} from '@/auth';
import {AuthScreen} from '@/auth/components/auth-screen';
import {FormField} from '@/auth/components/form-field';

export default function VerificationSent() {
  const {email} = useLocalSearchParams<{email?: string}>();
  const initialEmail = typeof email === 'string' ? email : '';
  const [emailAddress, setEmailAddress] = useState(initialEmail);
  const [emailError, setEmailError] = useState<string>();
  const [isSending, setIsSending] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const resendInFlight = useRef(false);

  function changeEmail(value: string) {
    setEmailAddress(value);
    setEmailError(undefined);
    setError(undefined);
    setMessage(undefined);
  }

  async function resend() {
    if (resendInFlight.current) {
      return;
    }

    const normalizedEmail = emailAddress.trim().toLowerCase();
    const validationError = validateEmail(normalizedEmail);
    if (validationError) {
      setEmailError(validationError);
      return;
    }

    resendInFlight.current = true;
    setIsSending(true);
    setEmailAddress(normalizedEmail);
    setEmailError(undefined);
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
      resendInFlight.current = false;
      setIsSending(false);
    }
  }

  return (
    <AuthScreen
      title="Check your email"
      description={
        initialEmail
          ? `We sent a verification link to ${initialEmail}.`
          : 'Enter your email address to request a new verification link.'
      }
    >
      <View style={styles.actions}>
        {!initialEmail ? (
          <FormField
            autoCapitalize="none"
            autoComplete="email"
            editable={!isSending}
            error={emailError}
            keyboardType="email-address"
            label="Email"
            onChangeText={changeEmail}
            onSubmitEditing={() => void resend()}
            returnKeyType="send"
            value={emailAddress}
          />
        ) : null}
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
