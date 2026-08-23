import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {useEffect, useState} from 'react';
import {Stack} from 'expo-router/stack';

import {realtimeConnection} from '@/realtime';

export default function AppLayout() {
  const [queryClient] = useState(() => new QueryClient());

  useEffect(() => {
    realtimeConnection.start();

    return () => {
      realtimeConnection.stop();
    };
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <Stack>
        <Stack.Screen name="index" options={{title: 'Chatski'}} />
        <Stack.Screen name="conversations/[conversationId]" options={{title: 'Messages'}} />
        <Stack.Screen name="profile" options={{title: 'Profile'}} />
      </Stack>
    </QueryClientProvider>
  );
}
