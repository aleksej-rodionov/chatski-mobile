import {QueryClient, type InfiniteData} from '@tanstack/react-query';

import {RestClientError} from '@/api';
import type {Message, MessagesPage} from '@/domain';
import {realtimeConnection, type RealtimeConnectionStatus, type RealtimeEvent} from '@/realtime';

import {conversationsApi} from './conversations-api';
import {messageHistoryQueryKey} from './message-history-query';
import {MessageOutboxStorage, type OutgoingMessage} from './message-outbox-storage';

type Listener = (messages: OutgoingMessage[]) => void;
type Unsubscribe = () => void;

type Realtime = {
  sendJson(payload: unknown): boolean;
  subscribe(listener: (event: RealtimeEvent) => void): Unsubscribe;
  subscribeStatus(listener: (status: RealtimeConnectionStatus) => void): Unsubscribe;
};

type ConversationsApi = {
  sendMessage(message: {
    clientMessageId: string;
    content: string;
    conversationId: string;
  }): Promise<{message: Message}>;
};

type OutboxStorage = {
  load(ownerId: string): Promise<OutgoingMessage[]>;
  save(ownerId: string, messages: OutgoingMessage[]): Promise<void>;
};

type MessageOutboxOptions = {
  api?: ConversationsApi;
  createClientMessageId?: () => string;
  now?: () => Date;
  realtime?: Realtime;
  storage?: OutboxStorage;
};

type StartOptions = {
  queryClient?: QueryClient;
};

function defaultClientMessageId() {
  const randomUUID = globalThis.crypto?.randomUUID;

  if (randomUUID) {
    return randomUUID.call(globalThis.crypto);
  }

  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, character => {
    const random = Math.floor(Math.random() * 16);
    const value = character === 'x' ? random : (random & 0x3) | 0x8;

    return value.toString(16);
  });
}

function retryableRestError(error: unknown) {
  return error instanceof RestClientError && (error.status === null || error.status >= 500);
}

export class MessageOutbox {
  private readonly listeners = new Set<Listener>();
  private readonly unsubscribeCallbacks: Unsubscribe[] = [];
  private drainRequested = false;
  private drainPromise: Promise<void> | null = null;
  private messages: OutgoingMessage[] = [];
  private mutationPromise: Promise<void> = Promise.resolve();
  private ownerId: string | null = null;
  private queryClient: QueryClient | null = null;
  private realtimeStatus: RealtimeConnectionStatus = 'closed';
  private started = false;

  constructor({
    api = conversationsApi,
    createClientMessageId = defaultClientMessageId,
    now = () => new Date(),
    realtime = realtimeConnection,
    storage = new MessageOutboxStorage(),
  }: MessageOutboxOptions = {}) {
    this.api = api;
    this.createClientMessageId = createClientMessageId;
    this.now = now;
    this.realtime = realtime;
    this.storage = storage;
  }

  private readonly api: ConversationsApi;
  private readonly createClientMessageId: () => string;
  private readonly now: () => Date;
  private readonly realtime: Realtime;
  private readonly storage: OutboxStorage;

  async start({queryClient}: StartOptions = {}): Promise<void> {
    if (this.started) {
      this.queryClient = queryClient ?? this.queryClient;
      return;
    }

    this.started = true;
    this.queryClient = queryClient ?? null;
    this.unsubscribeCallbacks.push(
      this.realtime.subscribe(event => void this.handleRealtimeEvent(event)),
      this.realtime.subscribeStatus(status => {
        this.realtimeStatus = status;
        if (status === 'open') {
          void this.drain();
        } else {
          void this.requeueSendingMessages();
        }
      }),
    );
    void this.drain();
  }

  stop(): void {
    if (!this.started) {
      return;
    }

    this.started = false;
    this.ownerId = null;
    this.messages = [];
    this.queryClient = null;
    this.unsubscribeCallbacks.splice(0).forEach(unsubscribe => unsubscribe());
    this.emit();
  }

  subscribe(listener: Listener): Unsubscribe {
    this.listeners.add(listener);
    listener(this.messages);

    return () => this.listeners.delete(listener);
  }

  snapshot(): OutgoingMessage[] {
    return this.messages;
  }

  async setOwner(ownerId: string | null): Promise<void> {
    await this.runMutation(async () => {
      if (this.ownerId === ownerId) {
        return;
      }

      if (ownerId === null) {
        this.ownerId = null;
        this.messages = [];
        this.emit();
        return;
      }

      await this.hydrateOwner(ownerId);
    });

    void this.drain();
  }

  async enqueue({
    content,
    conversationId,
    ownerId,
  }: {
    content: string;
    conversationId: string;
    ownerId: string;
  }): Promise<OutgoingMessage> {
    const message = await this.runMutation(async () => {
      if (this.ownerId !== ownerId) {
        await this.hydrateOwner(ownerId);
      }

      const now = this.now();
      const outgoingMessage: OutgoingMessage = {
        attemptCount: 0,
        clientMessageId: this.createClientMessageId(),
        content,
        conversationId,
        createdAt: now,
        ownerId,
        status: 'queued',
        updatedAt: now,
      };

      this.messages = [...this.messages, outgoingMessage];
      await this.persist();
      this.emit();

      return outgoingMessage;
    });
    void this.drain();

    return message;
  }

  async retry(clientMessageId: string): Promise<void> {
    await this.updateMessage(clientMessageId, {lastError: undefined, status: 'queued'});
    await this.drain();
  }

  private async drain(): Promise<void> {
    if (this.drainPromise !== null) {
      this.drainRequested = true;
      return this.drainPromise;
    }

    this.drainPromise = (async () => {
      do {
        this.drainRequested = false;
        await this.drainOnce();
      } while (this.started && this.drainRequested);
    })().finally(() => {
      this.drainPromise = null;

      if (this.started && this.drainRequested) {
        void this.drain();
      }
    });

    return this.drainPromise;
  }

  private async drainOnce(): Promise<void> {
    for (const message of this.messages) {
      if (message.status !== 'queued') {
        continue;
      }

      await this.send(message);
    }
  }

  private async send(message: OutgoingMessage): Promise<void> {
    await this.updateMessage(message.clientMessageId, {
      attemptCount: message.attemptCount + 1,
      lastError: undefined,
      status: 'sending',
    });

    if (this.realtimeStatus === 'open' && this.sendRealtime(message)) {
      return;
    }

    await this.sendRest(message);
  }

  private sendRealtime(message: OutgoingMessage): boolean {
    return this.realtime.sendJson({
      clientMessageId: message.clientMessageId,
      content: message.content,
      conversationId: message.conversationId,
      type: 'message.create',
    });
  }

  private async sendRest(message: OutgoingMessage): Promise<void> {
    try {
      const {message: confirmedMessage} = await this.api.sendMessage({
        clientMessageId: message.clientMessageId,
        content: message.content,
        conversationId: message.conversationId,
      });

      await this.confirmMessage(confirmedMessage);
    } catch (error) {
      await this.updateMessage(message.clientMessageId, {
        lastError: error instanceof Error ? error.message : 'Could not send the message',
        status: retryableRestError(error) ? 'queued' : 'failed',
      });
    }
  }

  private async handleRealtimeEvent(event: RealtimeEvent): Promise<void> {
    if (event.type === 'message.created') {
      await this.confirmMessage(event.message);
      return;
    }

    if (event.type === 'message.ack') {
      await this.removeMessage(event.clientMessageId);
      await this.queryClient?.invalidateQueries({
        queryKey: messageHistoryQueryKey(event.conversationId),
      });
    }
  }

  private async confirmMessage(message: Message): Promise<void> {
    await this.removeMessage(message.clientMessageId);
    this.appendConfirmedMessage(message);
  }

  private appendConfirmedMessage(message: Message): void {
    this.queryClient?.setQueryData<InfiniteData<MessagesPage>>(
      messageHistoryQueryKey(message.conversationId),
      current => {
        if (
          !current ||
          current.pages.some(page => page.messages.some(item => item.id === message.id))
        ) {
          return current;
        }

        const [firstPage, ...restPages] = current.pages;

        if (!firstPage) {
          return current;
        }

        return {
          ...current,
          pages: [{...firstPage, messages: [message, ...firstPage.messages]}, ...restPages],
        };
      },
    );
  }

  private async updateMessage(
    clientMessageId: string,
    patch: Partial<Pick<OutgoingMessage, 'attemptCount' | 'lastError' | 'status'>>,
  ): Promise<void> {
    await this.runMutation(async () => {
      const updatedAt = this.now();

      this.messages = this.messages.map(message =>
        message.clientMessageId === clientMessageId
          ? {
              ...message,
              ...patch,
              updatedAt,
            }
          : message,
      );
      await this.persist();
      this.emit();
    });
  }

  private async removeMessage(clientMessageId: string): Promise<void> {
    await this.runMutation(async () => {
      const nextMessages = this.messages.filter(
        message => message.clientMessageId !== clientMessageId,
      );

      if (nextMessages.length === this.messages.length) {
        return;
      }

      this.messages = nextMessages;
      await this.persist();
      this.emit();
    });
  }

  private async requeueSendingMessages(): Promise<void> {
    await this.runMutation(async () => {
      if (!this.messages.some(message => message.status === 'sending')) {
        return;
      }

      this.messages = this.messages.map(message =>
        message.status === 'sending'
          ? {...message, status: 'queued', updatedAt: this.now()}
          : message,
      );
      await this.persist();
      this.emit();
    });
  }

  private async persist(): Promise<void> {
    if (this.ownerId === null) {
      return;
    }

    await this.storage.save(this.ownerId, this.messages);
  }

  private async hydrateOwner(ownerId: string): Promise<void> {
    this.ownerId = ownerId;
    this.messages = (await this.storage.load(ownerId)).map(message =>
      message.status === 'sending' ? {...message, status: 'queued'} : message,
    );
    await this.persist();
    this.emit();
  }

  private async runMutation<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.mutationPromise.then(operation, operation);
    this.mutationPromise = result.then(
      () => undefined,
      () => undefined,
    );

    return result;
  }

  private emit(): void {
    const snapshot = this.snapshot();
    this.listeners.forEach(listener => listener(snapshot));
  }
}

export const messageOutbox = new MessageOutbox();
