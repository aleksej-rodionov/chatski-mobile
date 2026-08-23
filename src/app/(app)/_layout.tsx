import {QueryClient, QueryClientProvider, useQuery} from '@tanstack/react-query';
import {useEffect, useState} from 'react';
import {Stack} from 'expo-router/stack';

import {messageOutbox} from '@/conversations';
import {realtimeConnection} from '@/realtime';
import {usersApi} from '@/users';

export default function AppLayout() {
  const [queryClient] = useState(() => new QueryClient());

  useEffect(() => {
    realtimeConnection.start();
    void messageOutbox.start({queryClient});

    return () => {
      messageOutbox.stop();
      realtimeConnection.stop();
    };
  }, [queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      <MessageOutboxOwnerController />
      <Stack>
        <Stack.Screen name="index" options={{title: 'Chatski'}} />
        <Stack.Screen name="conversations/[conversationId]" options={{title: 'Messages'}} />
        <Stack.Screen name="profile" options={{title: 'Profile'}} />
      </Stack>
    </QueryClientProvider>
  );
}

export function MessageOutboxOwnerController() {
  const profile = useQuery({
    queryKey: ['users', 'me'],
    queryFn: ({signal}) => usersApi.getCurrent(signal),
  });
  const ownerId = profile.data?.user.id;

  useEffect(() => {
    if (ownerId !== undefined) {
      void messageOutbox.setOwner(ownerId);
    }
  }, [ownerId]);

  return null;
}
