import {QueryClient, type InfiniteData} from '@tanstack/react-query';

import {RestClientError} from '@/api';
import type {Message, MessagesPage} from '@/domain';
import {realtimeConnection, type RealtimeConnectionStatus, type RealtimeEvent} from '@/realtime';

import {messageHistoryQueryKey} from './conversation-queries';
import {conversationsApi} from './conversations-api';
import {MessageOutboxStorage, type OutgoingMessage} from './message-outbox-storage';

type Listener = (messages: OutgoingMessage[]) => void;
type Unsubscribe = () => void;

type Realtime = {
  sendJson(payload: unknown): boolean;
  subscribe(listener: (event: RealtimeEvent) => void): Unsubscribe;
  subscribeStatus(listener: (status: RealtimeConnectionStatus) => void): Unsubscribe;
};

type ConversationsApi = {
  sendMessage(
    message: {
      clientMessageId: string;
      content: string;
      conversationId: string;
    },
    signal?: AbortSignal,
  ): Promise<{message: Message}>;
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
  restRequestTimeoutMs?: number;
  retryDelayMs?: number;
  retryMaxDelayMs?: number;
  storage?: OutboxStorage;
  websocketConfirmationTimeoutMs?: number;
};

type StartOptions = {
  queryClient?: QueryClient;
};

type TimerHandle = ReturnType<typeof setTimeout>;
type LifecycleGuard = {lifecycleGeneration: number; ownerId: string};
type PendingRestRequest = {controller: AbortController; timer: TimerHandle};
type PendingConfirmationCleanup = {
  attemptCount: number;
  lifecycleGeneration: number;
  message: Message;
  ownerId: string;
};
type ConversationSuspension = {ownerId: string | null; token: symbol};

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

function isAbortError(error: unknown) {
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
  );
}

export class MessageOutbox {
  private readonly listeners = new Set<Listener>();
  private readonly unsubscribeCallbacks: Unsubscribe[] = [];
  private drainRequested = false;
  private drainPromise: Promise<void> | null = null;
  private readonly confirmationCleanups = new Map<string, PendingConfirmationCleanup>();
  private readonly confirmationCleanupTimers = new Map<string, TimerHandle>();
  private conversationRemovalAttemptCount = 0;
  private conversationRemovalTimer: TimerHandle | null = null;
  private lifecycleGeneration = 0;
  private messages: OutgoingMessage[] = [];
  private mutationPromise: Promise<void> = Promise.resolve();
  private ownerId: string | null = null;
  private readonly pendingConversationRemovals = new Map<string, Set<string>>();
  private readonly inFlightStorageWrites = new Map<string, number>();
  private queryClient: QueryClient | null = null;
  private realtimeStatus: RealtimeConnectionStatus = 'closed';
  private readonly restRequests = new Map<string, PendingRestRequest>();
  private retryTimer: TimerHandle | null = null;
  private started = false;
  private readonly conversationSuspensions = new Map<string, Set<ConversationSuspension>>();
  private readonly websocketConfirmationTimers = new Map<string, TimerHandle>();
  private readonly websocketTimedOutMessageIds = new Set<string>();

  constructor({
    api = conversationsApi,
    createClientMessageId = defaultClientMessageId,
    now = () => new Date(),
    realtime = realtimeConnection,
    restRequestTimeoutMs = 15000,
    retryDelayMs = 1000,
    retryMaxDelayMs = 30000,
    storage = new MessageOutboxStorage(),
    websocketConfirmationTimeoutMs = 10000,
  }: MessageOutboxOptions = {}) {
    this.api = api;
    this.createClientMessageId = createClientMessageId;
    this.now = now;
    this.realtime = realtime;
    this.restRequestTimeoutMs = restRequestTimeoutMs;
    this.retryDelayMs = retryDelayMs;
    this.retryMaxDelayMs = retryMaxDelayMs;
    this.storage = storage;
    this.websocketConfirmationTimeoutMs = websocketConfirmationTimeoutMs;
  }

  private readonly api: ConversationsApi;
  private readonly createClientMessageId: () => string;
  private readonly now: () => Date;
  private readonly realtime: Realtime;
  private readonly restRequestTimeoutMs: number;
  private readonly retryDelayMs: number;
  private readonly retryMaxDelayMs: number;
  private readonly storage: OutboxStorage;
  private readonly websocketConfirmationTimeoutMs: number;

  async start({queryClient}: StartOptions = {}): Promise<void> {
    if (this.started) {
      this.queryClient = queryClient ?? this.queryClient;
      return;
    }

    this.started = true;
    this.lifecycleGeneration += 1;
    const lifecycleGeneration = this.lifecycleGeneration;
    this.queryClient = queryClient ?? null;
    this.unsubscribeCallbacks.push(
      this.realtime.subscribe(event => void this.handleRealtimeEvent(event).catch(() => undefined)),
      this.realtime.subscribeStatus(status => {
        this.realtimeStatus = status;
        if (status === 'offline' || status === 'paused') {
          this.abortRestRequests();
        }
        if (status === 'open') {
          this.clearRetryTimer();
        } else {
          void this.requeueSendingMessages(lifecycleGeneration).catch(() => undefined);
        }
        if (this.canDrainWithCurrentRealtimeStatus()) {
          this.requestDrain();
        }
      }),
    );
    this.requestDrain();
    if (this.pendingConversationRemovals.size > 0) {
      void this.persistConversationRemovals().catch(() => undefined);
    }
  }

  stop(): void {
    if (!this.started) {
      return;
    }

    this.started = false;
    this.lifecycleGeneration += 1;
    this.drainPromise = null;
    this.drainRequested = false;
    this.clearOwnerScopedEphemeralState();
    this.clearConversationRemovalTimer();
    this.mutationPromise = Promise.resolve();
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
    const lifecycleGeneration = this.lifecycleGeneration;

    await this.runMutation(async () => {
      if (!this.isCurrentLifecycle(lifecycleGeneration)) {
        return;
      }

      if (this.ownerId === ownerId) {
        return;
      }

      if (ownerId === null) {
        this.clearOwnerScopedEphemeralState();
        this.ownerId = null;
        this.messages = [];
        this.emit();
        return;
      }

      const previousOwnerId = this.ownerId;
      await this.hydrateOwner(ownerId, lifecycleGeneration);
      if (previousOwnerId !== ownerId) {
        this.clearOwnerScopedEphemeralState(previousOwnerId);
        this.bindOwnerlessConversationSuspensions(ownerId);
      }
    });

    if (this.isCurrentLifecycle(lifecycleGeneration) && this.ownerId === ownerId) {
      this.requestDrain();
    }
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
    const lifecycleGeneration = this.lifecycleGeneration;
    const message = await this.runMutation(async () => {
      if (!this.isCurrentLifecycle(lifecycleGeneration)) {
        throw new Error('Cannot enqueue a message while the outbox is stopped');
      }

      if (this.ownerId !== ownerId) {
        await this.hydrateOwner(ownerId, lifecycleGeneration);
      }

      if (!this.isCurrentLifecycle(lifecycleGeneration) || this.ownerId !== ownerId) {
        throw new Error('Cannot enqueue a message after the active user changed');
      }
      this.deletePendingConversationRemoval(ownerId, conversationId);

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

      const previousMessages = this.messages;
      const nextMessages = [...previousMessages, outgoingMessage];
      this.messages = nextMessages;
      try {
        await this.persist();
      } catch (error) {
        if (
          this.isCurrentLifecycle(lifecycleGeneration) &&
          this.ownerId === ownerId &&
          this.messages === nextMessages
        ) {
          this.messages = previousMessages;
        }
        throw error;
      }
      this.emit();

      return outgoingMessage;
    });
    if (this.isCurrentLifecycle(lifecycleGeneration) && this.ownerId === ownerId) {
      this.requestDrain();
    }

    return message;
  }

  async retry(clientMessageId: string): Promise<void> {
    await this.updateMessage(clientMessageId, {lastError: undefined, status: 'queued'});
    this.requestDrain();
  }

  suspendConversation(conversationId: string): () => void {
    const suspension: ConversationSuspension = {ownerId: this.ownerId, token: Symbol()};
    const suspensions =
      this.conversationSuspensions.get(conversationId) ?? new Set<ConversationSuspension>();
    suspensions.add(suspension);
    this.conversationSuspensions.set(conversationId, suspensions);
    for (const message of this.messages) {
      if (message.conversationId === conversationId) {
        this.restRequests.get(message.clientMessageId)?.controller.abort();
      }
    }

    return () => {
      if (!suspensions.delete(suspension)) return;
      if (
        suspensions.size === 0 &&
        this.conversationSuspensions.get(conversationId) === suspensions
      ) {
        this.conversationSuspensions.delete(conversationId);
        this.requestDrain();
      }
    };
  }

  async removeConversation(conversationId: string, ownerId: string): Promise<void> {
    await this.runMutation(async () => {
      const conversationIds = this.pendingConversationRemovals.get(ownerId) ?? new Set<string>();
      conversationIds.add(conversationId);
      this.pendingConversationRemovals.set(ownerId, conversationIds);

      if (this.ownerId === ownerId) {
        this.discardConversationMessages(conversationId);
      }
    });

    await this.persistConversationRemovals().catch(() => undefined);
  }

  private discardConversationMessages(conversationId: string): void {
    const removedMessages = this.messages.filter(
      message => message.conversationId === conversationId,
    );
    if (removedMessages.length === 0) {
      return;
    }

    removedMessages.forEach(({clientMessageId}) => {
      const request = this.restRequests.get(clientMessageId);
      if (request) {
        clearTimeout(request.timer);
        request.controller.abort();
        this.restRequests.delete(clientMessageId);
      }
      this.clearWebsocketSendTracking(clientMessageId);
      this.clearConfirmationCleanupTimer(clientMessageId);
      this.confirmationCleanups.delete(clientMessageId);
    });
    this.messages = this.messages.filter(message => message.conversationId !== conversationId);
    this.emit();
  }

  private deletePendingConversationRemoval(ownerId: string, conversationId: string): void {
    const conversationIds = this.pendingConversationRemovals.get(ownerId);
    conversationIds?.delete(conversationId);
    if (conversationIds?.size === 0) {
      this.pendingConversationRemovals.delete(ownerId);
    }
  }

  private async persistConversationRemovals(): Promise<void> {
    const lifecycleGeneration = this.lifecycleGeneration;

    try {
      await this.runMutation(async () => {
        let hasFailure = false;
        let firstError: unknown;

        for (const [ownerId, pendingConversationIds] of [...this.pendingConversationRemovals]) {
          if (this.lifecycleGeneration !== lifecycleGeneration) {
            return;
          }

          const conversationIds = new Set(pendingConversationIds);
          try {
            if (this.ownerId === ownerId) {
              await this.persist();
            } else {
              const messages = await this.storage.load(ownerId);
              if (this.lifecycleGeneration !== lifecycleGeneration) {
                return;
              }

              const remainingMessages = messages.filter(
                message => !conversationIds.has(message.conversationId),
              );
              if (remainingMessages.length !== messages.length) {
                await this.saveMessages(ownerId, remainingMessages);
              }
            }
            if (this.lifecycleGeneration !== lifecycleGeneration) {
              return;
            }
            if (!this.inFlightStorageWrites.has(ownerId)) {
              conversationIds.forEach(conversationId =>
                this.deletePendingConversationRemoval(ownerId, conversationId),
              );
            }
          } catch (error) {
            if (!hasFailure) {
              hasFailure = true;
              firstError = error;
            }
          }
        }

        if (hasFailure) {
          throw firstError;
        }
      });
      this.conversationRemovalAttemptCount = 0;
    } catch (error) {
      this.scheduleConversationRemovalRetry();
      throw error;
    }
  }

  private scheduleConversationRemovalRetry(): void {
    if (!this.started || this.conversationRemovalTimer !== null) {
      return;
    }

    this.conversationRemovalAttemptCount += 1;
    this.conversationRemovalTimer = setTimeout(() => {
      this.conversationRemovalTimer = null;
      if (this.started) {
        void this.persistConversationRemovals().catch(() => undefined);
      }
    }, this.retryDelayForAttempt(this.conversationRemovalAttemptCount));
  }

  private clearConversationRemovalTimer(): void {
    if (this.conversationRemovalTimer !== null) {
      clearTimeout(this.conversationRemovalTimer);
      this.conversationRemovalTimer = null;
    }
    this.conversationRemovalAttemptCount = 0;
  }

  private async drain(): Promise<void> {
    if (!this.started || this.ownerId === null) {
      return;
    }

    if (this.drainPromise !== null) {
      this.drainRequested = true;
      return this.drainPromise;
    }

    const drainPromise = (async () => {
      do {
        this.drainRequested = false;
        await this.drainOnce();
      } while (this.started && this.drainRequested);
    })().finally(() => {
      if (this.drainPromise !== drainPromise) {
        return;
      }

      this.drainPromise = null;

      if (this.started && this.drainRequested) {
        this.requestDrain();
      }
    });
    this.drainPromise = drainPromise;

    return this.drainPromise;
  }

  private async drainOnce(): Promise<void> {
    const ownerId = this.ownerId;
    const lifecycleGeneration = this.lifecycleGeneration;

    if (ownerId === null || !this.canDrainWithCurrentRealtimeStatus()) {
      return;
    }

    for (const message of this.messages) {
      if (!this.started || this.ownerId !== ownerId || !this.canDrainWithCurrentRealtimeStatus()) {
        return;
      }

      if (
        message.status !== 'queued' ||
        message.ownerId !== ownerId ||
        this.isConversationSuspended(message.conversationId, message.ownerId)
      ) {
        continue;
      }

      await this.send(message, lifecycleGeneration);
    }
  }

  private async send(message: OutgoingMessage, lifecycleGeneration: number): Promise<void> {
    const guard = {lifecycleGeneration, ownerId: message.ownerId};

    if (
      !this.matchesLifecycleGuard(guard) ||
      !this.hasMessage(message.clientMessageId, message.ownerId) ||
      this.isConversationSuspended(message.conversationId, message.ownerId)
    ) {
      return;
    }

    await this.updateMessage(
      message.clientMessageId,
      {
        attemptCount: message.attemptCount + 1,
        lastError: undefined,
        status: 'sending',
      },
      guard,
    );

    if (
      !this.matchesLifecycleGuard(guard) ||
      !this.hasMessage(message.clientMessageId, message.ownerId)
    ) {
      return;
    }

    // Suspension can begin while persisting the sending transition.
    if (this.isConversationSuspended(message.conversationId, message.ownerId)) {
      try {
        await this.updateMessage(message.clientMessageId, {status: 'queued'}, guard);
      } catch {
        await this.updateMessageInMemory(message.clientMessageId, {status: 'queued'}, guard);
      }
      this.requestDrain();
      return;
    }

    const shouldSkipRealtime = this.websocketTimedOutMessageIds.has(message.clientMessageId);
    this.websocketTimedOutMessageIds.delete(message.clientMessageId);
    if (!shouldSkipRealtime && this.realtimeStatus === 'open' && this.sendRealtime(message)) {
      this.scheduleWebsocketConfirmationTimeout(message);
      return;
    }

    await this.sendRest(message);
  }

  private sendRealtime(message: OutgoingMessage): boolean {
    return this.realtime.sendJson({
      clientMessageId: message.clientMessageId,
      content: message.content,
      conversationId: message.conversationId,
      requestId: message.clientMessageId,
      type: 'message.send',
    });
  }

  private async sendRest(message: OutgoingMessage): Promise<void> {
    if (this.restRequests.has(message.clientMessageId)) {
      return;
    }

    const lifecycleGeneration = this.lifecycleGeneration;
    const guard = {lifecycleGeneration, ownerId: message.ownerId};
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.restRequestTimeoutMs);
    this.restRequests.set(message.clientMessageId, {controller, timer});

    try {
      const {message: confirmedMessage} = await this.api.sendMessage(
        {
          clientMessageId: message.clientMessageId,
          content: message.content,
          conversationId: message.conversationId,
        },
        controller.signal,
      );

      await this.confirmMessage(confirmedMessage, message.ownerId, lifecycleGeneration);
    } catch (error) {
      if (!this.matchesLifecycleGuard(guard)) {
        return;
      }

      const retryable = isAbortError(error) || retryableRestError(error);
      const failurePatch = {
        lastError: error instanceof Error ? error.message : 'Could not send the message',
        status: retryable ? 'queued' : 'failed',
      } satisfies Partial<Pick<OutgoingMessage, 'lastError' | 'status'>>;
      try {
        await this.updateMessage(message.clientMessageId, failurePatch, guard);
      } catch {
        if (!this.matchesLifecycleGuard(guard)) {
          return;
        }

        await this.updateMessageInMemory(message.clientMessageId, failurePatch, guard);
      }
      if (retryable && this.matchesLifecycleGuard(guard)) {
        this.scheduleRetryDrain(message.attemptCount + 1);
      }
    } finally {
      this.clearRestRequest(message.clientMessageId, controller);
    }
  }

  private async handleRealtimeEvent(event: RealtimeEvent): Promise<void> {
    if (event.type === 'message.created') {
      const ownerId = this.ownerId;

      if (ownerId !== null && event.message.senderId === ownerId) {
        await this.confirmMessage(event.message, ownerId);
      }
      return;
    }

    if (event.type === 'message.ack') {
      const ownerId = this.ownerId;

      if (ownerId === null || !this.hasMessage(event.message.clientMessageId, ownerId)) {
        return;
      }

      await this.confirmMessage(event.message, ownerId);
      return;
    }

    if (event.type === 'error' && event.requestId !== undefined) {
      const ownerId = this.ownerId;

      if (ownerId === null) {
        return;
      }

      const message = this.messages.find(
        item => item.clientMessageId === event.requestId && item.ownerId === ownerId,
      );

      if (message !== undefined) {
        const guard = {lifecycleGeneration: this.lifecycleGeneration, ownerId};
        this.clearWebsocketConfirmationTimer(message.clientMessageId);
        this.websocketTimedOutMessageIds.delete(message.clientMessageId);
        if (this.isConversationSuspended(message.conversationId, message.ownerId)) {
          try {
            await this.updateMessage(message.clientMessageId, {status: 'queued'}, guard);
          } catch {
            await this.updateMessageInMemory(message.clientMessageId, {status: 'queued'}, guard);
          }
          return;
        }
        await this.sendRest(message);
      }
    }
  }

  private async confirmMessage(
    message: Message,
    ownerId: string,
    lifecycleGeneration = this.lifecycleGeneration,
  ): Promise<void> {
    if (
      !this.matchesLifecycleGuard({lifecycleGeneration, ownerId}) ||
      !this.hasMessage(message.clientMessageId, ownerId)
    ) {
      return;
    }

    this.clearWebsocketSendTracking(message.clientMessageId);
    void this.appendConfirmedMessage(message).catch(() => undefined);
    await this.cleanupConfirmedMessage({
      attemptCount: 1,
      lifecycleGeneration,
      message,
      ownerId,
    });
  }

  private async cleanupConfirmedMessage(cleanup: PendingConfirmationCleanup): Promise<void> {
    if (!this.isCurrentLifecycle(cleanup.lifecycleGeneration) || this.ownerId !== cleanup.ownerId) {
      return;
    }

    try {
      await this.removeMessage(cleanup.message.clientMessageId, {
        lifecycleGeneration: cleanup.lifecycleGeneration,
        ownerId: cleanup.ownerId,
      });
      this.confirmationCleanups.delete(cleanup.message.clientMessageId);
      this.clearConfirmationCleanupTimer(cleanup.message.clientMessageId);
    } catch {
      if (
        !this.isCurrentLifecycle(cleanup.lifecycleGeneration) ||
        this.ownerId !== cleanup.ownerId
      ) {
        return;
      }

      this.confirmationCleanups.set(cleanup.message.clientMessageId, cleanup);
      this.scheduleConfirmationCleanup(cleanup);
    }
  }

  private async appendConfirmedMessage(message: Message): Promise<void> {
    const queryClient = this.queryClient;
    const queryKey = messageHistoryQueryKey(message.conversationId);

    if (!queryClient) {
      return;
    }

    await queryClient.cancelQueries({queryKey});
    const current = queryClient.getQueryData<InfiniteData<MessagesPage>>(queryKey);

    if (!current) {
      await queryClient.invalidateQueries({queryKey});
      return;
    }

    if (current.pages.some(page => page.messages.some(item => item.id === message.id))) {
      return;
    }

    const [firstPage, ...restPages] = current.pages;

    if (!firstPage) {
      await queryClient.invalidateQueries({queryKey});
      return;
    }

    queryClient.setQueryData<InfiniteData<MessagesPage>>(queryKey, {
      ...current,
      pages: [{...firstPage, messages: [message, ...firstPage.messages]}, ...restPages],
    });
  }

  private async updateMessage(
    clientMessageId: string,
    patch: Partial<Pick<OutgoingMessage, 'attemptCount' | 'lastError' | 'status'>>,
    guard?: LifecycleGuard,
  ): Promise<void> {
    await this.runMutation(async () => {
      if (guard && !this.matchesLifecycleGuard(guard)) {
        return;
      }

      const updatedAt = this.now();

      const previousMessages = this.messages;
      const nextMessages: OutgoingMessage[] = this.messages.map(message =>
        message.clientMessageId === clientMessageId
          ? {
              ...message,
              ...patch,
              updatedAt,
            }
          : message,
      );
      this.messages = nextMessages;
      try {
        await this.persist();
      } catch (error) {
        if (this.messages === nextMessages) {
          this.messages = previousMessages;
          this.emit();
        }
        throw error;
      }
      this.emit();
    });
  }

  private async updateMessageInMemory(
    clientMessageId: string,
    patch: Partial<Pick<OutgoingMessage, 'attemptCount' | 'lastError' | 'status'>>,
    guard?: LifecycleGuard,
  ): Promise<void> {
    await this.runMutation(async () => {
      if (guard && !this.matchesLifecycleGuard(guard)) {
        return;
      }

      const updatedAt = this.now();
      this.messages = this.messages.map(message =>
        message.clientMessageId === clientMessageId ? {...message, ...patch, updatedAt} : message,
      );
      this.emit();
    });
  }

  private async removeMessage(clientMessageId: string, guard?: LifecycleGuard): Promise<void> {
    await this.runMutation(async () => {
      if (
        guard &&
        (!this.isCurrentLifecycle(guard.lifecycleGeneration) || this.ownerId !== guard.ownerId)
      ) {
        return;
      }

      const nextMessages = this.messages.filter(
        message =>
          message.clientMessageId !== clientMessageId ||
          (guard !== undefined && message.ownerId !== guard.ownerId),
      );

      if (nextMessages.length === this.messages.length) {
        return;
      }

      const previousMessages = this.messages;
      this.messages = nextMessages;
      try {
        await this.persist();
      } catch (error) {
        if (this.messages === nextMessages) {
          this.messages = previousMessages;
          this.emit();
        }
        throw error;
      }
      this.emit();
    });
  }

  private async requeueSendingMessages(lifecycleGeneration: number): Promise<void> {
    await this.runMutation(async () => {
      if (!this.isCurrentLifecycle(lifecycleGeneration)) {
        return;
      }

      if (
        !this.messages.some(
          message =>
            message.status === 'sending' && !this.confirmationCleanups.has(message.clientMessageId),
        )
      ) {
        return;
      }

      const previousMessages = this.messages;
      const nextMessages: OutgoingMessage[] = this.messages.map(message =>
        message.status === 'sending' && !this.confirmationCleanups.has(message.clientMessageId)
          ? {...message, status: 'queued', updatedAt: this.now()}
          : message,
      );
      nextMessages.forEach(message => {
        if (message.status === 'queued') {
          this.clearWebsocketConfirmationTimer(message.clientMessageId);
        }
      });
      this.messages = nextMessages;
      try {
        await this.persist();
      } catch (error) {
        if (this.messages === nextMessages) {
          this.messages = previousMessages;
          this.emit();
        }
        if (!this.isCurrentLifecycle(lifecycleGeneration)) {
          throw error;
        }

        this.messages = nextMessages;
      }
      this.emit();
      if (
        this.isCurrentLifecycle(lifecycleGeneration) &&
        this.canDrainWithCurrentRealtimeStatus()
      ) {
        this.requestDrain();
      }
    });
  }

  private scheduleRetryDrain(attemptCount = 1): void {
    if (!this.started || this.ownerId === null || this.retryTimer !== null) {
      return;
    }

    const lifecycleGeneration = this.lifecycleGeneration;
    const delayMs = this.retryDelayForAttempt(attemptCount);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.isCurrentLifecycle(lifecycleGeneration)) {
        this.requestDrain();
      }
    }, delayMs);
  }

  private scheduleConfirmationCleanup(cleanup: PendingConfirmationCleanup): void {
    if (this.confirmationCleanupTimers.has(cleanup.message.clientMessageId)) {
      return;
    }

    const lifecycleGeneration = this.lifecycleGeneration;
    const timer = setTimeout(() => {
      this.confirmationCleanupTimers.delete(cleanup.message.clientMessageId);
      if (!this.isCurrentLifecycle(lifecycleGeneration)) {
        return;
      }

      const pending = this.confirmationCleanups.get(cleanup.message.clientMessageId);
      if (!pending) {
        return;
      }

      void this.cleanupConfirmedMessage({
        ...pending,
        attemptCount: pending.attemptCount + 1,
      });
    }, this.retryDelayForAttempt(cleanup.attemptCount));
    this.confirmationCleanupTimers.set(cleanup.message.clientMessageId, timer);
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private clearConfirmationCleanupTimer(clientMessageId: string): void {
    const timer = this.confirmationCleanupTimers.get(clientMessageId);
    if (timer === undefined) {
      return;
    }

    clearTimeout(timer);
    this.confirmationCleanupTimers.delete(clientMessageId);
  }

  private clearConfirmationCleanupTimers(): void {
    this.confirmationCleanupTimers.forEach(timer => clearTimeout(timer));
    this.confirmationCleanupTimers.clear();
  }

  private scheduleWebsocketConfirmationTimeout(message: OutgoingMessage): void {
    if (this.websocketConfirmationTimers.has(message.clientMessageId)) {
      return;
    }

    const lifecycleGeneration = this.lifecycleGeneration;
    const timer = setTimeout(() => {
      this.websocketConfirmationTimers.delete(message.clientMessageId);
      if (!this.isCurrentLifecycle(lifecycleGeneration) || !this.isActiveOwner(message.ownerId)) {
        return;
      }

      void this.requeueTimedOutWebsocketMessage(message, lifecycleGeneration).catch(
        () => undefined,
      );
    }, this.websocketConfirmationTimeoutMs);
    this.websocketConfirmationTimers.set(message.clientMessageId, timer);
  }

  private async requeueTimedOutWebsocketMessage(
    message: OutgoingMessage,
    lifecycleGeneration: number,
  ): Promise<void> {
    await this.runMutation(async () => {
      if (!this.isCurrentLifecycle(lifecycleGeneration) || !this.isActiveOwner(message.ownerId)) {
        return;
      }

      const currentMessage = this.messages.find(
        item =>
          item.clientMessageId === message.clientMessageId &&
          item.ownerId === message.ownerId &&
          item.status === 'sending',
      );
      if (!currentMessage || this.confirmationCleanups.has(message.clientMessageId)) {
        return;
      }

      const previousMessages = this.messages;
      const nextMessages: OutgoingMessage[] = this.messages.map(item =>
        item.clientMessageId === message.clientMessageId && item.ownerId === message.ownerId
          ? {...item, status: 'queued', updatedAt: this.now()}
          : item,
      );
      this.messages = nextMessages;
      try {
        await this.persist();
      } catch (error) {
        if (this.messages === nextMessages) {
          this.messages = previousMessages;
          this.emit();
        }
        if (!this.isCurrentLifecycle(lifecycleGeneration) || !this.isActiveOwner(message.ownerId)) {
          throw error;
        }

        this.messages = nextMessages;
      }
      this.websocketTimedOutMessageIds.add(message.clientMessageId);
      this.emit();
      if (this.canDrainWithCurrentRealtimeStatus()) {
        this.requestDrain();
      }
    });
  }

  private clearWebsocketConfirmationTimer(clientMessageId: string): void {
    const timer = this.websocketConfirmationTimers.get(clientMessageId);
    if (timer === undefined) {
      return;
    }

    clearTimeout(timer);
    this.websocketConfirmationTimers.delete(clientMessageId);
  }

  private clearWebsocketConfirmationTimers(): void {
    this.websocketConfirmationTimers.forEach(timer => clearTimeout(timer));
    this.websocketConfirmationTimers.clear();
  }

  private clearWebsocketSendTracking(clientMessageId: string): void {
    this.clearWebsocketConfirmationTimer(clientMessageId);
    this.websocketTimedOutMessageIds.delete(clientMessageId);
  }

  private clearOwnerScopedEphemeralState(ownerId?: string | null): void {
    this.abortRestRequests();
    this.clearRetryTimer();
    this.clearConfirmationCleanupTimers();
    this.clearWebsocketConfirmationTimers();
    this.confirmationCleanups.clear();
    this.clearConversationSuspensions(ownerId);
    this.websocketTimedOutMessageIds.clear();
  }

  private bindOwnerlessConversationSuspensions(ownerId: string): void {
    this.conversationSuspensions.forEach(suspensions => {
      suspensions.forEach(suspension => {
        if (suspension.ownerId === null) {
          suspension.ownerId = ownerId;
        }
      });
    });
  }

  private clearConversationSuspensions(ownerId?: string | null): void {
    if (ownerId === undefined) {
      this.conversationSuspensions.clear();
      return;
    }
    if (ownerId === null) {
      return;
    }

    this.conversationSuspensions.forEach((suspensions, conversationId) => {
      suspensions.forEach(suspension => {
        if (suspension.ownerId === ownerId) {
          suspensions.delete(suspension);
        }
      });
      if (suspensions.size === 0) {
        this.conversationSuspensions.delete(conversationId);
      }
    });
  }

  private isConversationSuspended(conversationId: string, ownerId: string): boolean {
    const suspensions = this.conversationSuspensions.get(conversationId);

    if (suspensions === undefined) {
      return false;
    }

    for (const suspension of suspensions) {
      if (suspension.ownerId === null || suspension.ownerId === ownerId) {
        return true;
      }
    }

    return false;
  }

  private abortRestRequests(): void {
    this.restRequests.forEach(({controller, timer}) => {
      clearTimeout(timer);
      controller.abort();
    });
    this.restRequests.clear();
  }

  private clearRestRequest(clientMessageId: string, controller: AbortController): void {
    const request = this.restRequests.get(clientMessageId);
    if (request?.controller !== controller) {
      return;
    }

    clearTimeout(request.timer);
    this.restRequests.delete(clientMessageId);
  }

  private async persist(): Promise<void> {
    if (this.ownerId === null) {
      return;
    }

    await this.saveMessages(this.ownerId, this.messages);
  }

  private saveMessages(ownerId: string, messages: OutgoingMessage[]): Promise<void> {
    const lifecycleGeneration = this.lifecycleGeneration;
    this.inFlightStorageWrites.set(ownerId, (this.inFlightStorageWrites.get(ownerId) ?? 0) + 1);
    const release = () => {
      const remainingWrites = (this.inFlightStorageWrites.get(ownerId) ?? 1) - 1;
      if (remainingWrites === 0) {
        this.inFlightStorageWrites.delete(ownerId);
      } else {
        this.inFlightStorageWrites.set(ownerId, remainingWrites);
      }
      if (
        this.lifecycleGeneration !== lifecycleGeneration &&
        this.pendingConversationRemovals.has(ownerId)
      ) {
        void this.persistConversationRemovals().catch(() => undefined);
      }
    };
    const write = this.storage.save(ownerId, messages);
    void write.then(release, release);

    return write;
  }

  private async hydrateOwner(ownerId: string, lifecycleGeneration: number): Promise<void> {
    if (!this.isCurrentLifecycle(lifecycleGeneration)) {
      return;
    }

    const removedConversationIds = new Set(this.pendingConversationRemovals.get(ownerId));
    const messages = (await this.storage.load(ownerId))
      .filter(message => !removedConversationIds.has(message.conversationId))
      .map(message =>
        message.status === 'sending' ? {...message, status: 'queued' as const} : message,
      );

    if (!this.isCurrentLifecycle(lifecycleGeneration)) {
      return;
    }

    const previousOwnerId = this.ownerId;
    const previousMessages = this.messages;
    this.ownerId = ownerId;
    this.messages = messages;
    try {
      await this.persist();
    } catch (error) {
      if (
        this.isCurrentLifecycle(lifecycleGeneration) &&
        this.ownerId === ownerId &&
        this.messages === messages
      ) {
        this.ownerId = previousOwnerId;
        this.messages = previousMessages;
      }
      throw error;
    }
    if (!this.inFlightStorageWrites.has(ownerId)) {
      removedConversationIds.forEach(conversationId =>
        this.deletePendingConversationRemoval(ownerId, conversationId),
      );
    }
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

  private hasMessage(clientMessageId: string, ownerId: string): boolean {
    return this.messages.some(
      message => message.clientMessageId === clientMessageId && message.ownerId === ownerId,
    );
  }

  private isActiveOwner(ownerId: string): boolean {
    return this.started && this.ownerId === ownerId;
  }

  private isCurrentLifecycle(lifecycleGeneration: number): boolean {
    return this.started && this.lifecycleGeneration === lifecycleGeneration;
  }

  private matchesLifecycleGuard({lifecycleGeneration, ownerId}: LifecycleGuard): boolean {
    return this.isCurrentLifecycle(lifecycleGeneration) && this.ownerId === ownerId;
  }

  private retryDelayForAttempt(attemptCount: number): number {
    const exponent = Math.max(0, attemptCount - 1);
    const multiplier = 2 ** Math.min(exponent, 10);

    return Math.min(this.retryDelayMs * multiplier, this.retryMaxDelayMs);
  }

  private canDrainWithCurrentRealtimeStatus(): boolean {
    return ['closed', 'connecting', 'open'].includes(this.realtimeStatus);
  }

  private requestDrain(): void {
    void this.drain().catch(() => {
      if (this.started) {
        this.scheduleRetryDrain();
      }
    });
  }

  private emit(): void {
    const snapshot = this.snapshot();
    this.listeners.forEach(listener => listener(snapshot));
  }
}

export const messageOutbox = new MessageOutbox();
