import {InfiniteQueryObserver, QueryClient, type InfiniteData} from '@tanstack/react-query';
import {waitFor} from '@testing-library/react-native';

import {RestClientError} from '@/api';
import type {Message, MessageCursor, MessagesPage} from '@/domain';
import type {RealtimeConnectionStatus, RealtimeEvent} from '@/realtime';

import {messageHistoryQueryKey} from './conversation-queries';
import {MessageOutbox} from './message-outbox';
import type {OutgoingMessage} from './message-outbox-storage';

const conversationId = '9160fc10-55dc-4e55-a6f9-dbd1cf1673d7';
const otherConversationId = 'c0b5f1a8-8a0e-4d8b-9a37-2a4a3c8f6f11';
const clientMessageId = '066fd745-b52c-4220-a496-7851cbdf5043';
const secondClientMessageId = '4de954c6-dff4-47fb-b64b-b6f1e4ce08e0';
const sender = {id: '45b87159-58fb-420c-87e1-8343f702c9dc', username: 'alice'};
const ownerId = sender.id;

class FakeStorage {
  messages: OutgoingMessage[];
  loadOwnerIds: string[] = [];
  saveOwnerIds: string[] = [];
  save = jest.fn(async (savedOwnerId: string, messages: OutgoingMessage[]) => {
    this.saveOwnerIds.push(savedOwnerId);
    this.messages = messages;
  });

  constructor(messages: OutgoingMessage[] = []) {
    this.messages = messages;
  }

  load = jest.fn(async (loadedOwnerId: string) => {
    this.loadOwnerIds.push(loadedOwnerId);
    return this.messages;
  });
}

function createDeferred<T>() {
  let reject!: (reason?: unknown) => void;
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return {promise, reject, resolve};
}

function createMessage(overrides: Partial<Message> = {}): Message {
  return {
    clientMessageId,
    content: 'Hello',
    conversationId,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    deletedAt: null,
    id: '1df57c3f-4382-45c8-811b-49090a2c409b',
    sender,
    senderId: sender.id,
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function createOutgoingMessage(overrides: Partial<OutgoingMessage> = {}): OutgoingMessage {
  return {
    attemptCount: 0,
    clientMessageId,
    content: 'Hello',
    conversationId,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ownerId,
    status: 'queued',
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function createHarness({
  initialStatus = 'closed',
  restRequestTimeoutMs,
  retryMaxDelayMs,
  retryDelayMs,
  storageMessages = [],
  websocketConfirmationTimeoutMs,
}: {
  initialStatus?: RealtimeConnectionStatus;
  restRequestTimeoutMs?: number;
  retryMaxDelayMs?: number;
  retryDelayMs?: number;
  storageMessages?: OutgoingMessage[];
  websocketConfirmationTimeoutMs?: number;
} = {}) {
  let eventListener: ((event: RealtimeEvent) => Promise<void> | void) | null = null;
  let statusListener: ((status: RealtimeConnectionStatus) => void) | null = null;
  const api = {
    sendMessage: jest.fn(
      async (
        _message: {clientMessageId: string; content: string; conversationId: string},
        _signal?: AbortSignal,
      ) => ({message: createMessage()}),
    ),
  };
  const realtime = {
    sendJson: jest.fn(() => true),
    subscribe: jest.fn((listener: (event: RealtimeEvent) => Promise<void> | void) => {
      eventListener = listener;
      return jest.fn();
    }),
    subscribeStatus: jest.fn((listener: (status: RealtimeConnectionStatus) => void) => {
      statusListener = listener;
      listener(initialStatus);
      return jest.fn();
    }),
  };
  const storage = new FakeStorage(storageMessages);
  const clientMessageIds = [clientMessageId, secondClientMessageId];
  let clientMessageIdIndex = 0;
  const outbox = new MessageOutbox({
    api,
    createClientMessageId: () =>
      clientMessageIds[clientMessageIdIndex++] ?? '323f3485-2788-4e3f-84c3-113b16405f6f',
    now: () => new Date('2026-01-01T00:00:00.000Z'),
    realtime,
    restRequestTimeoutMs,
    retryMaxDelayMs,
    retryDelayMs,
    storage,
    websocketConfirmationTimeoutMs,
  });

  return {
    api,
    emitEvent: (event: RealtimeEvent) => eventListener?.(event) ?? Promise.resolve(),
    emitStatus: (status: RealtimeConnectionStatus) => statusListener?.(status),
    outbox,
    realtime,
    storage,
  };
}

async function flushPromises() {
  for (let index = 0; index < 10; index += 1) {
    await Promise.resolve();
  }
}

function pendingUntilAborted(signal?: AbortSignal): Promise<{message: Message}> {
  return new Promise((_resolve, reject) => {
    signal?.addEventListener(
      'abort',
      () => reject(Object.assign(new Error('Aborted'), {name: 'AbortError'})),
      {once: true},
    );
  });
}

describe('MessageOutbox', () => {
  it('falls back to REST with the same clientMessageId when realtime is unavailable', async () => {
    const harness = createHarness({initialStatus: 'closed'});
    const updates: OutgoingMessage[][] = [];

    harness.outbox.subscribe(messages => updates.push(messages));
    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();

    expect(harness.realtime.sendJson).not.toHaveBeenCalled();
    expect(harness.api.sendMessage).toHaveBeenCalledWith(
      {clientMessageId, content: 'Hello', conversationId},
      expect.anything(),
    );
    expect(harness.outbox.snapshot()).toEqual([]);
    expect(updates.at(-1)).toEqual([]);
  });

  it('sends through realtime when open and removes the durable item after confirmation', async () => {
    const harness = createHarness({initialStatus: 'open'});

    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();

    expect(harness.realtime.sendJson).toHaveBeenCalledWith({
      clientMessageId,
      content: 'Hello',
      conversationId,
      requestId: clientMessageId,
      type: 'message.send',
    });
    expect(harness.api.sendMessage).not.toHaveBeenCalled();
    expect(harness.outbox.snapshot()).toMatchObject([{status: 'sending'}]);

    await harness.emitEvent({message: createMessage(), type: 'message.created'});
    await flushPromises();

    expect(harness.outbox.snapshot()).toEqual([]);
  });

  it('reconciles a deduplicated realtime acknowledgement', async () => {
    const harness = createHarness({initialStatus: 'open'});

    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();

    await harness.emitEvent({
      deduplicated: true,
      message: createMessage(),
      requestId: clientMessageId,
      type: 'message.ack',
    });
    await flushPromises();

    expect(harness.outbox.snapshot()).toEqual([]);
  });

  it('falls back to REST when realtime reports a correlated error', async () => {
    const harness = createHarness({initialStatus: 'open'});

    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();

    await harness.emitEvent({
      error: {code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred'},
      requestId: clientMessageId,
      type: 'error',
    });
    await flushPromises();

    expect(harness.api.sendMessage).toHaveBeenCalledWith(
      {clientMessageId, content: 'Hello', conversationId},
      expect.anything(),
    );
    expect(harness.outbox.snapshot()).toEqual([]);
  });

  it('blocks WebSocket-error REST fallback while a conversation is suspended', async () => {
    const harness = createHarness({initialStatus: 'open'});

    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();
    const resume = harness.outbox.suspendConversation(conversationId);

    await harness.emitEvent({
      error: {code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred'},
      requestId: clientMessageId,
      type: 'error',
    });
    await flushPromises();

    expect(harness.api.sendMessage).not.toHaveBeenCalled();
    expect(harness.outbox.snapshot()).toMatchObject([{status: 'queued'}]);

    resume();
    await waitFor(() => expect(harness.realtime.sendJson).toHaveBeenCalledTimes(2));
    harness.outbox.stop();
  });

  it('rolls back an enqueue when durable persistence fails', async () => {
    const harness = createHarness({initialStatus: 'open'});

    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    harness.storage.save.mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(
      harness.outbox.enqueue({content: 'First', conversationId, ownerId}),
    ).rejects.toThrow('storage unavailable');
    expect(harness.outbox.snapshot()).toEqual([]);

    await harness.outbox.enqueue({content: 'Second', conversationId, ownerId});
    await flushPromises();

    expect(harness.outbox.snapshot()).toMatchObject([{content: 'Second', status: 'sending'}]);
    expect(harness.realtime.sendJson).toHaveBeenCalledTimes(1);
  });

  it('resets in-flight durable messages to queued on startup and retries with the same id', async () => {
    const harness = createHarness({
      initialStatus: 'closed',
      storageMessages: [createOutgoingMessage({attemptCount: 2, status: 'sending'})],
    });

    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    await flushPromises();

    expect(harness.api.sendMessage).toHaveBeenCalledWith(
      {clientMessageId, content: 'Hello', conversationId},
      expect.anything(),
    );
  });

  it('skips a suspended conversation during drains and resumes its queued messages', async () => {
    const harness = createHarness({
      initialStatus: 'paused',
      storageMessages: [
        createOutgoingMessage(),
        createOutgoingMessage({
          conversationId: otherConversationId,
          clientMessageId: secondClientMessageId,
        }),
      ],
    });
    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    const resume = harness.outbox.suspendConversation(conversationId);
    harness.emitStatus('open');
    await flushPromises();
    expect(harness.realtime.sendJson).toHaveBeenCalledTimes(1);
    expect(harness.realtime.sendJson).toHaveBeenCalledWith(
      expect.objectContaining({conversationId: otherConversationId}),
    );

    resume();
    await waitFor(() => expect(harness.realtime.sendJson).toHaveBeenCalledTimes(2));
    expect(harness.realtime.sendJson).toHaveBeenLastCalledWith(
      expect.objectContaining({conversationId}),
    );
    harness.outbox.stop();
  });

  it('aborts an active send and blocks retries until the conversation resumes', async () => {
    jest.useFakeTimers();
    const harness = createHarness({storageMessages: [createOutgoingMessage()], retryDelayMs: 100});
    try {
      harness.api.sendMessage.mockImplementationOnce((_message, signal) =>
        pendingUntilAborted(signal),
      );
      await harness.outbox.start();
      await harness.outbox.setOwner(ownerId);
      await flushPromises();
      expect(harness.api.sendMessage).toHaveBeenCalledTimes(1);
      const resume = harness.outbox.suspendConversation(conversationId);
      expect(harness.api.sendMessage.mock.calls[0]?.[1]?.aborted).toBe(true);
      await jest.advanceTimersByTimeAsync(1000);
      expect(harness.api.sendMessage).toHaveBeenCalledTimes(1);
      expect(harness.outbox.snapshot()[0]?.status).toBe('queued');

      resume();
      await flushPromises();
      expect(harness.api.sendMessage).toHaveBeenCalledTimes(2);
    } finally {
      harness.outbox.stop();
      jest.useRealTimers();
    }
  });

  it('does not send when suspended during the sending storage write', async () => {
    const harness = createHarness({
      initialStatus: 'paused',
      storageMessages: [createOutgoingMessage()],
    });
    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    const write = createDeferred<void>();
    harness.storage.save.mockImplementationOnce(() => write.promise);
    harness.emitStatus('closed');
    await flushPromises();
    const resume = harness.outbox.suspendConversation(conversationId);
    write.resolve();
    await flushPromises();
    expect(harness.api.sendMessage).not.toHaveBeenCalled();
    expect(harness.outbox.snapshot()[0]?.status).toBe('queued');
    resume();
    await waitFor(() => expect(harness.api.sendMessage).toHaveBeenCalledTimes(1));
    harness.outbox.stop();
  });

  it('clears conversation suspensions when the outbox restarts for another owner', async () => {
    const otherOwnerId = '28d61b1d-4d62-40fa-b10f-7642f8629532';
    const harness = createHarness({initialStatus: 'paused'});
    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    harness.outbox.suspendConversation(conversationId);

    harness.outbox.stop();
    await harness.outbox.start();
    await harness.outbox.setOwner(otherOwnerId);
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId: otherOwnerId});
    harness.emitStatus('open');

    await waitFor(() => expect(harness.realtime.sendJson).toHaveBeenCalledTimes(1));
    harness.outbox.stop();
  });

  it('does not let a stale resume closure clear a new owner suspension', async () => {
    const otherOwnerId = '28d61b1d-4d62-40fa-b10f-7642f8629532';
    const harness = createHarness({initialStatus: 'paused'});
    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    const staleResume = harness.outbox.suspendConversation(conversationId);

    await harness.outbox.setOwner(otherOwnerId);
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId: otherOwnerId});
    const resume = harness.outbox.suspendConversation(conversationId);
    staleResume();
    harness.emitStatus('open');
    await flushPromises();
    expect(harness.realtime.sendJson).not.toHaveBeenCalled();

    resume();
    await waitFor(() => expect(harness.realtime.sendJson).toHaveBeenCalledTimes(1));
    harness.outbox.stop();
  });

  it('preserves a leave suspension created during owner hydration', async () => {
    const load = createDeferred<OutgoingMessage[]>();
    const harness = createHarness({initialStatus: 'open'});
    harness.storage.load.mockReturnValueOnce(load.promise);

    await harness.outbox.start();
    const setOwnerPromise = harness.outbox.setOwner(ownerId);
    await waitFor(() => expect(harness.storage.load).toHaveBeenCalledWith(ownerId));
    const resume = harness.outbox.suspendConversation(conversationId);

    load.resolve([createOutgoingMessage()]);
    await setOwnerPromise;
    await flushPromises();

    expect(harness.realtime.sendJson).not.toHaveBeenCalled();

    resume();
    await waitFor(() => expect(harness.realtime.sendJson).toHaveBeenCalledTimes(1));
    harness.outbox.stop();
  });

  it('preserves a leave suspension created before owner assignment', async () => {
    const harness = createHarness({
      initialStatus: 'open',
      storageMessages: [createOutgoingMessage()],
    });

    await harness.outbox.start();
    const resume = harness.outbox.suspendConversation(conversationId);
    await harness.outbox.setOwner(ownerId);
    await flushPromises();

    expect(harness.realtime.sendJson).not.toHaveBeenCalled();

    resume();
    await waitFor(() => expect(harness.realtime.sendJson).toHaveBeenCalledTimes(1));
    harness.outbox.stop();
  });

  it('preserves a leave suspension created before queued owner hydration starts', async () => {
    const save = createDeferred<void>();
    const harness = createHarness({initialStatus: 'open'});
    harness.storage.save.mockReturnValueOnce(save.promise);

    await harness.outbox.start();
    const enqueuePromise = harness.outbox.enqueue({content: 'First', conversationId, ownerId});
    const setOwnerPromise = harness.outbox.setOwner(ownerId);
    const resume = harness.outbox.suspendConversation(conversationId);

    save.resolve();
    await enqueuePromise;
    await setOwnerPromise;
    await flushPromises();

    expect(harness.realtime.sendJson).not.toHaveBeenCalled();

    resume();
    await waitFor(() => expect(harness.realtime.sendJson).toHaveBeenCalledTimes(1));
    harness.outbox.stop();
  });

  it('marks non-retryable REST errors as failed without dropping the queued message', async () => {
    const harness = createHarness({initialStatus: 'closed'});
    harness.api.sendMessage.mockRejectedValueOnce(new Error('validation failed'));

    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();

    expect(harness.outbox.snapshot()).toMatchObject([
      {clientMessageId, lastError: 'validation failed', status: 'failed'},
    ]);
  });

  it('removes durable messages of a left conversation and aborts their pending sends', async () => {
    const harness = createHarness({
      initialStatus: 'closed',
      storageMessages: [
        createOutgoingMessage({status: 'failed'}),
        createOutgoingMessage({
          clientMessageId: secondClientMessageId,
          conversationId: otherConversationId,
          status: 'failed',
        }),
      ],
    });

    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    harness.api.sendMessage.mockImplementationOnce((_message, signal) =>
      pendingUntilAborted(signal),
    );
    await harness.outbox.retry(clientMessageId);
    await flushPromises();
    const signal = harness.api.sendMessage.mock.calls[0]?.[1];

    await harness.outbox.removeConversation(conversationId, ownerId);
    await flushPromises();

    expect(signal?.aborted).toBe(true);
    expect(harness.outbox.snapshot()).toMatchObject([
      {clientMessageId: secondClientMessageId, conversationId: otherConversationId},
    ]);
    expect(harness.storage.messages).toEqual(harness.outbox.snapshot());
  });

  it('applies a conversation removal requested before the owner is hydrated', async () => {
    const harness = createHarness({
      initialStatus: 'paused',
      storageMessages: [
        createOutgoingMessage({status: 'failed'}),
        createOutgoingMessage({
          clientMessageId: secondClientMessageId,
          conversationId: otherConversationId,
          status: 'failed',
        }),
      ],
    });

    await harness.outbox.start();
    await harness.outbox.removeConversation(conversationId, ownerId);
    await harness.outbox.setOwner(ownerId);

    expect(harness.outbox.snapshot()).toMatchObject([{clientMessageId: secondClientMessageId}]);
    expect(harness.storage.messages).toEqual(harness.outbox.snapshot());
    expect(harness.api.sendMessage).not.toHaveBeenCalled();
  });

  it('durably removes messages of an unhydrated owner without touching other owners', async () => {
    const otherOwnerId = 'b2f3c6a1-7d2e-4f55-9c1a-0e8d4b6a2f10';
    const storedMessages = new Map<string, OutgoingMessage[]>([
      [ownerId, [createOutgoingMessage()]],
      [otherOwnerId, [createOutgoingMessage({ownerId: otherOwnerId})]],
    ]);
    const harness = createHarness({initialStatus: 'paused'});
    harness.storage.load.mockImplementation(
      async loadedOwnerId => storedMessages.get(loadedOwnerId) ?? [],
    );
    harness.storage.save.mockImplementation(async (savedOwnerId, messages) => {
      storedMessages.set(savedOwnerId, messages);
    });

    await harness.outbox.start();
    await harness.outbox.removeConversation(conversationId, ownerId);

    expect(storedMessages.get(ownerId)).toEqual([]);
    await harness.outbox.setOwner(otherOwnerId);
    expect(harness.outbox.snapshot()).toMatchObject([{conversationId, ownerId: otherOwnerId}]);
    expect(storedMessages.get(otherOwnerId)).toHaveLength(1);
  });

  it('keeps removals added by a restarted outbox when a stale removal pass finishes', async () => {
    const staleLoad = createDeferred<OutgoingMessage[]>();
    const storedMessages = new Map<string, OutgoingMessage[]>([
      [
        ownerId,
        [
          createOutgoingMessage(),
          createOutgoingMessage({
            clientMessageId: secondClientMessageId,
            conversationId: otherConversationId,
          }),
        ],
      ],
    ]);
    const harness = createHarness({initialStatus: 'paused'});
    const loadStored = async (loadedOwnerId: string) => storedMessages.get(loadedOwnerId) ?? [];
    const saveStored = async (savedOwnerId: string, messages: OutgoingMessage[]) => {
      storedMessages.set(savedOwnerId, messages);
    };
    harness.storage.load.mockImplementation(loadStored);
    harness.storage.save.mockImplementation(saveStored);

    await harness.outbox.start();
    harness.storage.load.mockImplementationOnce(() => staleLoad.promise);
    const staleRemoval = harness.outbox.removeConversation(conversationId, ownerId);
    await flushPromises();
    harness.outbox.stop();
    harness.storage.save.mockRejectedValue(new Error('storage failed'));
    await harness.outbox.start();
    await harness.outbox.removeConversation(otherConversationId, ownerId);
    harness.storage.save.mockImplementation(saveStored);
    staleLoad.resolve(await loadStored(ownerId));
    await staleRemoval;
    await harness.outbox.setOwner(ownerId);

    expect(harness.outbox.snapshot()).toEqual([]);
    expect(storedMessages.get(ownerId)).toEqual([]);
  });

  it('rewrites removals when a stale storage write lands after a restart', async () => {
    const staleSave = createDeferred<void>();
    const storedMessages = new Map<string, OutgoingMessage[]>([
      [
        ownerId,
        [
          createOutgoingMessage({status: 'failed'}),
          createOutgoingMessage({
            clientMessageId: secondClientMessageId,
            conversationId: otherConversationId,
            status: 'failed',
          }),
        ],
      ],
    ]);
    const harness = createHarness({initialStatus: 'paused'});
    const saveStored = async (savedOwnerId: string, messages: OutgoingMessage[]) => {
      storedMessages.set(savedOwnerId, messages);
    };
    harness.storage.load.mockImplementation(
      async loadedOwnerId => storedMessages.get(loadedOwnerId) ?? [],
    );
    harness.storage.save.mockImplementation(saveStored);

    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    harness.storage.save.mockImplementationOnce(async (savedOwnerId, messages) => {
      await staleSave.promise;
      storedMessages.set(savedOwnerId, messages);
    });
    const staleRemoval = harness.outbox.removeConversation(conversationId, ownerId);
    await flushPromises();
    harness.outbox.stop();
    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    await harness.outbox.removeConversation(otherConversationId, ownerId);
    expect(storedMessages.get(ownerId)).toEqual([]);

    staleSave.resolve();
    await staleRemoval;
    await waitFor(() => expect(storedMessages.get(ownerId)).toEqual([]));
    await flushPromises();
    expect(storedMessages.get(ownerId)).toEqual([]);
    expect(harness.outbox.snapshot()).toEqual([]);
  });

  it('restores newer queued messages after a stale removal write finishes', async () => {
    const staleSave = createDeferred<void>();
    const harness = createHarness({
      initialStatus: 'paused',
      storageMessages: [createOutgoingMessage({status: 'failed'})],
    });
    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    harness.storage.save.mockImplementationOnce(async (_savedOwnerId, messages) => {
      await staleSave.promise;
      harness.storage.messages = messages;
    });
    const staleRemoval = harness.outbox.removeConversation(conversationId, ownerId);
    await flushPromises();

    harness.outbox.stop();
    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    await harness.outbox.enqueue({
      content: 'Newer message',
      conversationId: otherConversationId,
      ownerId,
    });
    expect(harness.storage.messages).toMatchObject([
      {content: 'Newer message', conversationId: otherConversationId},
    ]);

    staleSave.resolve();
    await staleRemoval;
    await waitFor(() =>
      expect(harness.storage.messages).toMatchObject([
        {content: 'Newer message', conversationId: otherConversationId},
      ]),
    );
    harness.outbox.stop();
  });

  it('keeps a removal pending for its owner when another owner enqueues', async () => {
    const otherOwnerId = 'b2f3c6a1-7d2e-4f55-9c1a-0e8d4b6a2f10';
    const storedMessages = new Map<string, OutgoingMessage[]>([
      [ownerId, [createOutgoingMessage()]],
    ]);
    const harness = createHarness({initialStatus: 'paused'});
    harness.storage.load.mockImplementation(
      async loadedOwnerId => storedMessages.get(loadedOwnerId) ?? [],
    );
    harness.storage.save.mockImplementation(async (savedOwnerId, messages) => {
      storedMessages.set(savedOwnerId, messages);
    });

    await harness.outbox.start();
    harness.storage.save.mockRejectedValueOnce(new Error('storage failed'));
    await harness.outbox.removeConversation(conversationId, ownerId);
    harness.storage.save.mockImplementation(async (savedOwnerId, messages) => {
      storedMessages.set(savedOwnerId, messages);
    });
    await harness.outbox.setOwner(otherOwnerId);
    await harness.outbox.enqueue({content: 'Hi', conversationId, ownerId: otherOwnerId});
    await harness.outbox.setOwner(ownerId);

    expect(harness.outbox.snapshot()).toEqual([]);
    expect(storedMessages.get(ownerId)).toEqual([]);
  });

  it('retries a conversation removal when durable persistence fails', async () => {
    const harness = createHarness({
      initialStatus: 'paused',
      retryDelayMs: 1,
      storageMessages: [createOutgoingMessage({status: 'failed'})],
    });

    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    harness.storage.save.mockRejectedValueOnce(new Error('storage failed'));
    await harness.outbox.removeConversation(conversationId, ownerId);

    expect(harness.outbox.snapshot()).toEqual([]);
    expect(harness.storage.messages).toHaveLength(1);
    await waitFor(() => expect(harness.storage.messages).toEqual([]));
  });

  it('does not send a message removed before its sending transition is applied', async () => {
    const blockedSave = createDeferred<void>();
    const harness = createHarness({
      initialStatus: 'paused',
      storageMessages: [createOutgoingMessage()],
    });

    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    harness.storage.save.mockImplementationOnce(() => blockedSave.promise);
    void harness.outbox.removeConversation(otherConversationId, ownerId);
    await flushPromises();
    void harness.outbox.removeConversation(conversationId, ownerId);
    harness.emitStatus('closed');
    blockedSave.resolve();

    await waitFor(() => expect(harness.storage.messages).toEqual([]));
    await flushPromises();
    expect(harness.api.sendMessage).not.toHaveBeenCalled();
  });

  it('does not send a queued message removed while the drain is in progress', async () => {
    const firstSend = createDeferred<{message: Message}>();
    const harness = createHarness({
      initialStatus: 'closed',
      storageMessages: [
        createOutgoingMessage({conversationId: otherConversationId}),
        createOutgoingMessage({clientMessageId: secondClientMessageId}),
      ],
    });
    harness.api.sendMessage.mockImplementationOnce(() => firstSend.promise);

    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    await flushPromises();
    await harness.outbox.removeConversation(conversationId, ownerId);
    firstSend.resolve({message: createMessage({conversationId: otherConversationId})});
    await waitFor(() => expect(harness.outbox.snapshot()).toEqual([]));
    await flushPromises();

    expect(harness.api.sendMessage).toHaveBeenCalledTimes(1);
    expect(harness.api.sendMessage.mock.calls[0]?.[0]).toMatchObject({
      conversationId: otherConversationId,
    });
  });

  it('reschedules queued messages after retryable REST failures', async () => {
    const harness = createHarness({initialStatus: 'closed', retryDelayMs: 1});
    harness.api.sendMessage
      .mockRejectedValueOnce(
        new RestClientError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Try later',
          status: 500,
        }),
      )
      .mockResolvedValueOnce({message: createMessage()});

    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});

    await waitFor(() => expect(harness.api.sendMessage).toHaveBeenCalledTimes(2));
    expect(harness.outbox.snapshot()).toEqual([]);
  });

  it('aborts a pending REST send while offline and resumes when reconnecting', async () => {
    const harness = createHarness({initialStatus: 'closed'});
    harness.api.sendMessage
      .mockImplementationOnce((_message, signal) => pendingUntilAborted(signal))
      .mockResolvedValueOnce({message: createMessage()});

    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();

    expect(harness.api.sendMessage).toHaveBeenCalledTimes(1);
    expect(harness.outbox.snapshot()).toMatchObject([{status: 'sending'}]);

    harness.emitStatus('offline');

    await waitFor(() => expect(harness.outbox.snapshot()).toMatchObject([{status: 'queued'}]));

    harness.emitStatus('connecting');

    await waitFor(() => expect(harness.api.sendMessage).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(harness.outbox.snapshot()).toEqual([]));
  });

  it('times out a pending REST send and retries it with the same client id', async () => {
    jest.useFakeTimers();
    try {
      const harness = createHarness({
        initialStatus: 'closed',
        restRequestTimeoutMs: 100,
        retryDelayMs: 50,
      });
      harness.api.sendMessage
        .mockImplementationOnce((_message, signal) => pendingUntilAborted(signal))
        .mockResolvedValueOnce({message: createMessage()});

      await harness.outbox.start();
      await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
      await flushPromises();

      expect(harness.api.sendMessage).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(100);
      expect(harness.outbox.snapshot()).toMatchObject([{status: 'queued'}]);

      await jest.advanceTimersByTimeAsync(49);
      expect(harness.api.sendMessage).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);

      await waitFor(() => expect(harness.api.sendMessage).toHaveBeenCalledTimes(2));
      expect(harness.api.sendMessage.mock.calls[1]?.[0].clientMessageId).toBe(clientMessageId);
      await waitFor(() => expect(harness.outbox.snapshot()).toEqual([]));
    } finally {
      jest.useRealTimers();
    }
  });

  it('ignores a stale REST failure after restarting for the same owner', async () => {
    const staleRestSend = createDeferred<{message: Message}>();
    const currentRestSend = createDeferred<{message: Message}>();
    const harness = createHarness({initialStatus: 'closed'});
    harness.api.sendMessage
      .mockReturnValueOnce(staleRestSend.promise)
      .mockReturnValueOnce(currentRestSend.promise);

    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();
    expect(harness.outbox.snapshot()).toMatchObject([{status: 'sending'}]);

    harness.outbox.stop();
    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    await flushPromises();
    expect(harness.api.sendMessage).toHaveBeenCalledTimes(2);
    expect(harness.outbox.snapshot()).toMatchObject([{status: 'sending'}]);

    staleRestSend.reject(Object.assign(new Error('Aborted'), {name: 'AbortError'}));
    await flushPromises();

    expect(harness.outbox.snapshot()).toMatchObject([{status: 'sending'}]);

    currentRestSend.resolve({message: createMessage()});
    await waitFor(() => expect(harness.outbox.snapshot()).toEqual([]));
  });

  it('does not send a stale message after restarting for the same owner', async () => {
    const pendingSendingSave = createDeferred<void>();
    const harness = createHarness({
      initialStatus: 'closed',
      storageMessages: [createOutgoingMessage()],
    });
    harness.storage.save
      .mockImplementationOnce(async (savedOwnerId, messages) => {
        harness.storage.saveOwnerIds.push(savedOwnerId);
        harness.storage.messages = messages;
      })
      .mockImplementationOnce(() => pendingSendingSave.promise);

    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    await waitFor(() => expect(harness.storage.save).toHaveBeenCalledTimes(2));

    harness.outbox.stop();
    harness.storage.load.mockResolvedValueOnce([]);
    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);

    pendingSendingSave.resolve();
    await flushPromises();

    expect(harness.api.sendMessage).not.toHaveBeenCalled();
  });

  it('pauses retry drains while offline and resumes when reconnecting', async () => {
    jest.useFakeTimers();
    try {
      const harness = createHarness({initialStatus: 'closed', retryDelayMs: 100});
      harness.api.sendMessage
        .mockRejectedValueOnce(
          new RestClientError({
            code: 'INTERNAL_SERVER_ERROR',
            message: 'Try later',
            status: 500,
          }),
        )
        .mockResolvedValueOnce({message: createMessage()});

      await harness.outbox.start();
      await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
      await flushPromises();

      expect(harness.api.sendMessage).toHaveBeenCalledTimes(1);
      expect(harness.outbox.snapshot()).toMatchObject([{status: 'queued'}]);

      harness.emitStatus('offline');
      await jest.advanceTimersByTimeAsync(100);

      expect(harness.api.sendMessage).toHaveBeenCalledTimes(1);

      harness.emitStatus('connecting');

      await waitFor(() => expect(harness.api.sendMessage).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(harness.outbox.snapshot()).toEqual([]));
    } finally {
      jest.useRealTimers();
    }
  });

  it('backs off persistent retryable REST failures', async () => {
    jest.useFakeTimers();
    try {
      const harness = createHarness({
        initialStatus: 'closed',
        retryDelayMs: 100,
        retryMaxDelayMs: 250,
      });
      harness.api.sendMessage.mockRejectedValue(
        new RestClientError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Try later',
          status: 500,
        }),
      );

      await harness.outbox.start();
      await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
      await flushPromises();

      expect(harness.api.sendMessage).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(99);
      expect(harness.api.sendMessage).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(harness.api.sendMessage).toHaveBeenCalledTimes(2);

      await jest.advanceTimersByTimeAsync(199);
      expect(harness.api.sendMessage).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(1);
      expect(harness.api.sendMessage).toHaveBeenCalledTimes(3);

      await jest.advanceTimersByTimeAsync(249);
      expect(harness.api.sendMessage).toHaveBeenCalledTimes(3);
      await jest.advanceTimersByTimeAsync(1);
      expect(harness.api.sendMessage).toHaveBeenCalledTimes(4);

      harness.outbox.stop();
    } finally {
      jest.useRealTimers();
    }
  });

  it('rolls back status updates when durable persistence fails', async () => {
    const harness = createHarness({initialStatus: 'open'});

    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    harness.storage.save.mockImplementation(async (savedOwnerId, messages) => {
      if (messages.some(message => message.status === 'sending')) {
        throw new Error('storage unavailable');
      }

      harness.storage.saveOwnerIds.push(savedOwnerId);
      harness.storage.messages = messages;
    });
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();

    expect(harness.realtime.sendJson).not.toHaveBeenCalled();
    expect(harness.outbox.snapshot()).toMatchObject([{status: 'queued'}]);
  });

  it('reschedules a manual retry when the sending transition cannot be persisted', async () => {
    jest.useFakeTimers();
    try {
      const failedMessage = createOutgoingMessage({status: 'failed'});
      const harness = createHarness({
        initialStatus: 'closed',
        retryDelayMs: 1,
        storageMessages: [failedMessage],
      });

      await harness.outbox.start();
      await harness.outbox.setOwner(ownerId);
      let failedSendingSave = false;
      harness.storage.save.mockImplementation(async (savedOwnerId, messages) => {
        if (!failedSendingSave && messages.some(message => message.status === 'sending')) {
          failedSendingSave = true;
          throw new Error('storage unavailable');
        }

        harness.storage.saveOwnerIds.push(savedOwnerId);
        harness.storage.messages = messages;
      });

      await expect(harness.outbox.retry(clientMessageId)).resolves.toBeUndefined();
      await flushPromises();

      expect(harness.outbox.snapshot()).toMatchObject([{status: 'queued'}]);
      expect(harness.api.sendMessage).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(1);
      await waitFor(() => expect(harness.api.sendMessage).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(harness.outbox.snapshot()).toEqual([]));
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps REST failures actionable when failure persistence fails', async () => {
    const restSend = createDeferred<{message: Message}>();
    const harness = createHarness({initialStatus: 'closed'});
    harness.api.sendMessage.mockReturnValueOnce(restSend.promise);

    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();

    expect(harness.outbox.snapshot()).toMatchObject([{status: 'sending'}]);
    harness.storage.save.mockRejectedValueOnce(new Error('storage unavailable'));
    restSend.reject(
      new RestClientError({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Try later',
        status: 500,
      }),
    );
    await flushPromises();

    expect(harness.outbox.snapshot()).toMatchObject([{status: 'queued', lastError: 'Try later'}]);
  });

  it('retries confirmed message cleanup when durable persistence fails', async () => {
    jest.useFakeTimers();
    try {
      const queryClient = new QueryClient();
      const restSend = createDeferred<{message: Message}>();
      const harness = createHarness({initialStatus: 'closed', retryDelayMs: 100});
      harness.api.sendMessage.mockReturnValueOnce(restSend.promise);
      queryClient.setQueryData(messageHistoryQueryKey(conversationId), {
        pageParams: [null],
        pages: [{messages: [], nextCursor: null}],
      });

      await harness.outbox.start({queryClient});
      await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
      await flushPromises();

      expect(harness.api.sendMessage).toHaveBeenCalledTimes(1);
      expect(harness.outbox.snapshot()).toMatchObject([{status: 'sending'}]);
      harness.storage.save.mockRejectedValueOnce(new Error('storage unavailable'));

      restSend.resolve({message: createMessage()});
      await flushPromises();

      expect(harness.api.sendMessage).toHaveBeenCalledTimes(1);
      expect(harness.outbox.snapshot()).toMatchObject([{status: 'sending', lastError: undefined}]);
      expect(queryClient.getQueryData(messageHistoryQueryKey(conversationId))).toMatchObject({
        pages: [{messages: [expect.objectContaining({clientMessageId})]}],
      });

      harness.emitStatus('closed');
      harness.emitStatus('open');
      await flushPromises();

      expect(harness.api.sendMessage).toHaveBeenCalledTimes(1);
      expect(harness.realtime.sendJson).not.toHaveBeenCalled();
      expect(harness.outbox.snapshot()).toMatchObject([{status: 'sending'}]);

      await jest.advanceTimersByTimeAsync(100);
      expect(harness.outbox.snapshot()).toEqual([]);

      queryClient.clear();
      harness.outbox.stop();
    } finally {
      jest.useRealTimers();
    }
  });

  it('adds a confirmed message to the first cached history page', async () => {
    const queryClient = new QueryClient();
    const harness = createHarness({initialStatus: 'closed'});
    queryClient.setQueryData(messageHistoryQueryKey(conversationId), {
      pageParams: [null],
      pages: [{messages: [], nextCursor: null}],
    });

    await harness.outbox.start({queryClient});
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();

    await waitFor(() =>
      expect(queryClient.getQueryData(messageHistoryQueryKey(conversationId))).toMatchObject({
        pages: [{messages: [expect.objectContaining({clientMessageId})]}],
      }),
    );
    queryClient.clear();
  });

  it('keeps a confirmed message when a cached history refetch is in flight', async () => {
    const queryClient = new QueryClient();
    const queryKey = messageHistoryQueryKey(conversationId);
    const harness = createHarness({initialStatus: 'closed'});
    let refetchWasAborted = false;
    const fetchHistory = jest.fn(
      ({signal}: {signal: AbortSignal}) =>
        new Promise<MessagesPage>((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              refetchWasAborted = true;
              reject(Object.assign(new Error('Aborted'), {name: 'AbortError'}));
            },
            {once: true},
          );
        }),
    );
    queryClient.setQueryData(queryKey, {
      pageParams: [null],
      pages: [{messages: [], nextCursor: null}],
    });
    const observer = new InfiniteQueryObserver<
      MessagesPage,
      Error,
      InfiniteData<MessagesPage>,
      ReturnType<typeof messageHistoryQueryKey>,
      MessageCursor | null
    >(queryClient, {
      getNextPageParam: lastPage => lastPage.nextCursor,
      initialPageParam: null,
      queryFn: ({signal}) => fetchHistory({signal}),
      queryKey,
    });
    const unsubscribe = observer.subscribe(() => undefined);

    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(1));
    await harness.outbox.start({queryClient});
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});

    await waitFor(() => expect(refetchWasAborted).toBe(true));
    await waitFor(() =>
      expect(queryClient.getQueryData(queryKey)).toMatchObject({
        pages: [{messages: [expect.objectContaining({clientMessageId})]}],
      }),
    );
    unsubscribe();
    queryClient.clear();
  });

  it('refetches message history when confirmation arrives during the initial fetch', async () => {
    const queryClient = new QueryClient();
    const harness = createHarness({initialStatus: 'closed'});
    const fetchHistory = jest
      .fn<Promise<MessagesPage>, [{signal: AbortSignal}]>()
      .mockImplementationOnce(
        ({signal}) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener(
              'abort',
              () => reject(Object.assign(new Error('Aborted'), {name: 'AbortError'})),
              {once: true},
            );
          }),
      )
      .mockResolvedValueOnce({messages: [createMessage()], nextCursor: null});
    const observer = new InfiniteQueryObserver<
      MessagesPage,
      Error,
      InfiniteData<MessagesPage>,
      ReturnType<typeof messageHistoryQueryKey>,
      MessageCursor | null
    >(queryClient, {
      getNextPageParam: lastPage => lastPage.nextCursor,
      initialPageParam: null,
      queryFn: ({signal}) => fetchHistory({signal}),
      queryKey: messageHistoryQueryKey(conversationId),
    });
    const unsubscribe = observer.subscribe(() => undefined);

    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(1));

    await harness.outbox.start({queryClient});
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});

    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(queryClient.getQueryData(messageHistoryQueryKey(conversationId))).toMatchObject({
        pages: [{messages: [expect.objectContaining({clientMessageId})]}],
      }),
    );
    unsubscribe();
    queryClient.clear();
  });

  it('keeps persisted messages scoped to the active owner', async () => {
    const harness = createHarness({initialStatus: 'closed'});

    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();

    expect(harness.storage.loadOwnerIds).toEqual([ownerId]);
    expect(harness.storage.saveOwnerIds).toContain(ownerId);
  });

  it('drains unconfirmed realtime sends through REST when the connection closes', async () => {
    const harness = createHarness({initialStatus: 'open'});

    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();

    expect(harness.outbox.snapshot()).toMatchObject([{status: 'sending'}]);

    harness.emitStatus('closed');

    await waitFor(() =>
      expect(harness.api.sendMessage).toHaveBeenCalledWith(
        {clientMessageId, content: 'Hello', conversationId},
        expect.anything(),
      ),
    );
    await waitFor(() => expect(harness.outbox.snapshot()).toEqual([]));
  });

  it('keeps close-path requeues actionable when durable persistence fails', async () => {
    const harness = createHarness({initialStatus: 'open'});

    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();

    harness.storage.save.mockRejectedValueOnce(new Error('storage unavailable'));
    harness.emitStatus('closed');

    await waitFor(() =>
      expect(harness.api.sendMessage).toHaveBeenCalledWith(
        {clientMessageId, content: 'Hello', conversationId},
        expect.anything(),
      ),
    );
    await waitFor(() => expect(harness.outbox.snapshot()).toEqual([]));
  });

  it('falls back to REST when an accepted realtime send is not confirmed in time', async () => {
    jest.useFakeTimers();
    try {
      const harness = createHarness({
        initialStatus: 'open',
        websocketConfirmationTimeoutMs: 1000,
      });

      await harness.outbox.start();
      await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
      await flushPromises();

      expect(harness.realtime.sendJson).toHaveBeenCalledTimes(1);
      expect(harness.api.sendMessage).not.toHaveBeenCalled();
      expect(harness.outbox.snapshot()).toMatchObject([{status: 'sending'}]);

      await jest.advanceTimersByTimeAsync(1000);
      await flushPromises();

      expect(harness.api.sendMessage).toHaveBeenCalledWith(
        {clientMessageId, content: 'Hello', conversationId},
        expect.anything(),
      );
      expect(harness.realtime.sendJson).toHaveBeenCalledTimes(1);
      expect(harness.outbox.snapshot()).toEqual([]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps timed out realtime sends actionable when timeout requeue persistence fails', async () => {
    jest.useFakeTimers();
    try {
      const harness = createHarness({
        initialStatus: 'open',
        websocketConfirmationTimeoutMs: 1000,
      });

      await harness.outbox.start();
      await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
      await flushPromises();

      harness.storage.save.mockRejectedValueOnce(new Error('storage unavailable'));
      await jest.advanceTimersByTimeAsync(1000);
      await flushPromises();

      expect(harness.api.sendMessage).toHaveBeenCalledWith(
        {clientMessageId, content: 'Hello', conversationId},
        expect.anything(),
      );
      expect(harness.outbox.snapshot()).toEqual([]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not drain requeued realtime sends through REST while offline', async () => {
    const harness = createHarness({initialStatus: 'open'});

    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();

    harness.emitStatus('offline');

    await waitFor(() => expect(harness.outbox.snapshot()).toMatchObject([{status: 'queued'}]));
    expect(harness.api.sendMessage).not.toHaveBeenCalled();
  });

  it('keeps newly enqueued messages queued while offline', async () => {
    const harness = createHarness({initialStatus: 'offline'});

    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();

    expect(harness.realtime.sendJson).not.toHaveBeenCalled();
    expect(harness.api.sendMessage).not.toHaveBeenCalled();
    expect(harness.outbox.snapshot()).toMatchObject([{status: 'queued'}]);

    harness.emitStatus('connecting');

    await waitFor(() => expect(harness.api.sendMessage).toHaveBeenCalledTimes(1));
    expect(harness.outbox.snapshot()).toEqual([]);
  });

  it('drains previously requeued sends through REST when WebSocket reconnection is attempted', async () => {
    const harness = createHarness({initialStatus: 'open'});

    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();

    harness.emitStatus('offline');
    await waitFor(() => expect(harness.outbox.snapshot()).toMatchObject([{status: 'queued'}]));
    expect(harness.api.sendMessage).not.toHaveBeenCalled();

    harness.emitStatus('connecting');

    await waitFor(() =>
      expect(harness.api.sendMessage).toHaveBeenCalledWith(
        {clientMessageId, content: 'Hello', conversationId},
        expect.anything(),
      ),
    );
    await waitFor(() => expect(harness.outbox.snapshot()).toEqual([]));
  });

  it('drains after a close-path requeue completes during a fast reconnect', async () => {
    const harness = createHarness({initialStatus: 'open'});

    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'Hello', conversationId, ownerId});
    await flushPromises();

    expect(harness.outbox.snapshot()).toMatchObject([{status: 'sending'}]);
    harness.emitStatus('closed');
    harness.emitStatus('open');
    await flushPromises();

    await waitFor(() => expect(harness.realtime.sendJson).toHaveBeenCalledTimes(2));
  });

  it('runs another drain when a message is enqueued during an active REST fallback', async () => {
    const firstRestSend = createDeferred<{message: Message}>();
    const harness = createHarness({initialStatus: 'closed'});
    harness.api.sendMessage.mockReturnValueOnce(firstRestSend.promise);

    await harness.outbox.start();
    await harness.outbox.enqueue({content: 'First', conversationId, ownerId});
    const secondMessagePromise = harness.outbox.enqueue({
      content: 'Second',
      conversationId,
      ownerId,
    });

    await flushPromises();
    expect(harness.api.sendMessage).toHaveBeenCalledTimes(1);

    firstRestSend.resolve({message: createMessage({content: 'First'})});
    await secondMessagePromise;
    await flushPromises();

    await waitFor(() => expect(harness.api.sendMessage).toHaveBeenCalledTimes(2));
    expect(harness.api.sendMessage).toHaveBeenLastCalledWith(
      {clientMessageId: secondClientMessageId, content: 'Second', conversationId},
      expect.anything(),
    );
  });

  it('serializes enqueue behind initial owner hydration', async () => {
    const storedMessage = createOutgoingMessage({
      clientMessageId: secondClientMessageId,
      content: 'Stored',
    });
    const load = createDeferred<OutgoingMessage[]>();
    const restSend = createDeferred<{message: Message}>();
    const harness = createHarness({initialStatus: 'closed'});
    harness.storage.load.mockReturnValueOnce(load.promise);
    harness.api.sendMessage.mockReturnValueOnce(restSend.promise);

    await harness.outbox.start();
    const setOwnerPromise = harness.outbox.setOwner(ownerId);
    const enqueuePromise = harness.outbox.enqueue({content: 'New', conversationId, ownerId});

    load.resolve([storedMessage]);
    await setOwnerPromise;
    await enqueuePromise;
    await flushPromises();

    await waitFor(() =>
      expect(harness.storage.messages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({content: 'Stored'}),
          expect.objectContaining({content: 'New'}),
        ]),
      ),
    );
  });

  it('discards a pending hydration after stop', async () => {
    const load = createDeferred<OutgoingMessage[]>();
    const harness = createHarness({initialStatus: 'closed'});
    harness.storage.load.mockReturnValueOnce(load.promise);

    await harness.outbox.start();
    const setOwnerPromise = harness.outbox.setOwner(ownerId);
    harness.outbox.stop();

    load.resolve([createOutgoingMessage()]);
    await setOwnerPromise;
    await flushPromises();

    expect(harness.outbox.snapshot()).toEqual([]);
    expect(harness.api.sendMessage).not.toHaveBeenCalled();
  });

  it('rolls back failed hydration so the same owner can retry', async () => {
    const storedMessage = createOutgoingMessage({status: 'failed'});
    const harness = createHarness({initialStatus: 'closed', storageMessages: [storedMessage]});
    harness.storage.save.mockRejectedValueOnce(new Error('storage unavailable'));

    await harness.outbox.start();
    await expect(harness.outbox.setOwner(ownerId)).rejects.toThrow('storage unavailable');
    expect(harness.outbox.snapshot()).toEqual([]);

    await harness.outbox.setOwner(ownerId);

    expect(harness.storage.load).toHaveBeenCalledTimes(2);
    expect(harness.outbox.snapshot()).toEqual([storedMessage]);
  });

  it('discards a pending hydration after restart creates a new lifecycle', async () => {
    const load = createDeferred<OutgoingMessage[]>();
    const harness = createHarness({initialStatus: 'closed'});
    harness.storage.load.mockReturnValueOnce(load.promise);

    await harness.outbox.start();
    const staleSetOwnerPromise = harness.outbox.setOwner(ownerId);
    await waitFor(() => expect(harness.storage.load).toHaveBeenCalledTimes(1));
    harness.outbox.stop();
    await harness.outbox.start();

    load.resolve([createOutgoingMessage()]);
    await staleSetOwnerPromise;
    await flushPromises();

    expect(harness.outbox.snapshot()).toEqual([]);
    expect(harness.api.sendMessage).not.toHaveBeenCalled();
  });

  it('does not let stale hydration block owner hydration after restart', async () => {
    const staleLoad = createDeferred<OutgoingMessage[]>();
    const freshMessage = createOutgoingMessage({content: 'Fresh', status: 'failed'});
    const harness = createHarness({initialStatus: 'open'});
    harness.storage.load
      .mockReturnValueOnce(staleLoad.promise)
      .mockResolvedValueOnce([freshMessage]);

    await harness.outbox.start();
    const staleSetOwnerPromise = harness.outbox.setOwner(ownerId);
    await waitFor(() => expect(harness.storage.load).toHaveBeenCalledTimes(1));
    harness.outbox.stop();
    await harness.outbox.start();
    const freshSetOwnerPromise = harness.outbox.setOwner(ownerId);

    await waitFor(() => expect(harness.storage.load).toHaveBeenCalledTimes(2));
    expect(harness.outbox.snapshot()).toEqual([freshMessage]);

    staleLoad.resolve([createOutgoingMessage({content: 'Stale'})]);
    await staleSetOwnerPromise;
    await freshSetOwnerPromise;
    await flushPromises();

    expect(harness.outbox.snapshot()).toEqual([freshMessage]);
  });

  it('discards a queued status mutation after restart', async () => {
    const pendingSave = createDeferred<void>();
    const freshMessage = createOutgoingMessage({
      clientMessageId: secondClientMessageId,
      content: 'Fresh',
      status: 'sending',
    });
    const harness = createHarness({initialStatus: 'open'});

    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    harness.storage.save.mockImplementationOnce(() => pendingSave.promise);

    const enqueuePromise = harness.outbox.enqueue({content: 'Old', conversationId, ownerId});
    await waitFor(() => expect(harness.storage.save).toHaveBeenCalledTimes(2));
    harness.emitStatus('closed');
    harness.outbox.stop();

    harness.storage.load.mockResolvedValueOnce([freshMessage]);
    await harness.outbox.start();
    await harness.outbox.setOwner(ownerId);
    const freshSnapshot = harness.outbox.snapshot();
    expect(freshSnapshot).toMatchObject([{content: 'Fresh', status: 'sending'}]);

    pendingSave.resolve();
    await enqueuePromise;
    await flushPromises();

    expect(harness.outbox.snapshot()).toEqual(freshSnapshot);
  });
});
