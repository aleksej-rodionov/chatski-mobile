import {QueryClient, QueryClientProvider, useQuery} from '@tanstack/react-query';
import {useEffect, useRef, useState} from 'react';
import {Stack} from 'expo-router/stack';

import {messageOutbox, realtimeQueryReconciler} from '@/conversations';
import {realtimeConnection, type RealtimeConnectionStatus} from '@/realtime';
import {usersApi} from '@/users';

const OWNER_HYDRATION_RETRY_DELAY_MS = 1000;
const OWNER_HYDRATION_RETRY_MAX_DELAY_MS = 30000;
const PROFILE_REFETCH_RETRY_DELAY_MS = 1000;
const PROFILE_REFETCH_RETRY_MAX_DELAY_MS = 30000;

export default function AppLayout() {
  const [queryClient] = useState(() => new QueryClient());

  useEffect(() => {
    realtimeConnection.start();
    realtimeQueryReconciler.start({queryClient});
    void messageOutbox.start({queryClient});

    return () => {
      messageOutbox.stop();
      realtimeQueryReconciler.stop();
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

export function MessageOutboxOwnerController({
  profileRefetchRetryDelayMs = PROFILE_REFETCH_RETRY_DELAY_MS,
}: {profileRefetchRetryDelayMs?: number} = {}) {
  const profileRefetchAttemptRef = useRef(0);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeConnectionStatus>('paused');
  const {data, isError, isFetching, refetch} = useQuery({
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

  useEffect(() => realtimeConnection.subscribeStatus(setRealtimeStatus), []);

  useEffect(() => {
    if (ownerId !== undefined) {
      profileRefetchAttemptRef.current = 0;
      return;
    }

    if (isFetching || !isError || realtimeStatus === 'offline' || realtimeStatus === 'paused') {
      return;
    }

    const attemptCount = profileRefetchAttemptRef.current;
    const delayMs =
      attemptCount === 0
        ? 0
        : Math.min(
            profileRefetchRetryDelayMs * 2 ** Math.min(attemptCount - 1, 10),
            PROFILE_REFETCH_RETRY_MAX_DELAY_MS,
          );
    const retryTimer = setTimeout(() => {
      profileRefetchAttemptRef.current += 1;
      void refetch();
    }, delayMs);

    return () => clearTimeout(retryTimer);
  }, [isError, isFetching, ownerId, profileRefetchRetryDelayMs, realtimeStatus, refetch]);

  return null;
}
