import {Link, useFocusEffect} from 'expo-router';
import {useCallback, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, View} from 'react-native';

import {RestClientError} from '@/api';
import {authApi, normalizeEmail, useSession, validateLogin} from '@/auth';
import {AuthScreen} from '@/auth/components/auth-screen';
import {FormField} from '@/auth/components/form-field';

export default function SignIn() {
  const {setSession} = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<ReturnType<typeof validateLogin>>({});
  const [submitError, setSubmitError] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);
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

    const input = {email: normalizeEmail(email), password};
    const nextErrors = validateLogin(input);
    setErrors(nextErrors);
    setSubmitError(undefined);

    if (Object.keys(nextErrors).length > 0) return;

    submitInFlight.current = true;
    setIsSubmitting(true);
    const submissionEpoch = routeEpoch.current;
    try {
      const {accessToken, refreshToken} = await authApi.login(input);
      if (routeEpoch.current !== submissionEpoch) return;
      await setSession({accessToken, refreshToken}, () => routeEpoch.current === submissionEpoch);
    } catch (error) {
      if (isMounted.current) {
        setSubmitError(
          error instanceof RestClientError ? error.message : 'Sign in failed. Try again.',
        );
      }
    } finally {
      submitInFlight.current = false;
      if (isMounted.current) setIsSubmitting(false);
    }
  }

  return (
    <AuthScreen
      title="Sign in"
      description="Sign in with your verified email address."
      footer={
        <Text style={styles.footer}>
          New to Chatski?{' '}
          {isSubmitting ? (
            <Text style={styles.disabledLink}>Create account</Text>
          ) : (
            <Link href="./sign-up">Create account</Link>
          )}
        </Text>
      }
    >
      <View style={styles.form}>
        <FormField
          autoCapitalize="none"
          autoComplete="email"
          editable={!isSubmitting}
          error={errors.email}
          keyboardType="email-address"
          label="Email"
          onChangeText={setEmail}
          returnKeyType="next"
          value={email}
        />
        <FormField
          autoCapitalize="none"
          autoComplete="current-password"
          editable={!isSubmitting}
          error={errors.password}
          label="Password"
          onChangeText={setPassword}
          onSubmitEditing={() => void submit()}
          returnKeyType="done"
          secureTextEntry
          value={password}
        />
        {isSubmitting ? (
          <Text style={[styles.forgotLink, styles.disabledLink]}>Forgot password?</Text>
        ) : (
          <Link href="./forgot-password" style={styles.forgotLink}>
            Forgot password?
          </Link>
        )}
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
            <Text style={styles.buttonText}>Sign in</Text>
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
  disabledLink: {opacity: 0.5},
  error: {color: '#c5221f', fontSize: 14},
  footer: {color: '#59636e', textAlign: 'center'},
  forgotLink: {color: '#0969c3', textAlign: 'right'},
  form: {gap: 16},
});
