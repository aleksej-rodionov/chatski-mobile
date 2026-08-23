import type {AppStateStatus} from 'react-native';

import type {RealtimeEvent} from './realtime-event';
import {RealtimeConnection} from './realtime-connection';
import type {RealtimeTransportError, RealtimeTransportStatus} from './realtime-transport';

const sessionTokens = {accessToken: 'access-token', refreshToken: 'refresh-token'};
type NetworkState = {isConnected?: boolean; isInternetReachable?: boolean};

class FakeTransport {
  readonly close = jest.fn();
  readonly connect = jest.fn();
  private errorListener: ((error: RealtimeTransportError) => void) | null = null;
  private eventListener: ((event: RealtimeEvent) => void) | null = null;
  private statusListener: ((status: RealtimeTransportStatus) => void) | null = null;

  constructor(readonly accessToken: string) {}

  emitError(error: RealtimeTransportError): void {
    this.errorListener?.(error);
  }

  emitEvent(event: RealtimeEvent): void {
    this.eventListener?.(event);
  }

  emitStatus(status: RealtimeTransportStatus): void {
    this.statusListener?.(status);
  }

  sendJson(): boolean {
    return true;
  }

  subscribe(listener: (event: RealtimeEvent) => void): () => void {
    this.eventListener = listener;
    return jest.fn();
  }

  subscribeErrors(listener: (error: RealtimeTransportError) => void): () => void {
    this.errorListener = listener;
    return jest.fn();
  }

  subscribeStatus(listener: (status: RealtimeTransportStatus) => void): () => void {
    this.statusListener = listener;
    listener('idle');
    return jest.fn();
  }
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

function createHarness(options: {networkSnapshot?: Promise<NetworkState>} = {}) {
  let appStateListener: ((state: AppStateStatus) => void) | null = null;
  let networkListener:
    ((state: {isConnected?: boolean; isInternetReachable?: boolean}) => void) | null = null;
  let sessionListener: ((tokens: typeof sessionTokens | null) => void) | null = null;
  const transports: FakeTransport[] = [];
  const appState = {
    currentState: 'active' as AppStateStatus,
    addEventListener: jest.fn((_type: 'change', listener: (state: AppStateStatus) => void) => {
      appStateListener = listener;
      return {remove: jest.fn()};
    }),
  };
  const network = {
    addNetworkStateListener: jest.fn(
      (listener: (state: {isConnected?: boolean; isInternetReachable?: boolean}) => void) => {
        networkListener = listener;
        return {remove: jest.fn()};
      },
    ),
    getNetworkStateAsync: jest.fn(
      () => options.networkSnapshot ?? Promise.resolve({isConnected: true}),
    ),
  };
  const session = {
    snapshot: jest.fn(async () => ({revision: 1, tokens: sessionTokens})),
    subscribe: jest.fn((listener: (tokens: typeof sessionTokens | null) => void) => {
      sessionListener = listener;
      return jest.fn();
    }),
  };
  const connection = new RealtimeConnection({
    appState,
    baseDelayMs: 100,
    maxDelayMs: 1000,
    network,
    random: () => 0,
    session,
    transportFactory: ({accessToken}) => {
      const transport = new FakeTransport(accessToken);
      transports.push(transport);
      return transport as never;
    },
    url: 'ws://localhost',
  });

  return {
    appState,
    connection,
    get appStateListener() {
      return appStateListener;
    },
    get networkListener() {
      return networkListener;
    },
    get sessionListener() {
      return sessionListener;
    },
    network,
    session,
    transports,
  };
}

async function flushPromises() {
  await Promise.resolve();
}

describe('RealtimeConnection', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('schedules an initial connection when the network snapshot rejects', async () => {
    const harness = createHarness({networkSnapshot: Promise.reject(new Error('network failed'))});

    harness.connection.start();
    await flushPromises();
    jest.runOnlyPendingTimers();
    await flushPromises();

    expect(harness.session.snapshot).toHaveBeenCalled();
    expect(harness.transports[0]?.connect).toHaveBeenCalled();
  });

  it('does not let a stale initial network snapshot overwrite a listener update', async () => {
    const snapshot = createDeferred<NetworkState>();
    const harness = createHarness({networkSnapshot: snapshot.promise});
    const statuses: string[] = [];
    harness.connection.subscribeStatus(status => statuses.push(status));

    harness.connection.start();
    harness.networkListener?.({isConnected: true});
    jest.runOnlyPendingTimers();
    await flushPromises();
    harness.transports[0]?.emitStatus('open');

    snapshot.resolve({isConnected: false});
    await flushPromises();

    expect(harness.transports[0]?.close).not.toHaveBeenCalled();
    expect(statuses).not.toContain('offline');
  });

  it('resets stale offline reachability when snapshot fallback schedules startup', async () => {
    const harness = createHarness({networkSnapshot: Promise.reject(new Error('network failed'))});

    harness.connection.start();
    harness.networkListener?.({isConnected: false});
    harness.connection.stop();
    harness.appState.currentState = 'active';
    harness.connection.start();
    await flushPromises();
    jest.runOnlyPendingTimers();
    await flushPromises();

    expect(harness.transports[0]?.connect).toHaveBeenCalled();
  });

  it('retries with backoff when a connection attempt rejects', async () => {
    const harness = createHarness();
    harness.session.snapshot.mockRejectedValueOnce(new Error('secure store failed'));

    harness.connection.start();
    await flushPromises();
    jest.runOnlyPendingTimers();
    await flushPromises();

    expect(harness.transports).toHaveLength(0);

    jest.advanceTimersByTime(100);
    await flushPromises();

    expect(harness.transports[0]?.connect).toHaveBeenCalled();
  });

  it('replaces a pending backoff retry when credentials change', async () => {
    const harness = createHarness();

    harness.connection.start();
    await flushPromises();
    jest.runOnlyPendingTimers();
    await flushPromises();
    harness.transports[0]?.emitStatus('closed');

    expect(jest.getTimerCount()).toBe(1);

    harness.sessionListener?.(sessionTokens);

    expect(jest.getTimerCount()).toBe(1);
    jest.runOnlyPendingTimers();
    await flushPromises();

    expect(harness.transports[1]?.connect).toHaveBeenCalled();
  });

  it('resets reconnect backoff when credentials change', async () => {
    const harness = createHarness();

    harness.connection.start();
    await flushPromises();
    jest.runOnlyPendingTimers();
    await flushPromises();
    harness.transports[0]?.emitStatus('closed');

    jest.advanceTimersByTime(100);
    await flushPromises();
    harness.transports[1]?.emitStatus('closed');

    harness.sessionListener?.(sessionTokens);
    jest.runOnlyPendingTimers();
    await flushPromises();
    harness.transports[2]?.emitStatus('closed');

    jest.advanceTimersByTime(99);
    await flushPromises();
    expect(harness.transports).toHaveLength(3);

    jest.advanceTimersByTime(1);
    await flushPromises();
    expect(harness.transports[3]?.connect).toHaveBeenCalled();
  });

  it('ignores a stale session snapshot after credentials change', async () => {
    const staleSnapshot = createDeferred<{
      revision: number;
      tokens: typeof sessionTokens;
    }>();
    const freshTokens = {accessToken: 'fresh-access-token', refreshToken: 'fresh-refresh-token'};
    const harness = createHarness();
    harness.session.snapshot
      .mockImplementationOnce(() => staleSnapshot.promise)
      .mockResolvedValueOnce({revision: 2, tokens: freshTokens});

    harness.connection.start();
    await flushPromises();
    jest.runOnlyPendingTimers();
    await flushPromises();
    harness.sessionListener?.(freshTokens);
    jest.runOnlyPendingTimers();
    await flushPromises();
    staleSnapshot.resolve({revision: 1, tokens: sessionTokens});
    await flushPromises();

    expect(harness.transports).toHaveLength(1);
    expect(harness.transports[0]?.accessToken).toBe(freshTokens.accessToken);
    expect(harness.transports[0]?.connect).toHaveBeenCalled();
  });

  it('resets reconnect backoff for each new lifecycle', async () => {
    const harness = createHarness();

    harness.connection.start();
    await flushPromises();
    jest.runOnlyPendingTimers();
    await flushPromises();
    harness.transports[0]?.emitStatus('closed');

    jest.advanceTimersByTime(100);
    await flushPromises();
    harness.transports[1]?.emitStatus('closed');

    harness.connection.stop();
    harness.connection.start();
    await flushPromises();
    jest.runOnlyPendingTimers();
    await flushPromises();
    harness.transports[2]?.emitStatus('closed');

    jest.advanceTimersByTime(99);
    await flushPromises();
    expect(harness.transports).toHaveLength(3);

    jest.advanceTimersByTime(1);
    await flushPromises();
    expect(harness.transports[3]?.connect).toHaveBeenCalled();
  });

  it('cleans up reconnect timers and transport when the app backgrounds or network goes offline', async () => {
    const harness = createHarness();
    const statuses: string[] = [];
    harness.connection.subscribeStatus(status => statuses.push(status));

    harness.connection.start();
    await flushPromises();
    jest.runOnlyPendingTimers();
    await flushPromises();
    harness.transports[0]?.emitStatus('open');

    harness.appStateListener?.('background');

    expect(harness.transports[0]?.close).toHaveBeenCalled();
    expect(statuses).toContain('paused');

    harness.appState.currentState = 'active';
    harness.connection.stop();
    harness.connection.start();
    harness.networkListener?.({isConnected: false});

    expect(statuses).toContain('offline');
  });

  it('ignores events and errors from a retired transport', async () => {
    const harness = createHarness();
    const events: RealtimeEvent[] = [];
    const errors: RealtimeTransportError[] = [];

    harness.connection.subscribe(event => events.push(event));
    harness.connection.subscribeErrors(error => errors.push(error));
    harness.connection.start();
    await flushPromises();
    jest.runOnlyPendingTimers();
    await flushPromises();
    harness.sessionListener?.(sessionTokens);
    jest.runOnlyPendingTimers();
    await flushPromises();

    const retiredTransport = harness.transports[0];
    const currentTransport = harness.transports[1];
    const event = {type: 'message.ack'} as RealtimeEvent;
    const error = {type: 'send_failed'} as RealtimeTransportError;

    retiredTransport?.emitEvent(event);
    retiredTransport?.emitError(error);
    expect(events).toEqual([]);
    expect(errors).toEqual([]);

    currentTransport?.emitEvent(event);
    currentTransport?.emitError(error);
    expect(events).toEqual([event]);
    expect(errors).toEqual([error]);
  });
});
