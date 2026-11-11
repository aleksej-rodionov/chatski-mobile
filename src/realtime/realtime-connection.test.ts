import type {AppStateStatus} from 'react-native';

import {AuthenticatedRestClient, RestClient} from '@/api';
import type {SessionSnapshot, SessionTokens} from '@/auth';

import {createAccessTokenFixture} from '../../test/fixtures/jwt';
import type {RealtimeEvent} from './realtime-event';
import {REALTIME_UNAUTHORIZED_CLOSE_CODE, RealtimeConnection} from './realtime-connection';
import type {RealtimeTransportError, RealtimeTransportStatus} from './realtime-transport';

const sessionTokens = {accessToken: 'access-token', refreshToken: 'refresh-token'};
type NetworkState = {isConnected?: boolean; isInternetReachable?: boolean};

class FakeTransport {
  readonly close = jest.fn();
  readonly connect = jest.fn();
  private errorListener: ((error: RealtimeTransportError) => void) | null = null;
  private eventListener: ((event: RealtimeEvent) => void) | null = null;
  private statusListener: ((status: RealtimeTransportStatus, closeCode?: number) => void) | null =
    null;

  constructor(readonly accessToken: string) {}

  emitError(error: RealtimeTransportError): void {
    this.errorListener?.(error);
  }

  emitEvent(event: RealtimeEvent): void {
    this.eventListener?.(event);
  }

  emitStatus(status: RealtimeTransportStatus, closeCode?: number): void {
    this.statusListener?.(status, closeCode);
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

  subscribeStatus(
    listener: (status: RealtimeTransportStatus, closeCode?: number) => void,
  ): () => void {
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

type SessionSource = {
  subscribe(listener: (tokens: SessionTokens | null) => void): () => void;
};

type CredentialsSource = {
  freshSessionTokens(options: {rejectedAccessToken?: string | null}): Promise<SessionTokens | null>;
};

function createHarness(
  options: {
    credentials?: CredentialsSource;
    networkSnapshot?: Promise<NetworkState>;
    session?: SessionSource;
  } = {},
) {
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
    subscribe: jest.fn((listener: (tokens: typeof sessionTokens | null) => void) => {
      sessionListener = listener;
      return jest.fn();
    }),
  };
  const credentials = {
    freshSessionTokens: jest.fn(
      async (_options: {rejectedAccessToken?: string | null}): Promise<SessionTokens | null> =>
        sessionTokens,
    ),
  };
  const connection = new RealtimeConnection({
    appState,
    baseDelayMs: 100,
    credentials: options.credentials ?? credentials,
    maxDelayMs: 1000,
    network,
    random: () => 0,
    session: options.session ?? session,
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
    credentials,
    network,
    session,
    transports,
  };
}

function createResponse(body: unknown, status = 200): Response {
  const text = JSON.stringify(body);

  return {
    json: jest.fn(async () => JSON.parse(text) as unknown),
    ok: status >= 200 && status < 300,
    status,
    text: jest.fn().mockResolvedValue(text),
  } as unknown as Response;
}

function createSessionStore(initialTokens: SessionTokens) {
  let tokens: SessionTokens | null = initialTokens;
  let revision = 0;
  const listeners = new Set<(tokens: SessionTokens | null) => void>();
  const matches = (expected: SessionSnapshot) =>
    expected.revision === revision && expected.tokens?.accessToken === tokens?.accessToken;
  const publish = () => listeners.forEach(listener => listener(tokens));

  return {
    get tokens() {
      return tokens;
    },
    clearIfMatches: jest.fn(async (expected: SessionSnapshot) => {
      if (!matches(expected)) return false;
      tokens = null;
      revision += 1;
      publish();
      return true;
    }),
    replace: jest.fn(async (expected: SessionSnapshot, nextTokens: SessionTokens) => {
      if (!matches(expected)) return false;
      tokens = nextTokens;
      publish();
      return true;
    }),
    snapshot: jest.fn(async () => ({revision, tokens})),
    subscribe: jest.fn((listener: (tokens: SessionTokens | null) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
  };
}

function createRefreshingHarness(initialTokens: SessionTokens, refreshResponse: Response) {
  const store = createSessionStore(initialTokens);
  const fetchImplementation = jest.fn().mockResolvedValue(refreshResponse);
  const credentials = new AuthenticatedRestClient({
    restClient: new RestClient({baseUrl: 'https://api.example.com', fetch: fetchImplementation}),
    storage: store,
  });

  return {
    fetchImplementation,
    harness: createHarness({credentials, session: store}),
    store,
  };
}

// The refresh chain spans many promise hops. Step 1 ms at a time (well below the 100 ms backoff)
// because modern fake timers do not fire 0 ms timers scheduled during an async tick.
async function settleTimers() {
  for (let index = 0; index < 20; index += 1) {
    await jest.advanceTimersByTimeAsync(1);
  }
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

    expect(harness.credentials.freshSessionTokens).toHaveBeenCalled();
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
    harness.credentials.freshSessionTokens.mockRejectedValueOnce(new Error('secure store failed'));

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
    const staleSnapshot = createDeferred<SessionTokens>();
    const freshTokens = {accessToken: 'fresh-access-token', refreshToken: 'fresh-refresh-token'};
    const harness = createHarness();
    harness.credentials.freshSessionTokens
      .mockImplementationOnce(() => staleSnapshot.promise)
      .mockResolvedValueOnce(freshTokens);

    harness.connection.start();
    await flushPromises();
    jest.runOnlyPendingTimers();
    await flushPromises();
    harness.sessionListener?.(freshTokens);
    jest.runOnlyPendingTimers();
    await flushPromises();
    staleSnapshot.resolve(sessionTokens);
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

  it('reconnects without backoff using a refreshed token after a 4001 close', async () => {
    const harness = createHarness();

    harness.connection.start();
    await flushPromises();
    jest.runOnlyPendingTimers();
    await flushPromises();
    harness.transports[0]?.emitStatus('open');
    harness.transports[0]?.emitStatus('closed', REALTIME_UNAUTHORIZED_CLOSE_CODE);

    jest.advanceTimersByTime(0);
    await flushPromises();

    expect(harness.credentials.freshSessionTokens).toHaveBeenLastCalledWith({
      rejectedAccessToken: sessionTokens.accessToken,
    });
    expect(harness.transports[1]?.connect).toHaveBeenCalled();
  });

  it('keeps backoff and the stored token for other close codes', async () => {
    const harness = createHarness();

    harness.connection.start();
    await flushPromises();
    jest.runOnlyPendingTimers();
    await flushPromises();
    harness.transports[0]?.emitStatus('closed', 1006);

    jest.advanceTimersByTime(0);
    await flushPromises();
    expect(harness.transports).toHaveLength(1);

    jest.advanceTimersByTime(100);
    await flushPromises();
    expect(harness.credentials.freshSessionTokens).toHaveBeenLastCalledWith({
      rejectedAccessToken: null,
    });
    expect(harness.transports[1]?.connect).toHaveBeenCalled();
  });

  it('forgets a rejected token once the session changes', async () => {
    const harness = createHarness();

    harness.connection.start();
    await flushPromises();
    jest.runOnlyPendingTimers();
    await flushPromises();
    harness.transports[0]?.emitStatus('closed', REALTIME_UNAUTHORIZED_CLOSE_CODE);
    harness.sessionListener?.({accessToken: 'next-access-token', refreshToken: 'next-refresh'});

    jest.runOnlyPendingTimers();
    await flushPromises();

    expect(harness.credentials.freshSessionTokens).toHaveBeenLastCalledWith({
      rejectedAccessToken: null,
    });
  });

  it('refreshes an expired access token before connecting', async () => {
    const expiredTokens = {
      accessToken: createAccessTokenFixture(Date.now() - 1000),
      refreshToken: 'expired-session-refresh-token',
    };
    const rotatedTokens = {
      accessToken: createAccessTokenFixture(Date.now() + 15 * 60_000),
      refreshToken: 'rotated-refresh-token',
    };
    const {fetchImplementation, harness, store} = createRefreshingHarness(
      expiredTokens,
      createResponse(rotatedTokens),
    );

    harness.connection.start();
    await settleTimers();

    expect(fetchImplementation).toHaveBeenCalledWith(
      'https://api.example.com/auth/refresh',
      expect.objectContaining({body: JSON.stringify({refreshToken: expiredTokens.refreshToken})}),
    );
    expect(store.tokens).toEqual(rotatedTokens);
    expect(harness.transports).toHaveLength(1);
    expect(harness.transports[0]?.accessToken).toBe(rotatedTokens.accessToken);
  });

  it('connects after one refresh when the device clock runs ahead of the server', async () => {
    const tokensThatLookExpired = (refreshToken: string) => ({
      accessToken: createAccessTokenFixture(Date.now() - 60_000, refreshToken),
      refreshToken,
    });
    const rotatedTokens = tokensThatLookExpired('rotated-refresh-token');
    const {fetchImplementation, harness} = createRefreshingHarness(
      tokensThatLookExpired('initial-refresh-token'),
      createResponse(rotatedTokens),
    );

    harness.connection.start();
    await settleTimers();

    expect(fetchImplementation).toHaveBeenCalledTimes(1);
    expect(harness.transports).toHaveLength(1);
    expect(harness.transports[0]?.accessToken).toBe(rotatedTokens.accessToken);
  });

  it('ends the session when the refresh after a 4001 close fails', async () => {
    const validTokens = {
      accessToken: createAccessTokenFixture(Date.now() + 10 * 60_000),
      refreshToken: 'revoked-refresh-token',
    };
    const {harness, store} = createRefreshingHarness(
      validTokens,
      createResponse(
        {error: {code: 'INVALID_REFRESH_TOKEN', message: 'Invalid', requestId: 'request-1'}},
        401,
      ),
    );
    const statuses: string[] = [];
    harness.connection.subscribeStatus(status => statuses.push(status));

    harness.connection.start();
    await settleTimers();
    harness.transports[0]?.emitStatus('open');
    harness.transports[0]?.emitStatus('closed', REALTIME_UNAUTHORIZED_CLOSE_CODE);
    await settleTimers();
    await jest.advanceTimersByTimeAsync(1000);

    expect(store.tokens).toBeNull();
    expect(harness.transports).toHaveLength(1);
    expect(statuses.at(-1)).toBe('closed');
  });
});
