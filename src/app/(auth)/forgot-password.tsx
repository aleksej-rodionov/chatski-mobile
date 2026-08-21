import {Link} from 'expo-router';
import {useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, View} from 'react-native';

import {RestClientError} from '@/api';
import {authApi, normalizeEmail, validateEmail} from '@/auth';
import {AuthScreen} from '@/auth/components/auth-screen';
import {FormField} from '@/auth/components/form-field';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string>();
  const [submitError, setSubmitError] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSent, setIsSent] = useState(false);
  const isMounted = useRef(true);
  const submitInFlight = useRef(false);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  async function submit() {
    if (submitInFlight.current) return;

    const normalizedEmail = normalizeEmail(email);
    const nextError = validateEmail(normalizedEmail);
    setEmailError(nextError);
    setSubmitError(undefined);
    if (nextError) return;

    submitInFlight.current = true;
    setIsSubmitting(true);
    try {
      await authApi.forgotPassword(normalizedEmail);
      if (isMounted.current) setIsSent(true);
    } catch (error) {
      if (isMounted.current) {
        setSubmitError(
          error instanceof RestClientError
            ? error.message
            : 'Could not request a reset link. Try again.',
        );
      }
    } finally {
      submitInFlight.current = false;
      if (isMounted.current) setIsSubmitting(false);
    }
  }

  if (isSent) {
    return (
      <AuthScreen
        title="Check your email"
        description="If an account exists for that address, a password reset link is on its way."
      >
        <Link href="./sign-in" style={styles.primaryLink}>
          Back to sign in
        </Link>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen
      title="Forgot password"
      description="Enter your email address and we’ll send you a reset link."
    >
      <View style={styles.form}>
        <FormField
          autoCapitalize="none"
          autoComplete="email"
          error={emailError}
          keyboardType="email-address"
          label="Email"
          editable={!isSubmitting}
          onChangeText={setEmail}
          onSubmitEditing={() => void submit()}
          returnKeyType="done"
          value={email}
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
            <Text style={styles.buttonText}>Send reset link</Text>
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
