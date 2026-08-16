import {Link, router} from 'expo-router';
import {useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, View} from 'react-native';

import {RestClientError} from '@/api';
import {authApi, normalizeRegistrationInput, validateRegistration} from '@/auth';
import {AuthScreen} from '@/auth/components/auth-screen';
import {FormField} from '@/auth/components/form-field';

export default function SignUp() {
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<ReturnType<typeof validateRegistration>>({});
  const [submitError, setSubmitError] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isMounted = useRef(true);
  const submitInFlight = useRef(false);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  async function submit() {
    if (submitInFlight.current) {
      return;
    }

    const input = normalizeRegistrationInput({email, password, username});
    const nextErrors = validateRegistration(input);
    setErrors(nextErrors);
    setSubmitError(undefined);

    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    submitInFlight.current = true;
    setIsSubmitting(true);
    try {
      await authApi.register(input);
      if (isMounted.current) {
        router.replace({pathname: './verification-sent', params: {email: input.email}});
      }
    } catch (error) {
      if (isMounted.current) {
        setSubmitError(
          error instanceof RestClientError ? error.message : 'Registration failed. Try again.',
        );
      }
    } finally {
      submitInFlight.current = false;
      if (isMounted.current) {
        setIsSubmitting(false);
      }
    }
  }

  return (
    <AuthScreen
      title="Create account"
      description="Register with an email address, then verify it before signing in."
      footer={
        <Text style={styles.footer}>
          Already registered? <Link href="./sign-in">Sign in</Link>
        </Text>
      }
    >
      <View style={styles.form}>
        <FormField
          autoCapitalize="none"
          autoComplete="email"
          error={errors.email}
          keyboardType="email-address"
          label="Email"
          onChangeText={setEmail}
          returnKeyType="next"
          value={email}
        />
        <FormField
          autoCapitalize="none"
          autoComplete="username-new"
          error={errors.username}
          label="Username"
          onChangeText={setUsername}
          returnKeyType="next"
          value={username}
        />
        <FormField
          autoCapitalize="none"
          autoComplete="new-password"
          error={errors.password}
          label="Password"
          onChangeText={setPassword}
          onSubmitEditing={() => void submit()}
          returnKeyType="done"
          secureTextEntry
          value={password}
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
            <Text style={styles.buttonText}>Create account</Text>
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
  footer: {color: '#59636e', textAlign: 'center'},
  form: {gap: 16},
});
