import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import type {PropsWithChildren} from 'react';
import {AppState} from 'react-native';

import type {Conversation, Message, MessageCursor} from '@/domain';
import {usersApi} from '@/users';

import {conversationsQueryKey, messageHistoryQueryKey} from '../conversation-queries';
import {conversationsApi} from '../conversations-api';
import type {OutgoingMessage} from '../message-outbox-storage';
import {useConversationOutbox} from '../use-message-outbox';
import {MessageHistoryScreen} from './message-history';

const mockIsFocused = jest.fn(() => true);
const mockReplace = jest.fn();

jest.mock('expo-router', () => ({
  useIsFocused: () => mockIsFocused(),
  useRouter: () => ({replace: mockReplace}),
}));

jest.mock('../use-message-outbox', () => ({
  useConversationOutbox: jest.fn(),
}));

const conversationId = '9160fc10-55dc-4e55-a6f9-dbd1cf1673d7';
const sender = {id: '45b87159-58fb-420c-87e1-8343f702c9dc', username: 'alice'};
const participant = {id: 'cd17e248-6fd9-417b-a3a0-79cfdd0882c5', username: 'bob'};
const cursor: MessageCursor = {
  beforeCreatedAt: new Date('2026-01-01T00:00:00.000Z'),
  beforeId: '1df57c3f-4382-45c8-811b-49090a2c409b',
};

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {gcTime: Number.POSITIVE_INFINITY, retry: false},
    },
  });
}

function wrapper({children}: PropsWithChildren) {
  const client = createQueryClient();
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function createMessage(overrides: Partial<Message> = {}): Message {
  return {
    clientMessageId: '066fd745-b52c-4220-a496-7851cbdf5043',
    content: 'Hello there',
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

function createConversation(overrides: Partial<Conversation> = {}): Conversation {
  const createdAt = new Date('2026-01-01T00:00:00.000Z');

  return {
    createdAt,
    creator: sender,
    creatorId: sender.id,
    id: conversationId,
    participants: [
      {...sender, joinedAt: createdAt},
      {...participant, joinedAt: createdAt},
    ],
    type: 'DIRECT',
    unreadCount: 2,
    updatedAt: createdAt,
    ...overrides,
  };
}

function createOutgoingMessage(overrides: Partial<OutgoingMessage> = {}): OutgoingMessage {
  return {
    attemptCount: 0,
    clientMessageId: '066fd745-b52c-4220-a496-7851cbdf5043',
    content: 'Hello there',
    conversationId,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ownerId: sender.id,
    status: 'queued',
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('<MessageHistoryScreen />', () => {
  beforeEach(() => {
    mockIsFocused.mockReturnValue(true);
    mockReplace.mockReset();
    jest.spyOn(usersApi, 'getCurrent').mockResolvedValue({
      user: {
        ...sender,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        email: 'alice@example.com',
        emailVerified: true,
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    });
    jest.spyOn(conversationsApi, 'markRead').mockResolvedValue(undefined);
    jest.spyOn(conversationsApi, 'get').mockResolvedValue({conversation: createConversation()});
    jest.mocked(useConversationOutbox).mockReturnValue({
      messages: [],
      suspendConversationMessages: jest.fn(() => jest.fn()),
      removeConversationMessages: jest.fn().mockResolvedValue(undefined),
      retryMessage: jest.fn(),
      sendMessage: jest.fn(),
    });
  });

  it('renders active and deleted messages distinctly', async () => {
    jest.spyOn(conversationsApi, 'listMessages').mockResolvedValue({
      messages: [
        createMessage(),
        createMessage({
          content: 'Original content',
          deletedAt: new Date('2026-01-01T00:01:00.000Z'),
          id: '31fb6423-6d32-4ccb-bd59-558f8b024ebe',
        }),
      ],
      nextCursor: null,
    });

    await render(<MessageHistoryScreen conversationId={conversationId} />, {wrapper});

    expect(await screen.findByText('Hello there')).toBeOnTheScreen();
    expect(screen.getByText('This message was deleted.')).toBeOnTheScreen();
    expect(screen.queryByText('Original content')).not.toBeOnTheScreen();
  });

  it('marks the opened conversation as read and clears cached unread count optimistically', async () => {
    const client = createQueryClient();
    client.setQueryData(conversationsQueryKey, {
      conversations: [
        createConversation(),
        createConversation({id: '526d2c2a-f863-4f57-b840-8041a1ca9f7d'}),
      ],
    });
    jest.spyOn(conversationsApi, 'listMessages').mockResolvedValue({
      messages: [createMessage()],
      nextCursor: null,
    });
    const markRead = jest.spyOn(conversationsApi, 'markRead').mockResolvedValue(undefined);

    await render(<MessageHistoryScreen conversationId={conversationId} />, {
      wrapper: ({children}: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    await waitFor(() => expect(markRead).toHaveBeenCalledWith(conversationId));
    expect(client.getQueryData<{conversations: Conversation[]}>(conversationsQueryKey)).toEqual({
      conversations: [
        createConversation({unreadCount: 0}),
        createConversation({id: '526d2c2a-f863-4f57-b840-8041a1ca9f7d'}),
      ],
    });
    client.clear();
  });

  it('retries a failed read marker after the history is refetched', async () => {
    const client = createQueryClient();
    jest.spyOn(conversationsApi, 'listMessages').mockResolvedValue({
      messages: [createMessage()],
      nextCursor: null,
    });
    const markRead = jest
      .spyOn(conversationsApi, 'markRead')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined);

    await render(<MessageHistoryScreen conversationId={conversationId} />, {
      wrapper: ({children}: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    await waitFor(() => expect(markRead).toHaveBeenCalledTimes(1));
    await act(() => client.refetchQueries({queryKey: ['conversations', conversationId]}));

    await waitFor(() => expect(markRead).toHaveBeenCalledTimes(2));
    client.clear();
  });

  it('restores the cached unread count when marking read fails', async () => {
    const client = createQueryClient();
    client.setQueryData(conversationsQueryKey, {
      conversations: [createConversation({unreadCount: 3})],
    });
    jest.spyOn(conversationsApi, 'list').mockRejectedValue(new Error('offline'));
    jest.spyOn(conversationsApi, 'listMessages').mockResolvedValue({
      messages: [createMessage()],
      nextCursor: null,
    });
    const markRead = jest
      .spyOn(conversationsApi, 'markRead')
      .mockRejectedValue(new Error('offline'));

    await render(<MessageHistoryScreen conversationId={conversationId} />, {
      wrapper: ({children}: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    await waitFor(() => expect(markRead).toHaveBeenCalled());
    await waitFor(() =>
      expect(client.getQueryData<{conversations: Conversation[]}>(conversationsQueryKey)).toEqual({
        conversations: [createConversation({unreadCount: 3})],
      }),
    );
    client.clear();
  });

  it('keeps an unread count refreshed while marking read was pending', async () => {
    const client = createQueryClient();
    client.setQueryData(conversationsQueryKey, {
      conversations: [createConversation({unreadCount: 3})],
    });
    jest.spyOn(conversationsApi, 'list').mockRejectedValue(new Error('offline'));
    jest.spyOn(conversationsApi, 'listMessages').mockResolvedValue({
      messages: [createMessage()],
      nextCursor: null,
    });
    const markRead = jest.spyOn(conversationsApi, 'markRead').mockImplementation(async () => {
      client.setQueryData(conversationsQueryKey, {
        conversations: [createConversation({unreadCount: 5})],
      });
      throw new Error('offline');
    });

    await render(<MessageHistoryScreen conversationId={conversationId} />, {
      wrapper: ({children}: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    await waitFor(() => expect(markRead).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        client
          .getMutationCache()
          .getAll()
          .every(m => m.state.status !== 'pending'),
      ).toBe(true),
    );
    expect(client.getQueryData<{conversations: Conversation[]}>(conversationsQueryKey)).toEqual({
      conversations: [createConversation({unreadCount: 5})],
    });
    client.clear();
  });

  it('does not mark messages read while the screen is not focused', async () => {
    mockIsFocused.mockReturnValue(false);
    jest.spyOn(conversationsApi, 'listMessages').mockResolvedValue({
      messages: [createMessage()],
      nextCursor: null,
    });
    const markRead = jest.spyOn(conversationsApi, 'markRead').mockResolvedValue(undefined);

    await render(<MessageHistoryScreen conversationId={conversationId} />, {wrapper});

    expect(await screen.findByText('Hello there')).toBeOnTheScreen();
    expect(markRead).not.toHaveBeenCalled();
  });

  it('does not mark messages read when the history fails to load', async () => {
    jest.spyOn(conversationsApi, 'listMessages').mockRejectedValue(new Error('offline'));
    const markRead = jest.spyOn(conversationsApi, 'markRead').mockResolvedValue(undefined);

    await render(<MessageHistoryScreen conversationId={conversationId} />, {wrapper});

    expect(await screen.findByText('Could not load messages.')).toBeOnTheScreen();
    expect(markRead).not.toHaveBeenCalled();
  });

  it('does not mark cached history read until it is refetched on open', async () => {
    const client = createQueryClient();
    client.setQueryData(messageHistoryQueryKey(conversationId), {
      pageParams: [null],
      pages: [{messages: [createMessage()], nextCursor: null}],
    });
    jest.spyOn(conversationsApi, 'listMessages').mockReturnValue(new Promise(() => {}));
    const markRead = jest.spyOn(conversationsApi, 'markRead').mockResolvedValue(undefined);

    await render(<MessageHistoryScreen conversationId={conversationId} />, {
      wrapper: ({children}: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    expect(await screen.findByText('Hello there')).toBeOnTheScreen();
    expect(markRead).not.toHaveBeenCalled();
    client.clear();
  });

  it('does not mark messages read while the app is in the background', async () => {
    const mutableAppState = AppState as {currentState: unknown};
    const originalCurrentState = mutableAppState.currentState;
    mutableAppState.currentState = 'background';
    try {
      jest.spyOn(conversationsApi, 'listMessages').mockResolvedValue({
        messages: [createMessage()],
        nextCursor: null,
      });
      const markRead = jest.spyOn(conversationsApi, 'markRead').mockResolvedValue(undefined);

      await render(<MessageHistoryScreen conversationId={conversationId} />, {wrapper});

      expect(await screen.findByText('Hello there')).toBeOnTheScreen();
      expect(markRead).not.toHaveBeenCalled();
    } finally {
      mutableAppState.currentState = originalCurrentState;
    }
  });

  it('loads older messages with the next cursor and places them above newer messages', async () => {
    const listMessages = jest
      .spyOn(conversationsApi, 'listMessages')
      .mockResolvedValueOnce({
        messages: [createMessage()],
        nextCursor: cursor,
      })
      .mockResolvedValueOnce({
        messages: [
          createMessage({
            content: 'Older message',
            createdAt: new Date('2025-12-31T23:59:00.000Z'),
            id: '47dd4145-4d08-4a02-8a0d-3517cfde2727',
          }),
        ],
        nextCursor: null,
      });

    await render(<MessageHistoryScreen conversationId={conversationId} />, {wrapper});
    await fireEvent.press(await screen.findByRole('button', {name: 'Load older messages'}));

    await waitFor(() =>
      expect(listMessages).toHaveBeenLastCalledWith(
        conversationId,
        cursor,
        expect.any(AbortSignal),
      ),
    );
    expect(await screen.findByText('Older message')).toBeOnTheScreen();
    expect(screen.getAllByText(/message|Hello there/).map(node => node.props.children)).toEqual([
      'Older message',
      'Hello there',
    ]);
  });

  it('normalizes newest-first messages within a page into history order', async () => {
    jest.spyOn(conversationsApi, 'listMessages').mockResolvedValue({
      messages: [
        createMessage({
          content: 'Newest message',
          createdAt: new Date('2026-01-01T00:02:00.000Z'),
          id: '47dd4145-4d08-4a02-8a0d-3517cfde2727',
        }),
        createMessage({
          content: 'Oldest message',
          createdAt: new Date('2026-01-01T00:01:00.000Z'),
          id: '31fb6423-6d32-4ccb-bd59-558f8b024ebe',
        }),
      ],
      nextCursor: null,
    });

    await render(<MessageHistoryScreen conversationId={conversationId} />, {wrapper});

    await screen.findByText('Oldest message');
    expect(screen.getAllByText(/message/).map(node => node.props.children)).toEqual([
      'Oldest message',
      'Newest message',
    ]);
  });

  it('shows an empty state', async () => {
    jest.spyOn(conversationsApi, 'listMessages').mockResolvedValue({
      messages: [],
      nextCursor: null,
    });

    await render(<MessageHistoryScreen conversationId={conversationId} />, {wrapper});

    expect(await screen.findByText('No messages yet.')).toBeOnTheScreen();
  });

  it('enqueues a trimmed optimistic message from the composer', async () => {
    jest.spyOn(conversationsApi, 'listMessages').mockResolvedValue({
      messages: [],
      nextCursor: null,
    });
    const sendMessage = jest.fn().mockResolvedValue(createOutgoingMessage());
    jest.mocked(useConversationOutbox).mockReturnValue({
      messages: [],
      suspendConversationMessages: jest.fn(() => jest.fn()),
      removeConversationMessages: jest.fn().mockResolvedValue(undefined),
      retryMessage: jest.fn(),
      sendMessage,
    });

    await render(<MessageHistoryScreen conversationId={conversationId} />, {wrapper});
    await screen.findByText('No messages yet.');
    fireEvent.changeText(await screen.findByLabelText('Message'), '  Hi there  ');
    await waitFor(() =>
      expect(screen.getByRole('button', {name: 'Send'}).props.accessibilityState?.disabled).toBe(
        false,
      ),
    );
    await act(async () => {
      fireEvent.press(screen.getByRole('button', {name: 'Send'}));
    });

    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith('Hi there'));
    await waitFor(() => expect(screen.getByDisplayValue('')).toBeOnTheScreen());
  });

  it('ignores duplicate send presses while enqueue is pending', async () => {
    jest.spyOn(conversationsApi, 'listMessages').mockResolvedValue({
      messages: [],
      nextCursor: null,
    });
    const sendMessage = jest.fn(() => {
      fireEvent.press(screen.getByRole('button', {name: 'Send'}));
      return Promise.resolve(createOutgoingMessage());
    });
    jest.mocked(useConversationOutbox).mockReturnValue({
      messages: [],
      suspendConversationMessages: jest.fn(() => jest.fn()),
      removeConversationMessages: jest.fn().mockResolvedValue(undefined),
      retryMessage: jest.fn(),
      sendMessage,
    });

    await render(<MessageHistoryScreen conversationId={conversationId} />, {wrapper});
    await screen.findByText('No messages yet.');
    fireEvent.changeText(await screen.findByLabelText('Message'), 'Hi there');
    await waitFor(() =>
      expect(screen.getByRole('button', {name: 'Send'}).props.accessibilityState?.disabled).toBe(
        false,
      ),
    );
    await act(async () => {
      fireEvent.press(screen.getByRole('button', {name: 'Send'}));
    });

    expect(sendMessage).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByDisplayValue('')).toBeOnTheScreen());
  });

  it('preserves draft edits made while enqueue is pending', async () => {
    jest.spyOn(conversationsApi, 'listMessages').mockResolvedValue({
      messages: [],
      nextCursor: null,
    });
    const sendMessage = jest.fn(() => {
      fireEvent.changeText(screen.getByLabelText('Message'), 'Second');
      return Promise.resolve(createOutgoingMessage());
    });
    jest.mocked(useConversationOutbox).mockReturnValue({
      messages: [],
      suspendConversationMessages: jest.fn(() => jest.fn()),
      removeConversationMessages: jest.fn().mockResolvedValue(undefined),
      retryMessage: jest.fn(),
      sendMessage,
    });

    await render(<MessageHistoryScreen conversationId={conversationId} />, {wrapper});
    await screen.findByText('No messages yet.');
    fireEvent.changeText(await screen.findByLabelText('Message'), 'First');
    await waitFor(() =>
      expect(screen.getByRole('button', {name: 'Send'}).props.accessibilityState?.disabled).toBe(
        false,
      ),
    );
    await act(async () => {
      fireEvent.press(screen.getByRole('button', {name: 'Send'}));
    });

    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith('First'));
    expect(await screen.findByDisplayValue('Second')).toBeOnTheScreen();
    await waitFor(() =>
      expect(screen.getByRole('button', {name: 'Send'}).props.accessibilityState?.disabled).toBe(
        false,
      ),
    );
  });

  it('preserves whitespace-only draft edits made while enqueue is pending', async () => {
    jest.spyOn(conversationsApi, 'listMessages').mockResolvedValue({
      messages: [],
      nextCursor: null,
    });
    const sendMessage = jest.fn(() => {
      fireEvent.changeText(screen.getByLabelText('Message'), 'First ');
      return Promise.resolve(createOutgoingMessage());
    });
    jest.mocked(useConversationOutbox).mockReturnValue({
      messages: [],
      suspendConversationMessages: jest.fn(() => jest.fn()),
      removeConversationMessages: jest.fn().mockResolvedValue(undefined),
      retryMessage: jest.fn(),
      sendMessage,
    });

    await render(<MessageHistoryScreen conversationId={conversationId} />, {wrapper});
    await screen.findByText('No messages yet.');
    fireEvent.changeText(await screen.findByLabelText('Message'), 'First');
    await waitFor(() =>
      expect(screen.getByRole('button', {name: 'Send'}).props.accessibilityState?.disabled).toBe(
        false,
      ),
    );
    await act(async () => {
      fireEvent.press(screen.getByRole('button', {name: 'Send'}));
    });

    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith('First'));
    expect(await screen.findByDisplayValue('First ')).toBeOnTheScreen();
  });

  it('keeps the draft visible when durable enqueue fails', async () => {
    jest.spyOn(conversationsApi, 'listMessages').mockResolvedValue({
      messages: [],
      nextCursor: null,
    });
    jest.mocked(useConversationOutbox).mockReturnValue({
      messages: [],
      suspendConversationMessages: jest.fn(() => jest.fn()),
      removeConversationMessages: jest.fn().mockResolvedValue(undefined),
      retryMessage: jest.fn(),
      sendMessage: jest.fn().mockRejectedValue(new Error('storage failed')),
    });

    await render(<MessageHistoryScreen conversationId={conversationId} />, {wrapper});
    await screen.findByText('No messages yet.');
    fireEvent.changeText(await screen.findByLabelText('Message'), 'Do not lose me');
    await waitFor(() =>
      expect(screen.getByRole('button', {name: 'Send'}).props.accessibilityState?.disabled).toBe(
        false,
      ),
    );
    await act(async () => {
      fireEvent.press(screen.getByRole('button', {name: 'Send'}));
    });

    expect(await screen.findByDisplayValue('Do not lose me')).toBeOnTheScreen();
    expect(await screen.findByText('Could not save the message. Try again.')).toBeOnTheScreen();
  });

  it('renders a failed optimistic message with retry action', async () => {
    jest.spyOn(conversationsApi, 'listMessages').mockResolvedValue({
      messages: [],
      nextCursor: null,
    });
    const retryMessage = jest.fn();
    jest.mocked(useConversationOutbox).mockReturnValue({
      messages: [
        {
          attemptCount: 1,
          clientMessageId: '066fd745-b52c-4220-a496-7851cbdf5043',
          content: 'Still here',
          conversationId,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          lastError: 'validation failed',
          ownerId: sender.id,
          status: 'failed',
          updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        },
      ],
      suspendConversationMessages: jest.fn(() => jest.fn()),
      removeConversationMessages: jest.fn().mockResolvedValue(undefined),
      retryMessage,
      sendMessage: jest.fn(),
    });

    await render(<MessageHistoryScreen conversationId={conversationId} />, {wrapper});
    fireEvent.press(await screen.findByRole('button', {name: 'Retry'}));

    expect(await screen.findByText('Still here')).toBeOnTheScreen();
    expect(retryMessage).toHaveBeenCalledWith('066fd745-b52c-4220-a496-7851cbdf5043');
  });

  it('adds a person to a group and revalidates over a stale add response', async () => {
    const group = createConversation({type: 'GROUP'});
    const charlie = {id: '7cc93fc7-cb8e-48d6-915d-b514f55fdb13', username: 'charlie'};
    const updated = {
      ...group,
      participants: [
        ...group.participants,
        {...charlie, joinedAt: new Date('2026-01-01T00:02:00.000Z')},
      ],
    };
    jest.spyOn(conversationsApi, 'get').mockResolvedValue({conversation: group});
    jest
      .spyOn(conversationsApi, 'listMessages')
      .mockResolvedValue({messages: [], nextCursor: null});
    jest.spyOn(usersApi, 'search').mockResolvedValue({users: [charlie]});
    const get = jest.spyOn(conversationsApi, 'get');
    const addParticipants = jest
      .spyOn(conversationsApi, 'addParticipants')
      .mockImplementation(async () => {
        get.mockResolvedValue({conversation: updated});
        return {conversation: group};
      });

    await render(<MessageHistoryScreen conversationId={conversationId} />, {wrapper});
    expect(await screen.findByText('@alice, @bob')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Find people to add'), 'charlie');
    await fireEvent.press(await screen.findByRole('button', {name: 'Add @charlie'}));

    await waitFor(() => expect(addParticipants).toHaveBeenCalledWith(conversationId, [charlie.id]));
    expect(await screen.findByText('@alice, @bob, @charlie')).toBeOnTheScreen();
  });

  it('keeps a participant search edited while an addition is pending', async () => {
    const group = createConversation({type: 'GROUP'});
    const charlie = {id: '7cc93fc7-cb8e-48d6-915d-b514f55fdb13', username: 'charlie'};
    let resolveAddition!: (value: {conversation: Conversation}) => void;
    const get = jest.spyOn(conversationsApi, 'get').mockResolvedValue({conversation: group});
    jest
      .spyOn(conversationsApi, 'listMessages')
      .mockResolvedValue({messages: [], nextCursor: null});
    jest.spyOn(usersApi, 'search').mockResolvedValue({users: [charlie]});
    jest.spyOn(conversationsApi, 'addParticipants').mockReturnValue(
      new Promise(resolve => {
        resolveAddition = resolve;
      }),
    );

    await render(<MessageHistoryScreen conversationId={conversationId} />, {wrapper});
    await fireEvent.changeText(await screen.findByLabelText('Find people to add'), 'charlie');
    await fireEvent.press(await screen.findByRole('button', {name: 'Add @charlie'}));
    await fireEvent.changeText(screen.getByLabelText('Find people to add'), 'dave');
    const getCallCount = get.mock.calls.length;
    resolveAddition({conversation: group});

    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(getCallCount));
    expect(screen.getByLabelText('Find people to add').props.value).toBe('dave');
  });

  it('disables the composer and retries while leaving a group', async () => {
    const group = createConversation({type: 'GROUP'});
    jest.spyOn(conversationsApi, 'get').mockResolvedValue({conversation: group});
    jest
      .spyOn(conversationsApi, 'listMessages')
      .mockResolvedValue({messages: [], nextCursor: null});
    jest.spyOn(conversationsApi, 'leave').mockReturnValue(new Promise(() => undefined));
    const sendMessage = jest.fn();
    jest.mocked(useConversationOutbox).mockReturnValue({
      messages: [
        {
          attemptCount: 1,
          clientMessageId: '066fd745-b52c-4220-a496-7851cbdf5043',
          content: 'Still here',
          conversationId,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          lastError: 'validation failed',
          ownerId: sender.id,
          status: 'failed',
          updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        },
      ],
      suspendConversationMessages: jest.fn(() => jest.fn()),
      removeConversationMessages: jest.fn().mockResolvedValue(undefined),
      retryMessage: jest.fn(),
      sendMessage,
    });

    await render(<MessageHistoryScreen conversationId={conversationId} />, {wrapper});
    await waitFor(() => expect(screen.getByLabelText('Message').props.editable).toBe(true));
    await fireEvent.changeText(screen.getByLabelText('Message'), 'Still there?');
    await waitFor(() =>
      expect(screen.getByRole('button', {name: 'Send'}).props.accessibilityState?.disabled).toBe(
        false,
      ),
    );
    await fireEvent.press(await screen.findByRole('button', {name: 'Leave group'}));

    await waitFor(() => {
      expect(screen.getByRole('button', {name: 'Send'}).props.accessibilityState?.disabled).toBe(
        true,
      );
      expect(screen.getByLabelText('Message').props.editable).toBe(false);
    });
    expect(screen.queryByRole('button', {name: 'Retry'})).not.toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Send'}));
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('suspends automatic sends before leaving and resumes them if leaving fails', async () => {
    jest
      .spyOn(conversationsApi, 'get')
      .mockResolvedValue({conversation: createConversation({type: 'GROUP'})});
    jest
      .spyOn(conversationsApi, 'listMessages')
      .mockResolvedValue({messages: [], nextCursor: null});
    const resume = jest.fn();
    const suspend = jest.fn(() => resume);
    const remove = jest.fn();
    jest.mocked(useConversationOutbox).mockReturnValue({
      messages: [],
      removeConversationMessages: remove,
      retryMessage: jest.fn(),
      sendMessage: jest.fn(),
      suspendConversationMessages: suspend,
    });
    let rejectLeave!: (error: Error) => void;
    const leave = jest.spyOn(conversationsApi, 'leave').mockImplementation(() => {
      expect(suspend).toHaveBeenCalledTimes(1);
      return new Promise((_, reject) => {
        rejectLeave = reject;
      });
    });
    await render(<MessageHistoryScreen conversationId={conversationId} />, {wrapper});
    await fireEvent.press(await screen.findByRole('button', {name: 'Leave group'}));
    await waitFor(() => expect(leave).toHaveBeenCalled());
    expect(resume).not.toHaveBeenCalled();
    await act(async () => {
      rejectLeave(new Error('network'));
    });
    expect(await screen.findByText('Could not leave the conversation.')).toBeOnTheScreen();
    expect(resume).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('drops an in-flight conversation list fetch when leaving a group', async () => {
    const client = createQueryClient();
    const group = createConversation({type: 'GROUP'});
    let resolveList!: (value: {conversations: Conversation[]}) => void;
    client.setQueryData(conversationsQueryKey, {conversations: [group]});
    jest.spyOn(conversationsApi, 'get').mockResolvedValue({conversation: group});
    jest
      .spyOn(conversationsApi, 'listMessages')
      .mockResolvedValue({messages: [], nextCursor: null});
    jest.spyOn(conversationsApi, 'leave').mockResolvedValue(undefined);

    await render(<MessageHistoryScreen conversationId={conversationId} />, {
      wrapper: ({children}: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    void client
      .fetchQuery({
        queryKey: conversationsQueryKey,
        queryFn: () =>
          new Promise<{conversations: Conversation[]}>(resolve => {
            resolveList = resolve;
          }),
      })
      .catch(() => undefined);
    await fireEvent.press(await screen.findByRole('button', {name: 'Leave group'}));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/'));
    resolveList({conversations: [group]});
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(
      client.getQueryData<{conversations: Conversation[]}>(conversationsQueryKey)?.conversations,
    ).toEqual([]);
    client.clear();
  });

  it('leaves a group, removes it from cache, and returns to conversations', async () => {
    const client = createQueryClient();
    const group = createConversation({type: 'GROUP'});
    client.setQueryData(conversationsQueryKey, {conversations: [group]});
    client.setQueryData(messageHistoryQueryKey(conversationId), {
      pageParams: [null],
      pages: [{messages: [createMessage()], nextCursor: null}],
    });
    jest.spyOn(conversationsApi, 'get').mockResolvedValue({conversation: group});
    jest.spyOn(conversationsApi, 'list').mockResolvedValue({conversations: []});
    jest
      .spyOn(conversationsApi, 'listMessages')
      .mockResolvedValue({messages: [], nextCursor: null});
    const leave = jest.spyOn(conversationsApi, 'leave').mockResolvedValue(undefined);
    let finishRemoval!: () => void;
    const removeConversationMessages = jest.fn(
      () =>
        new Promise<void>(resolve => {
          finishRemoval = resolve;
        }),
    );
    const resume = jest.fn();
    jest.mocked(useConversationOutbox).mockReturnValue({
      messages: [],
      suspendConversationMessages: jest.fn(() => resume),
      removeConversationMessages,
      retryMessage: jest.fn(),
      sendMessage: jest.fn(),
    });

    await render(<MessageHistoryScreen conversationId={conversationId} />, {
      wrapper: ({children}: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await fireEvent.press(await screen.findByRole('button', {name: 'Leave group'}));

    await waitFor(() => expect(leave).toHaveBeenCalledWith(conversationId));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/'));
    expect(removeConversationMessages).toHaveBeenCalledWith(sender.id);
    expect(resume).not.toHaveBeenCalled();
    await act(async () => {
      finishRemoval();
    });
    expect(resume).toHaveBeenCalledTimes(1);
    expect(
      client.getQueryData<{conversations: Conversation[]}>(conversationsQueryKey)?.conversations,
    ).toEqual([]);
    expect(client.getQueryData(messageHistoryQueryKey(conversationId))).toBeUndefined();
    client.clear();
  });
});
