import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import type {PropsWithChildren} from 'react';

import type {Conversation} from '@/domain';
import {usersApi} from '@/users';

import {conversationsQueryKey} from '../conversation-queries';
import {conversationsApi} from '../conversations-api';
import {ConversationsScreen} from './conversations';

const currentUser = {
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  email: 'me@example.com',
  emailVerified: true,
  id: '45b87159-58fb-420c-87e1-8343f702c9dc',
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  username: 'current_user',
};
const alice = {id: 'a8584b33-805d-40d9-854c-50cba835aada', username: 'alice'};
const conversation: Conversation = {
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  creator: currentUser,
  creatorId: currentUser.id,
  id: '9160fc10-55dc-4e55-a6f9-dbd1cf1673d7',
  participants: [
    {...currentUser, joinedAt: new Date('2026-01-01T00:00:00.000Z')},
    {...alice, joinedAt: new Date('2026-01-01T00:00:00.000Z')},
  ],
  type: 'DIRECT',
  unreadCount: 2,
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      mutations: {gcTime: Number.POSITIVE_INFINITY},
      queries: {gcTime: Number.POSITIVE_INFINITY, retry: false},
    },
  });
}

function wrapper({children}: PropsWithChildren) {
  const client = createQueryClient();
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function createWrapper(client: QueryClient) {
  return function TestWrapper({children}: PropsWithChildren) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

function createConversation(id: string, username: string): Conversation {
  const participant = {...alice, id: `${id}-participant`, username};
  return {
    ...conversation,
    id,
    participants: [
      {...currentUser, joinedAt: new Date('2026-01-01T00:00:00.000Z')},
      {...participant, joinedAt: new Date('2026-01-01T00:00:00.000Z')},
    ],
  };
}

function mockInitialData(
  conversations: Conversation[] = [],
  refetchedConversations: Conversation[] = conversations,
) {
  jest.spyOn(usersApi, 'getCurrent').mockResolvedValue({user: currentUser});
  jest
    .spyOn(conversationsApi, 'list')
    .mockResolvedValueOnce({conversations})
    .mockResolvedValue({conversations: refetchedConversations});
}

describe('<ConversationsScreen />', () => {
  it('renders direct conversations with the other participant and unread count', async () => {
    mockInitialData([conversation]);

    await render(<ConversationsScreen />, {wrapper});

    expect(await screen.findByText('@alice')).toBeOnTheScreen();
    expect(screen.getByLabelText('2 unread')).toBeOnTheScreen();
  });

  it('lays out a conversation row with the unread badge beside its text', async () => {
    mockInitialData([conversation]);

    await render(<ConversationsScreen />, {wrapper});

    expect(await screen.findByLabelText('@alice')).toHaveStyle({
      flexDirection: 'row',
    });
  });

  it('preserves taps on search results while the keyboard is open', async () => {
    mockInitialData();

    await render(<ConversationsScreen />, {wrapper});

    expect(screen.getByTestId('conversations-list').props.keyboardShouldPersistTaps).toBe(
      'handled',
    );
  });

  it('searches users and inserts a created direct conversation', async () => {
    mockInitialData([], [conversation]);
    jest.spyOn(usersApi, 'search').mockResolvedValue({users: [alice]});
    const createDirect = jest
      .spyOn(conversationsApi, 'createDirect')
      .mockResolvedValue({conversation});
    await render(<ConversationsScreen />, {wrapper});

    await fireEvent.changeText(screen.getByLabelText('Find a person'), 'Alice');
    await fireEvent.press(await screen.findByRole('button', {name: '@alice Start'}));

    await waitFor(() => expect(createDirect).toHaveBeenCalledWith(alice.id));
    expect(await screen.findByText('Direct conversation')).toBeOnTheScreen();
    expect(screen.getByLabelText('Find a person')).toHaveDisplayValue('');
  });

  it('preserves a newer search after an older direct creation succeeds', async () => {
    mockInitialData([], [conversation]);
    jest.spyOn(usersApi, 'search').mockResolvedValue({users: [alice]});
    let resolveCreation: ((value: {conversation: Conversation}) => void) | undefined;
    jest.spyOn(conversationsApi, 'createDirect').mockImplementation(
      () =>
        new Promise(resolve => {
          resolveCreation = resolve;
        }),
    );
    await render(<ConversationsScreen />, {wrapper});

    await fireEvent.changeText(screen.getByLabelText('Find a person'), 'alice');
    await fireEvent.press(await screen.findByRole('button', {name: '@alice Start'}));
    await fireEvent.changeText(screen.getByLabelText('Find a person'), 'bob');

    await act(async () => {
      resolveCreation?.({conversation});
    });

    expect(screen.getByLabelText('Find a person')).toHaveDisplayValue('bob');
    expect(await screen.findByText('Direct conversation')).toBeOnTheScreen();
  });

  it('cancels an older list request before inserting a created conversation', async () => {
    mockInitialData([], [conversation]);
    jest.spyOn(usersApi, 'search').mockResolvedValue({users: [alice]});
    jest.spyOn(conversationsApi, 'createDirect').mockResolvedValue({conversation});
    const cancelQueries = jest.spyOn(QueryClient.prototype, 'cancelQueries');
    await render(<ConversationsScreen />, {wrapper});

    await fireEvent.changeText(screen.getByLabelText('Find a person'), 'alice');
    await fireEvent.press(await screen.findByRole('button', {name: '@alice Start'}));

    await waitFor(() => expect(cancelQueries).toHaveBeenCalledWith({queryKey: ['conversations']}));
    expect(await screen.findByText('Direct conversation')).toBeOnTheScreen();
  });

  it('refetches conversations after inserting into an empty cache', async () => {
    mockInitialData([], [conversation]);
    jest.spyOn(usersApi, 'search').mockResolvedValue({users: [alice]});
    jest.spyOn(conversationsApi, 'createDirect').mockResolvedValue({conversation});
    const invalidateQueries = jest.spyOn(QueryClient.prototype, 'invalidateQueries');
    await render(<ConversationsScreen />, {wrapper});

    await fireEvent.changeText(screen.getByLabelText('Find a person'), 'alice');
    await fireEvent.press(await screen.findByRole('button', {name: '@alice Start'}));

    await waitFor(() =>
      expect(invalidateQueries).toHaveBeenCalledWith({queryKey: conversationsQueryKey}),
    );
  });

  it('keeps cached conversations visible after a profile refetch error', async () => {
    const client = createQueryClient();
    const cachedConversation = createConversation('cached-conversation', 'cached_user');
    client.setQueryData(['users', 'me'], {user: currentUser});
    client.setQueryData(conversationsQueryKey, {conversations: [cachedConversation]});
    let rejectProfile: ((error: Error) => void) | undefined;
    jest.spyOn(usersApi, 'getCurrent').mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectProfile = reject;
        }),
    );
    jest.spyOn(conversationsApi, 'list').mockResolvedValue({conversations: [cachedConversation]});
    await render(<ConversationsScreen />, {wrapper: createWrapper(client)});

    expect(await screen.findByText('@cached_user')).toBeOnTheScreen();
    await act(async () => {
      rejectProfile?.(new Error('profile unavailable'));
    });

    expect(screen.getByText('@cached_user')).toBeOnTheScreen();
  });

  it('does not guess the direct participant when the profile request fails', async () => {
    jest.spyOn(usersApi, 'getCurrent').mockRejectedValue(new Error('profile unavailable'));
    jest.spyOn(conversationsApi, 'list').mockResolvedValue({conversations: [conversation]});

    await render(<ConversationsScreen />, {wrapper});

    expect(await screen.findByText('Could not identify the current user.')).toBeOnTheScreen();
    expect(screen.queryByText('@current_user')).not.toBeOnTheScreen();
    expect(screen.queryByText('@alice')).not.toBeOnTheScreen();
  });

  it('keeps creation retryable after an API error', async () => {
    mockInitialData();
    jest.spyOn(usersApi, 'search').mockResolvedValue({users: [alice]});
    jest.spyOn(conversationsApi, 'createDirect').mockRejectedValue(new Error('network'));
    await render(<ConversationsScreen />, {wrapper});

    await fireEvent.changeText(screen.getByLabelText('Find a person'), 'alice');
    await fireEvent.press(await screen.findByRole('button', {name: '@alice Start'}));

    expect(await screen.findByText('Could not create the conversation.')).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: '@alice Start'})).toBeEnabled();
  });

  it('keeps creation locked when search changes during an in-flight request', async () => {
    mockInitialData();
    jest.spyOn(usersApi, 'search').mockResolvedValue({users: [alice]});
    let resolveCreation: ((value: {conversation: Conversation}) => void) | undefined;
    const createDirect = jest.spyOn(conversationsApi, 'createDirect').mockImplementation(
      () =>
        new Promise(resolve => {
          resolveCreation = resolve;
        }),
    );
    await render(<ConversationsScreen />, {wrapper});

    await fireEvent.changeText(screen.getByLabelText('Find a person'), 'alice');
    await fireEvent.press(await screen.findByRole('button', {name: '@alice Start'}));
    await fireEvent.changeText(screen.getByLabelText('Find a person'), 'alice_');

    const pendingResult = await screen.findByRole('button', {name: '@alice Start'});
    expect(pendingResult).toBeDisabled();
    await fireEvent.press(pendingResult);
    expect(createDirect).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveCreation?.({conversation});
    });
  });

  it('creates a group from selected search results', async () => {
    const groupConversation: Conversation = {...conversation, type: 'GROUP'};
    mockInitialData([], [groupConversation]);
    jest.spyOn(usersApi, 'search').mockResolvedValue({users: [alice]});
    const createGroup = jest
      .spyOn(conversationsApi, 'createGroup')
      .mockResolvedValue({conversation: groupConversation});
    await render(<ConversationsScreen />, {wrapper});

    await fireEvent.changeText(screen.getByLabelText('Find a person'), 'alice');
    await fireEvent.press(await screen.findByRole('button', {name: '@alice Add to group'}));
    await fireEvent.press(screen.getByRole('button', {name: 'Create group'}));

    await waitFor(() => expect(createGroup).toHaveBeenCalledWith([alice.id]));
    expect(await screen.findByText('Group conversation')).toBeOnTheScreen();
    expect(screen.getByLabelText('Find a person')).toHaveDisplayValue('');
  });

  it('finishes group creation while the list refetch is still pending', async () => {
    const groupConversation: Conversation = {...conversation, type: 'GROUP'};
    mockInitialData();
    const list = jest
      .spyOn(conversationsApi, 'list')
      .mockImplementation(() => new Promise(() => {}));
    jest.spyOn(usersApi, 'search').mockResolvedValue({users: [alice]});
    jest
      .spyOn(conversationsApi, 'createGroup')
      .mockResolvedValue({conversation: groupConversation});
    await render(<ConversationsScreen />, {wrapper});

    await fireEvent.changeText(screen.getByLabelText('Find a person'), 'alice');
    await fireEvent.press(await screen.findByRole('button', {name: '@alice Add to group'}));
    await fireEvent.press(screen.getByRole('button', {name: 'Create group'}));

    expect(await screen.findByText('Group conversation')).toBeOnTheScreen();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText('Find a person')).toHaveDisplayValue('');
    expect(screen.queryByText('Group participants')).not.toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Find a person'), 'alice');
    expect(await screen.findByRole('button', {name: '@alice Add to group'})).toBeEnabled();
  });

  it('preserves a newer search after group creation succeeds', async () => {
    const groupConversation: Conversation = {...conversation, type: 'GROUP'};
    mockInitialData([], [groupConversation]);
    jest.spyOn(usersApi, 'search').mockResolvedValue({users: [alice]});
    let resolveCreation: ((value: {conversation: Conversation}) => void) | undefined;
    jest.spyOn(conversationsApi, 'createGroup').mockImplementation(
      () =>
        new Promise(resolve => {
          resolveCreation = resolve;
        }),
    );
    await render(<ConversationsScreen />, {wrapper});

    await fireEvent.changeText(screen.getByLabelText('Find a person'), 'alice');
    await fireEvent.press(await screen.findByRole('button', {name: '@alice Add to group'}));
    await fireEvent.press(screen.getByRole('button', {name: 'Create group'}));
    await fireEvent.changeText(screen.getByLabelText('Find a person'), 'bob');

    await act(async () => {
      resolveCreation?.({conversation: groupConversation});
    });

    expect(await screen.findByText('Group conversation')).toBeOnTheScreen();
    await waitFor(() => expect(screen.queryByText('Group participants')).not.toBeOnTheScreen());
    expect(screen.getByLabelText('Find a person')).toHaveDisplayValue('bob');
    expect(screen.getByRole('button', {name: '@alice Add to group'})).toBeEnabled();
  });

  it('removes a selected group participant without searching again', async () => {
    mockInitialData();
    jest.spyOn(usersApi, 'search').mockResolvedValue({users: [alice]});
    await render(<ConversationsScreen />, {wrapper});

    await fireEvent.changeText(screen.getByLabelText('Find a person'), 'alice');
    await fireEvent.press(await screen.findByRole('button', {name: '@alice Add to group'}));
    await fireEvent.changeText(screen.getByLabelText('Find a person'), 'bob');
    await fireEvent.press(screen.getByRole('button', {name: 'Remove @alice from group'}));

    expect(screen.queryByRole('button', {name: 'Create group'})).not.toBeOnTheScreen();
  });
});
