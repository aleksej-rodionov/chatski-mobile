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
  const [state, setState] = useState<VerificationState>(verificationToken ? 'loading' : 'error');
  const [error, setError] = useState<string | undefined>(
    verificationToken ? undefined : 'This verification link is incomplete.',
  );

  useEffect(() => {
    if (!verificationToken) {
      return;
    }

    let isActive = true;
    void authApi
      .verifyEmail(verificationToken)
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
  }, [verificationToken]);

  if (state === 'loading') {
    return (
      <AuthScreen title="Verifying email" description="This should only take a moment.">
        <ActivityIndicator size="large" />
      </AuthScreen>
    );
  }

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
          <Link href="./sign-up" style={styles.secondaryLink}>
            Register again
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
