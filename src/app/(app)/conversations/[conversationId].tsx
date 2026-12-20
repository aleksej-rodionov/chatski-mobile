import {MessageHistoryScreen} from '@/conversations';
import {useLocalSearchParams} from 'expo-router';

export default function ConversationMessagesRoute() {
  const {conversationId} = useLocalSearchParams<{conversationId: string}>();

  return <MessageHistoryScreen conversationId={conversationId} />;
}
