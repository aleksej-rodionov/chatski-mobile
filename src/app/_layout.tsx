import {Stack} from 'expo-router';
import {StatusBar} from 'expo-status-bar';

import '@/config/environment';

export default function RootLayout() {
  return (
    <>
      <Stack />
      <StatusBar style="auto" />
    </>
  );
}
