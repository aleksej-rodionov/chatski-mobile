import type {AppStateStatus} from 'react-native';

import {RealtimeConnection} from './realtime-connection';
import type {RealtimeTransportStatus} from './realtime-transport';

const sessionTokens = {accessToken: 'access-token', refreshToken: 'refresh-token'};
type NetworkState = {isConnected?: boolean; isInternetReachable?: boolean};

class FakeTransport {
  readonly close = jest.fn();
  readonly connect = jest.fn();
  private statusListener: ((status: RealtimeTransportStatus) => void) | null = null;

  emitStatus(status: RealtimeTransportStatus): void {
    this.statusListener?.(status);
  }

  sendJson(): boolean {
    return true;
  }

  subscribe(): () => void {
    return jest.fn();
  }

  subscribeErrors(): () => void {
    return jest.fn();
  }

  subscribeStatus(listener: (status: RealtimeTransportStatus) => void): () => void {
    this.statusListener = listener;
    listener('idle');
    return jest.fn();
  }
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
    transportFactory: () => {
      const transport = new FakeTransport();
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
});
