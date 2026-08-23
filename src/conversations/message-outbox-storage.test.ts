import {MessageOutboxStorage, type OutgoingMessage} from './message-outbox-storage';

const ownerId = '45b87159-58fb-420c-87e1-8343f702c9dc';
const storageKey = `chatski:message-outbox:v1:${ownerId}`;

function createStorage(initialValue: string | null = null) {
  let value = initialValue;

  return {
    getItem: jest.fn(async () => value),
    removeItem: jest.fn(async () => {
      value = null;
    }),
    setItem: jest.fn(async (_key: string, nextValue: string) => {
      value = nextValue;
    }),
  };
}

function createMessage(overrides: Partial<OutgoingMessage> = {}): OutgoingMessage {
  return {
    attemptCount: 0,
    clientMessageId: '066fd745-b52c-4220-a496-7851cbdf5043',
    content: 'Hello',
    conversationId: '9160fc10-55dc-4e55-a6f9-dbd1cf1673d7',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ownerId,
    status: 'queued',
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('MessageOutboxStorage', () => {
  it('round-trips durable messages through AsyncStorage-compatible JSON', async () => {
    const keyValueStorage = createStorage();
    const storage = new MessageOutboxStorage(keyValueStorage);
    const message = createMessage();

    await storage.save(ownerId, [message]);

    expect(keyValueStorage.setItem).toHaveBeenCalledWith(
      storageKey,
      JSON.stringify([
        {
          ...message,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ]),
    );

    const serializedMessages = keyValueStorage.setItem.mock.calls[0]?.[1] ?? null;

    await expect(
      new MessageOutboxStorage(createStorage(serializedMessages)).load(ownerId),
    ).resolves.toEqual([message]);
  });

  it('clears invalid stored payloads instead of crashing bootstrap', async () => {
    const keyValueStorage = createStorage('{"broken":true}');
    const storage = new MessageOutboxStorage(keyValueStorage);

    await expect(storage.load(ownerId)).resolves.toEqual([]);
    expect(keyValueStorage.removeItem).toHaveBeenCalledWith(storageKey);
  });

  it('removes the storage key when the outbox becomes empty', async () => {
    const keyValueStorage = createStorage();
    const storage = new MessageOutboxStorage(keyValueStorage);

    await storage.save(ownerId, []);

    expect(keyValueStorage.removeItem).toHaveBeenCalledWith(storageKey);
  });
});
