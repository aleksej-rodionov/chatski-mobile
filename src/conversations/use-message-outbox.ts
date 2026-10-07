import {useCallback, useEffect, useMemo, useState} from 'react';

import {messageOutbox} from './message-outbox';
import type {OutgoingMessage} from './message-outbox-storage';

export function useConversationOutbox(conversationId: string, ownerId: string | undefined) {
  const [messages, setMessages] = useState<OutgoingMessage[]>(() => messageOutbox.snapshot());

  useEffect(
    () =>
      messageOutbox.subscribe(snapshot => {
        setMessages(snapshot);
      }),
    [],
  );
  useEffect(() => {
    if (ownerId !== undefined) {
      void messageOutbox.setOwner(ownerId).catch(() => undefined);
    }
  }, [ownerId]);

  const conversationMessages = useMemo(
    () => messages.filter(message => message.conversationId === conversationId),
    [conversationId, messages],
  );
  const sendMessage = useCallback(
    (content: string) => {
      if (ownerId === undefined) {
        return Promise.reject(new Error('Cannot enqueue a message before the user is loaded'));
      }

      return messageOutbox.enqueue({content, conversationId, ownerId});
    },
    [conversationId, ownerId],
  );
  const retryMessage = useCallback(
    (clientMessageId: string) => messageOutbox.retry(clientMessageId),
    [],
  );

  const removeConversationMessages = useCallback(
    (removalOwnerId: string) => messageOutbox.removeConversation(conversationId, removalOwnerId),
    [conversationId],
  );
  const suspendConversationMessages = useCallback(
    () => messageOutbox.suspendConversation(conversationId),
    [conversationId],
  );

  return {
    messages: conversationMessages,
    removeConversationMessages,
    retryMessage,
    sendMessage,
    suspendConversationMessages,
  };
}
