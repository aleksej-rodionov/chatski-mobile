import {
  apiErrorSchema,
  conversationSchema,
  messageCursorSchema,
  messageSchema,
  messagesPageSchema,
  userSchema,
} from './index';

const userId = '2aabf02b-10ea-4e62-bef0-9bcb6123c652';
const conversationId = '153b9f33-3ca3-4924-a123-67ab6e94ce96';
const messageId = 'b27f03b8-85c7-4684-b10b-df8f8404425e';
const clientMessageId = '066fd745-b52c-4220-a496-7851cbdf5043';
const timestamp = '2026-07-26T10:00:00.000Z';

describe('domain contracts', () => {
  it('parses a public user and converts timestamps to dates', () => {
    const user = userSchema.parse({
      id: userId,
      email: 'user@example.com',
      username: 'chatski_user',
      emailVerified: true,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    expect(user.createdAt).toEqual(new Date(timestamp));
    expect(user.updatedAt).toEqual(new Date(timestamp));
  });

  it('parses a conversation and its participants', () => {
    const conversation = conversationSchema.parse({
      id: conversationId,
      creatorId: userId,
      type: 'GROUP',
      unreadCount: 2,
      creator: {id: userId, username: 'creator'},
      participants: [{id: userId, username: 'creator', joinedAt: timestamp}],
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    expect(conversation.participants[0]?.joinedAt).toEqual(new Date(timestamp));
    expect(conversation.type).toBe('GROUP');
  });

  it('parses active and deleted messages', () => {
    const baseMessage = {
      id: messageId,
      clientMessageId,
      conversationId,
      senderId: userId,
      sender: {id: userId, username: 'sender'},
      content: 'Hello',
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    expect(messageSchema.parse({...baseMessage, deletedAt: null}).deletedAt).toBeNull();
    expect(messageSchema.parse({...baseMessage, deletedAt: timestamp}).deletedAt).toEqual(
      new Date(timestamp),
    );
  });

  it('requires both fields of a message cursor', () => {
    expect(
      messageCursorSchema.parse({
        beforeCreatedAt: timestamp,
        beforeId: messageId,
      }),
    ).toEqual({
      beforeCreatedAt: new Date(timestamp),
      beforeId: messageId,
    });

    expect(() => messageCursorSchema.parse({beforeCreatedAt: timestamp})).toThrow();
  });

  it('parses a nullable cursor in a messages page', () => {
    expect(messagesPageSchema.parse({messages: [], nextCursor: null})).toEqual({
      messages: [],
      nextCursor: null,
    });
  });

  it('parses the API error envelope', () => {
    const result = apiErrorSchema.parse({
      error: {
        code: 'NOT_FOUND',
        message: 'Conversation not found',
        requestId: 'request-1',
      },
    });

    expect(result.error.code).toBe('NOT_FOUND');
  });

  it('rejects values that do not match backend contracts', () => {
    expect(() =>
      userSchema.parse({
        id: 'not-a-uuid',
        email: 'not-an-email',
        username: 'user',
        emailVerified: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      }),
    ).toThrow();

    expect(() =>
      conversationSchema.parse({
        id: conversationId,
        creatorId: userId,
        type: 'CHANNEL',
        unreadCount: -1,
        creator: {id: userId, username: 'creator'},
        participants: [],
        createdAt: timestamp,
        updatedAt: timestamp,
      }),
    ).toThrow();
  });
});
