import {Link, useLocalSearchParams} from 'expo-router';
import {useRef, useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, View} from 'react-native';

import {RestClientError} from '@/api';
import {authApi, useSession, validatePassword} from '@/auth';
import {AuthScreen} from '@/auth/components/auth-screen';
import {FormField} from '@/auth/components/form-field';

export default function ResetPassword() {
  const {token} = useLocalSearchParams<{token?: string}>();
  const resetToken = typeof token === 'string' ? token : '';

  if (!resetToken) {
    return (
      <AuthScreen title="Invalid reset link" description="This password reset link is incomplete.">
        <Link href="./forgot-password" style={styles.primaryLink}>
          Request a new link
        </Link>
      </AuthScreen>
    );
  }

  return <ResetPasswordForm key={resetToken} token={resetToken} />;
}

function ResetPasswordForm({token}: {token: string}) {
  const {clearSession} = useSession();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [passwordError, setPasswordError] = useState<string>();
  const [confirmationError, setConfirmationError] = useState<string>();
  const [submitError, setSubmitError] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isComplete, setIsComplete] = useState(false);
  const submitInFlight = useRef(false);

  async function submit() {
    if (submitInFlight.current) return;

    const nextPasswordError = validatePassword(password);
    const nextConfirmationError = password === confirmation ? undefined : 'Passwords do not match.';
    setPasswordError(nextPasswordError);
    setConfirmationError(nextConfirmationError);
    setSubmitError(undefined);
    if (nextPasswordError || nextConfirmationError) return;

    submitInFlight.current = true;
    setIsSubmitting(true);
    try {
      await authApi.resetPassword(token, password);
      await clearSession();
      setIsComplete(true);
    } catch (error) {
      setSubmitError(
        error instanceof RestClientError ? error.message : 'Could not reset password. Try again.',
      );
    } finally {
      submitInFlight.current = false;
      setIsSubmitting(false);
    }
  }

  if (isComplete) {
    return (
      <AuthScreen
        title="Password updated"
        description="You can now sign in with your new password."
      >
        <Link href="./sign-in" style={styles.primaryLink}>
          Go to sign in
        </Link>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen title="Reset password" description="Choose a new password for your account.">
      <View style={styles.form}>
        <FormField
          autoCapitalize="none"
          autoComplete="new-password"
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
