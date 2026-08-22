import * as SplashScreen from 'expo-splash-screen';
import {StatusBar} from 'expo-status-bar';
import {useEffect} from 'react';
import {Stack} from 'expo-router/stack';

import {getSessionRouteGuards, SessionProvider, useSession} from '@/auth';
import '@/config/environment';

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  return (
    <SessionProvider>
      <SplashScreenController />
      <RootNavigator />
      <StatusBar style="auto" />
    </SessionProvider>
  );
}

export function RootNavigator() {
  const {isBootstrapping, session} = useSession();

  if (isBootstrapping) {
    return null;
  }

  const {canAccessApp, canAccessAuth} = getSessionRouteGuards(session);

  return (
    <Stack screenOptions={{headerShown: false}}>
      <Stack.Protected guard={canAccessApp}>
        <Stack.Screen name="(app)" />
      </Stack.Protected>
      <Stack.Protected guard={canAccessAuth}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
      <Stack.Screen name="reset-password" />
    </Stack>
  );
}

function SplashScreenController() {
  const {isBootstrapping} = useSession();

  useEffect(() => {
    if (!isBootstrapping) {
      void SplashScreen.hideAsync();
    }
  }, [isBootstrapping]);

  return null;
}
