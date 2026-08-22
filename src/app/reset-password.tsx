import {Link, useFocusEffect, useLocalSearchParams} from 'expo-router';
import {useCallback, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, View} from 'react-native';

import {RestClientError} from '@/api';
import {authApi, useSession, validatePassword} from '@/auth';
import {AuthScreen} from '@/auth/components/auth-screen';
import {FormField} from '@/auth/components/form-field';

export default function ResetPassword() {
  const {clearSession, session} = useSession();
  const {token} = useLocalSearchParams<{token?: string}>();
  const resetToken = typeof token === 'string' ? token : '';

  if (!resetToken) {
    return (
      <AuthScreen title="Invalid reset link" description="This password reset link is incomplete.">
        <Link href={session ? '/' : './forgot-password'} style={styles.primaryLink}>
          {session ? 'Return to Chatski' : 'Request a new link'}
        </Link>
      </AuthScreen>
    );
  }

  return (
    <ResetPasswordForm
      clearSession={clearSession}
      key={resetToken}
      shouldClearSession={session !== null}
      token={resetToken}
    />
  );
}

function ResetPasswordForm({
  clearSession,
  shouldClearSession,
  token,
}: {
  clearSession(): Promise<void>;
  shouldClearSession: boolean;
  token: string;
}) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [passwordError, setPasswordError] = useState<string>();
  const [confirmationError, setConfirmationError] = useState<string>();
  const [submitError, setSubmitError] = useState<string>();
  const [sessionCleanupError, setSessionCleanupError] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isComplete, setIsComplete] = useState(false);
  const isMounted = useRef(true);
  const routeEpoch = useRef(0);
  const submitInFlight = useRef(false);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      const focusedEpoch = ++routeEpoch.current;
      return () => {
        if (routeEpoch.current === focusedEpoch) routeEpoch.current += 1;
      };
    }, []),
  );

  async function submit() {
    if (submitInFlight.current) return;

    const nextPasswordError = validatePassword(password);
    const nextConfirmationError = password === confirmation ? undefined : 'Passwords do not match.';
    setPasswordError(nextPasswordError);
    setConfirmationError(nextConfirmationError);
    setSubmitError(undefined);
    setSessionCleanupError(undefined);
    if (nextPasswordError || nextConfirmationError) return;

    submitInFlight.current = true;
    setIsSubmitting(true);
    const submissionEpoch = routeEpoch.current;
    try {
      await authApi.resetPassword(token, password);
      if (routeEpoch.current !== submissionEpoch) return;
      if (isMounted.current) setIsComplete(true);
      if (shouldClearSession) {
        void clearSession().catch(() => {
          if (isMounted.current) {
            setSessionCleanupError(
              'Password updated, but the local session could not be cleared. Log out before continuing.',
            );
          }
        });
      }
    } catch (error) {
      if (isMounted.current) {
        setSubmitError(
          error instanceof RestClientError ? error.message : 'Could not reset password. Try again.',
        );
      }
    } finally {
      submitInFlight.current = false;
      if (isMounted.current) setIsSubmitting(false);
    }
  }

  if (isComplete) {
    return (
      <AuthScreen
        title="Password updated"
        description="You can now sign in with your new password."
      >
        <View style={styles.actions}>
          {sessionCleanupError ? (
            <Text selectable accessibilityLiveRegion="polite" style={styles.error}>
              {sessionCleanupError}
            </Text>
          ) : null}
          <Link href="/" style={styles.primaryLink}>
            Continue
          </Link>
        </View>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen title="Reset password" description="Choose a new password for your account.">
      <View style={styles.form}>
        <FormField
          autoCapitalize="none"
          autoComplete="new-password"
          editable={!isSubmitting}
          error={passwordError}
          label="New password"
          onChangeText={setPassword}
          returnKeyType="next"
          secureTextEntry
          value={password}
        />
        <FormField
          autoCapitalize="none"
          autoComplete="new-password"
          editable={!isSubmitting}
          error={confirmationError}
          label="Confirm new password"
          onChangeText={setConfirmation}
          onSubmitEditing={() => void submit()}
          returnKeyType="done"
          secureTextEntry
          value={confirmation}
        />
        {submitError ? (
          <Text selectable accessibilityLiveRegion="polite" style={styles.error}>
            {submitError}
          </Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          disabled={isSubmitting}
          onPress={() => void submit()}
          style={({pressed}) => [styles.button, pressed && styles.buttonPressed]}
        >
          {isSubmitting ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Text style={styles.buttonText}>Reset password</Text>
          )}
        </Pressable>
      </View>
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  actions: {gap: 16},
  button: {
    alignItems: 'center',
    backgroundColor: '#208aef',
    borderCurve: 'continuous',
    borderRadius: 12,
    justifyContent: 'center',
    minHeight: 50,
  },
  buttonPressed: {opacity: 0.8},
  buttonText: {color: '#ffffff', fontSize: 16, fontWeight: '700'},
  error: {color: '#c5221f', fontSize: 14},
  form: {gap: 16},
  primaryLink: {
    backgroundColor: '#208aef',
    borderCurve: 'continuous',
    borderRadius: 12,
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
    overflow: 'hidden',
    padding: 15,
    textAlign: 'center',
  },
});
