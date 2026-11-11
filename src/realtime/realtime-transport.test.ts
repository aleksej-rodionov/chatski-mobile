import {RealtimeTransport, type WebSocketFactory} from './realtime-transport';

const userId = '2aabf02b-10ea-4e62-bef0-9bcb6123c652';
const conversationId = '153b9f33-3ca3-4924-a123-67ab6e94ce96';
const messageId = 'b27f03b8-85c7-4684-b10b-df8f8404425e';
const clientMessageId = '066fd745-b52c-4220-a496-7851cbdf5043';
const timestamp = '2026-07-26T10:00:00.000Z';

class FakeWebSocket {
  static readonly CLOSED = 3;
  static readonly CLOSING = 2;
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;

  readonly readyState = FakeWebSocket.CONNECTING;
  onclose: ((event: WebSocketCloseEvent) => void) | null = null;
  onerror: ((event: WebSocketErrorEvent) => void) | null = null;
  onmessage: ((event: WebSocketMessageEvent) => void) | null = null;
  onopen: (() => void) | null = null;
  sent: unknown[] = [];
  throwOnSend = false;

  addEventListener = jest.fn();
  close = jest.fn();
  ping = jest.fn();
  removeEventListener = jest.fn();

  send(data: unknown): void {
    if (this.throwOnSend) {
      throw new Error('send failed');
    }

    this.sent.push(data);
  }
}

function createTransport() {
  const sockets: FakeWebSocket[] = [];
  const factory = jest.fn<WebSocket, Parameters<WebSocketFactory>>(() => {
    const socket = new FakeWebSocket();
    sockets.push(socket);
    return socket as unknown as WebSocket;
  });
  const transport = new RealtimeTransport({
    accessToken: 'access-token',
    url: 'ws://localhost',
    webSocketFactory: factory,
  });

  return {factory, sockets, transport};
}

function messageCreatedEvent() {
  return {
    message: {
      id: messageId,
      clientMessageId,
      conversationId,
      senderId: userId,
      sender: {id: userId, username: 'sender'},
      content: 'Hello',
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    },
    type: 'message.created',
  };
}

describe('RealtimeTransport', () => {
  it('connects with bearer authorization and publishes status changes', () => {
    const {factory, sockets, transport} = createTransport();
    const statuses: string[] = [];
    transport.subscribeStatus(status => statuses.push(status));

    transport.connect();
    sockets[0]?.onopen?.();

    expect(factory).toHaveBeenCalledWith('ws://localhost', null, {
      headers: {Authorization: 'Bearer access-token'},
    });
    expect(statuses).toEqual(['idle', 'connecting', 'open']);
  });

  it('reports the server close code with the closed status', () => {
    const {sockets, transport} = createTransport();
    const statuses: [string, number | undefined][] = [];
    transport.subscribeStatus((status, closeCode) => statuses.push([status, closeCode]));

    transport.connect();
    sockets[0]?.onclose?.({code: 4001, reason: 'Access token expired'} as WebSocketCloseEvent);

    expect(statuses.at(-1)).toEqual(['closed', 4001]);
  });

  it('validates incoming events before notifying subscribers', () => {
    const {sockets, transport} = createTransport();
    const events: unknown[] = [];
    const errors: unknown[] = [];

    transport.subscribe(event => events.push(event));
    transport.subscribeErrors(error => errors.push(error));
    transport.connect();
    sockets[0]?.onmessage?.({data: JSON.stringify(messageCreatedEvent())} as WebSocketMessageEvent);
    sockets[0]?.onmessage?.({
      data: JSON.stringify({type: 'message.created'}),
    } as WebSocketMessageEvent);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({type: 'message.created'});
    expect(errors).toMatchObject([{type: 'invalid_event'}]);
  });

  it('accepts backend acknowledgement and error events', () => {
    const {sockets, transport} = createTransport();
    const events: unknown[] = [];

    transport.subscribe(event => events.push(event));
    transport.connect();
    sockets[0]?.onmessage?.({
      data: JSON.stringify({
        deduplicated: true,
        message: messageCreatedEvent().message,
        requestId: clientMessageId,
        type: 'message.ack',
      }),
    } as WebSocketMessageEvent);
    sockets[0]?.onmessage?.({
      data: JSON.stringify({
        error: {code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred'},
        requestId: clientMessageId,
        type: 'error',
      }),
    } as WebSocketMessageEvent);

    expect(events).toMatchObject([
      {message: {clientMessageId}, type: 'message.ack'},
      {error: {code: 'INTERNAL_SERVER_ERROR'}, requestId: clientMessageId, type: 'error'},
    ]);
  });

  it('accepts message and participant cache-update events', () => {
    const {sockets, transport} = createTransport();
    const events: unknown[] = [];
    const participant = {id: userId, joinedAt: timestamp, username: 'sender'};

    transport.subscribe(event => events.push(event));
    transport.connect();

    for (const event of [
      {...messageCreatedEvent(), type: 'message.updated'},
      {...messageCreatedEvent(), type: 'message.deleted'},
      {conversationId, participants: [participant], type: 'participant.added'},
      {conversationId, participant, type: 'participant.left'},
    ]) {
      sockets[0]?.onmessage?.({data: JSON.stringify(event)} as WebSocketMessageEvent);
    }

    expect(events.map(event => (event as {type: string}).type)).toEqual([
      'message.updated',
      'message.deleted',
      'participant.added',
      'participant.left',
    ]);
  });

  it('does not report subscriber failures as invalid server events', () => {
    const {sockets, transport} = createTransport();
    const errors: unknown[] = [];
    const secondListener = jest.fn();

    transport.subscribe(() => {
      throw new Error('consumer failed');
    });
    transport.subscribe(secondListener);
    transport.subscribeErrors(error => errors.push(error));
    transport.connect();

    expect(() => {
      sockets[0]?.onmessage?.({
        data: JSON.stringify(messageCreatedEvent()),
      } as WebSocketMessageEvent);
    }).toThrow('consumer failed');
    expect(secondListener).not.toHaveBeenCalled();
    expect(errors).toEqual([]);
  });

  it('returns false and emits send_failed when serialization fails', () => {
    const {sockets, transport} = createTransport();
    const errors: unknown[] = [];

    transport.subscribeErrors(error => errors.push(error));
    transport.connect();
    sockets[0]?.onopen?.();

    expect(transport.sendJson({value: BigInt(1)})).toBe(false);
    expect(errors).toEqual([{type: 'send_failed'}]);
  });

  it('returns false and emits send_failed when socket send throws', () => {
    const {sockets, transport} = createTransport();
    const errors: unknown[] = [];

    transport.subscribeErrors(error => errors.push(error));
    transport.connect();
    sockets[0]?.onopen?.();
    if (sockets[0]) {
      sockets[0].throwOnSend = true;
    }

    expect(transport.sendJson({content: 'hello'})).toBe(false);
    expect(errors).toEqual([{type: 'send_failed'}]);
  });
});
