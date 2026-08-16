import {Link, useLocalSearchParams} from 'expo-router';
import {useEffect, useState} from 'react';
import {ActivityIndicator, StyleSheet, View} from 'react-native';

import {RestClientError} from '@/api';
import {authApi} from '@/auth';
import {AuthScreen} from '@/auth/components/auth-screen';

type VerificationState = 'error' | 'loading' | 'success';

export default function VerifyEmail() {
  const {token} = useLocalSearchParams<{token?: string}>();
  const verificationToken = typeof token === 'string' ? token : '';

  if (!verificationToken) {
    return <VerificationResult state="error" error="This verification link is incomplete." />;
  }

  return <VerificationAttempt key={verificationToken} token={verificationToken} />;
}

function VerificationAttempt({token}: {token: string}) {
  const [state, setState] = useState<VerificationState>('loading');
  const [error, setError] = useState<string>();

  useEffect(() => {
    let isActive = true;
    void authApi
      .verifyEmail(token)
      .then(() => {
        if (isActive) setState('success');
      })
      .catch(requestError => {
        if (!isActive) return;
        setError(
          requestError instanceof RestClientError
            ? requestError.message
            : 'Could not verify your email. Request a new link.',
        );
        setState('error');
      });

    return () => {
      isActive = false;
    };
  }, [token]);

  if (state === 'loading') {
    return (
      <AuthScreen title="Verifying email" description="This should only take a moment.">
        <ActivityIndicator size="large" />
      </AuthScreen>
    );
  }

  return <VerificationResult state={state} error={error} />;
}

function VerificationResult({
  error,
  state,
}: {
  error?: string;
  state: Exclude<VerificationState, 'loading'>;
}) {
  return (
    <AuthScreen
      title={state === 'success' ? 'Email verified' : 'Verification failed'}
      description={state === 'success' ? 'Your account is ready. You can now sign in.' : error}
    >
      <View style={styles.actions}>
        <Link href="./sign-in" style={styles.link}>
          Go to sign in
        </Link>
        {state === 'error' ? (
          <Link href="./verification-sent" style={styles.secondaryLink}>
            Request a new verification link
          </Link>
        ) : null}
      </View>
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  actions: {gap: 16},
  link: {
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
  secondaryLink: {color: '#0969c3', textAlign: 'center'},
});
