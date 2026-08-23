import {useCallback, useEffect, useMemo, useState} from 'react';

import {messageOutbox} from './message-outbox';
import type {OutgoingMessage} from './message-outbox-storage';

export function useConversationOutbox(conversationId: string) {
  const [messages, setMessages] = useState<OutgoingMessage[]>(() => messageOutbox.snapshot());

  useEffect(
    () =>
      messageOutbox.subscribe(snapshot => {
        setMessages(snapshot);
      }),
    [],
  );

  const conversationMessages = useMemo(
    () => messages.filter(message => message.conversationId === conversationId),
    [conversationId, messages],
  );
  const sendMessage = useCallback(
    (content: string) => messageOutbox.enqueue({content, conversationId}),
    [conversationId],
  );
  const retryMessage = useCallback(
    (clientMessageId: string) => messageOutbox.retry(clientMessageId),
    [],
  );

  return {messages: conversationMessages, retryMessage, sendMessage};
}
