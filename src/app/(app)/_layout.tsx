import {QueryClient, QueryClientProvider, useQuery} from '@tanstack/react-query';
import {useEffect, useRef, useState} from 'react';
import {Stack} from 'expo-router/stack';

import {messageOutbox} from '@/conversations';
import {realtimeConnection} from '@/realtime';
import {usersApi} from '@/users';

const OWNER_HYDRATION_RETRY_DELAY_MS = 1000;
const OWNER_HYDRATION_RETRY_MAX_DELAY_MS = 30000;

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
  const refetchedProfileForOpenStatusRef = useRef(false);
  const {data, isFetching, refetch} = useQuery({
    queryKey: ['users', 'me'],
    queryFn: ({signal}) => usersApi.getCurrent(signal),
  });
  const ownerId = data?.user.id;

  useEffect(() => {
    if (ownerId === undefined) {
      return;
    }

    const hydratedOwnerId = ownerId;
    let isCurrentOwner = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attemptCount = 0;

    function clearRetryTimer() {
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    }

    function hydrateOwner() {
      void messageOutbox.setOwner(hydratedOwnerId).then(
        () => {
          attemptCount = 0;
        },
        () => {
          if (!isCurrentOwner) {
            return;
          }

          attemptCount += 1;
          const delayMs = Math.min(
            OWNER_HYDRATION_RETRY_DELAY_MS * 2 ** Math.min(attemptCount - 1, 10),
            OWNER_HYDRATION_RETRY_MAX_DELAY_MS,
          );
          clearRetryTimer();
          retryTimer = setTimeout(hydrateOwner, delayMs);
        },
      );
    }

    hydrateOwner();

    return () => {
      isCurrentOwner = false;
      clearRetryTimer();
    };
  }, [ownerId]);

  useEffect(
    () =>
      realtimeConnection.subscribeStatus(status => {
        if (status !== 'open') {
          refetchedProfileForOpenStatusRef.current = false;
          return;
        }

        if (ownerId === undefined && !isFetching && !refetchedProfileForOpenStatusRef.current) {
          refetchedProfileForOpenStatusRef.current = true;
          void refetch();
        }
      }),
    [isFetching, ownerId, refetch],
  );

  return null;
}
