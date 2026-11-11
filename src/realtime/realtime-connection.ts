import {authenticatedRestClient, type FreshSessionTokensOptions} from '@/api';
import {sessionStorage, type SessionTokens} from '@/auth';
import {environment} from '@/config/environment';
import * as Network from 'expo-network';
import {AppState, type AppStateStatus} from 'react-native';

import {type RealtimeEvent} from './realtime-event';
import {
  RealtimeTransport,
  type RealtimeTransportError,
  type RealtimeTransportStatus,
  type WebSocketFactory,
} from './realtime-transport';

type Listener<T> = (value: T) => void;
type Removable = {remove(): void};
type Unsubscribe = () => void;

type SessionStorage = {
  subscribe(listener: (tokens: SessionTokens | null) => void): Unsubscribe;
};

type SessionCredentials = {
  freshSessionTokens(options: FreshSessionTokensOptions): Promise<SessionTokens | null>;
};

type AppStateSource = {
  addEventListener(type: 'change', listener: (state: AppStateStatus) => void): Removable;
  currentState: string | null | undefined;
};

type NetworkState = {
  isConnected?: boolean;
  isInternetReachable?: boolean;
};

type NetworkSource = {
  addNetworkStateListener(listener: (state: NetworkState) => void): Removable;
  getNetworkStateAsync(): Promise<NetworkState>;
};

type TimerHandle = ReturnType<typeof setTimeout>;

type RealtimeConnectionOptions = {
  appState?: AppStateSource;
  baseDelayMs?: number;
  credentials?: SessionCredentials;
  maxDelayMs?: number;
  network?: NetworkSource;
  random?: () => number;
  session?: SessionStorage;
  transportFactory?: (options: {
    accessToken: string;
    url: string;
    webSocketFactory?: WebSocketFactory;
  }) => RealtimeTransport;
  url?: string;
  webSocketFactory?: WebSocketFactory;
};

export type RealtimeConnectionStatus = 'closed' | 'connecting' | 'offline' | 'open' | 'paused';

/** The server closes with this code when the access token expires or the session is revoked. */
export const REALTIME_UNAUTHORIZED_CLOSE_CODE = 4001;

export class RealtimeConnection {
  private readonly eventListeners = new Set<Listener<RealtimeEvent>>();
  private readonly errorListeners = new Set<Listener<RealtimeTransportError>>();
  private readonly statusListeners = new Set<Listener<RealtimeConnectionStatus>>();
  private appStateSubscription: Removable | null = null;
  private networkSubscription: Removable | null = null;
  private networkStateSequence = 0;
  private reconnectAttempt = 0;
  private reconnectTimer: TimerHandle | null = null;
  private rejectedAccessToken: string | null = null;
  private sessionGeneration = 0;
  private sessionUnsubscribe: Unsubscribe | null = null;
  private started = false;
  private startGeneration = 0;
  private status: RealtimeConnectionStatus = 'closed';
  private transport: RealtimeTransport | null = null;

  constructor({
    appState = AppState,
    baseDelayMs = 1000,
    credentials = authenticatedRestClient,
    maxDelayMs = 30000,
    network = Network,
    random = Math.random,
    session = sessionStorage,
    transportFactory = options => new RealtimeTransport(options),
    url = environment.webSocketBaseUrl,
    webSocketFactory,
  }: RealtimeConnectionOptions = {}) {
    this.appState = appState;
    this.baseDelayMs = baseDelayMs;
    this.credentials = credentials;
    this.maxDelayMs = maxDelayMs;
    this.network = network;
    this.random = random;
    this.session = session;
    this.transportFactory = transportFactory;
    this.url = url;
    this.webSocketFactory = webSocketFactory;
    this.appIsActive = appState.currentState === 'active';
  }

  private readonly appState: AppStateSource;
  private readonly baseDelayMs: number;
  private readonly credentials: SessionCredentials;
  private readonly maxDelayMs: number;
  private readonly network: NetworkSource;
  private readonly random: () => number;
  private readonly session: SessionStorage;
  private readonly transportFactory: NonNullable<RealtimeConnectionOptions['transportFactory']>;
  private readonly url: string;
  private readonly webSocketFactory: WebSocketFactory | undefined;
  private appIsActive: boolean;
  private networkIsReachable = true;

  start(): void {
    if (this.started) {
      return;
    }

    this.started = true;
    this.startGeneration += 1;
    const startGeneration = this.startGeneration;
    this.appIsActive = this.appState.currentState === 'active';
    this.networkIsReachable = true;
    this.reconnectAttempt = 0;
    const initialNetworkStateSequence = this.networkStateSequence;
    this.appStateSubscription = this.appState.addEventListener('change', state => {
      this.appIsActive = state === 'active';

      if (this.appIsActive) {
        this.scheduleReconnect(0, {replaceExisting: true});
      } else {
        this.clearReconnectTimer();
        this.closeTransport();
        this.setStatus('paused');
      }
    });
    this.networkSubscription = this.network.addNetworkStateListener(state => {
      this.networkStateSequence += 1;
      this.applyNetworkState(state);
    });
    this.sessionUnsubscribe = this.session.subscribe(tokens => {
      this.sessionGeneration += 1;
      this.rejectedAccessToken = null;
      this.closeTransport();

      if (tokens === null) {
        this.clearReconnectTimer();
        this.setStatus('closed');
      } else {
        this.reconnectAttempt = 0;
        this.scheduleReconnect(0, {replaceExisting: true});
      }
    });

    void this.network.getNetworkStateAsync().then(
      state => {
        if (
          this.isCurrentStart(startGeneration) &&
          this.networkStateSequence === initialNetworkStateSequence
        ) {
          this.applyNetworkState(state);
        }
      },
      () => {
        if (this.isCurrentStart(startGeneration)) {
          this.scheduleReconnect(0, {replaceExisting: true});
        }
      },
    );
  }

  stop(): void {
    if (!this.started) {
      return;
    }

    this.started = false;
    this.startGeneration += 1;
    this.clearReconnectTimer();
    this.closeTransport(1000, 'client stopped');
    this.appStateSubscription?.remove();
    this.networkSubscription?.remove();
    this.sessionUnsubscribe?.();
    this.appStateSubscription = null;
    this.networkSubscription = null;
    this.sessionUnsubscribe = null;
    this.setStatus('closed');
  }

  subscribe(listener: Listener<RealtimeEvent>): Unsubscribe {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  subscribeErrors(listener: Listener<RealtimeTransportError>): Unsubscribe {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  subscribeStatus(listener: Listener<RealtimeConnectionStatus>): Unsubscribe {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => this.statusListeners.delete(listener);
  }

  sendJson(payload: unknown): boolean {
    return this.transport?.sendJson(payload) ?? false;
  }

  private async connect(): Promise<void> {
    if (!this.canConnect() || this.transport !== null) {
      return;
    }

    const sessionGeneration = this.sessionGeneration;
    // A refresh publishes the rotated tokens; the session listener then schedules a new attempt.
    const tokens = await this.credentials.freshSessionTokens({
      rejectedAccessToken: this.rejectedAccessToken,
    });

    if (
      !this.canConnect() ||
      this.transport !== null ||
      this.sessionGeneration !== sessionGeneration
    ) {
      return;
    }

    if (tokens === null) {
      this.setStatus('closed');
      return;
    }

    const transport = this.transportFactory({
      accessToken: tokens.accessToken,
      url: this.url,
      webSocketFactory: this.webSocketFactory,
    });

    this.transport = transport;
    transport.subscribe(event => {
      if (this.transport === transport) {
        this.eventListeners.forEach(listener => listener(event));
      }
    });
    transport.subscribeErrors(error => {
      if (this.transport === transport) {
        this.errorListeners.forEach(listener => listener(error));
      }
    });
    transport.subscribeStatus((status, closeCode) =>
      this.handleTransportStatus(transport, tokens.accessToken, status, closeCode),
    );

    try {
      transport.connect();
    } catch (error) {
      if (this.transport === transport) {
        this.transport = null;
      }
      transport.close();
      throw error;
    }
  }

  private canConnect(): boolean {
    return this.started && this.appIsActive && this.networkIsReachable;
  }

  private closeTransport(code?: number, reason?: string): void {
    const transport = this.transport;

    this.transport = null;
    transport?.close(code, reason);
  }

  private handleTransportStatus(
    transport: RealtimeTransport,
    accessToken: string,
    status: RealtimeTransportStatus,
    closeCode?: number,
  ): void {
    if (this.transport !== transport) {
      return;
    }

    if (status === 'open') {
      this.reconnectAttempt = 0;
      this.setStatus('open');
      return;
    }

    if (status === 'connecting') {
      this.setStatus('connecting');
      return;
    }

    if (status === 'closed') {
      this.transport = null;
      this.setStatus(this.networkIsReachable ? 'closed' : 'offline');

      if (closeCode === REALTIME_UNAUTHORIZED_CLOSE_CODE) {
        this.rejectedAccessToken = accessToken;
        this.scheduleReconnect(0, {replaceExisting: true});
        return;
      }

      if (this.canConnect()) {
        this.scheduleReconnect();
      }
    }
  }

  private isReachable(state: NetworkState): boolean {
    return state.isConnected !== false && state.isInternetReachable !== false;
  }

  private applyNetworkState(state: NetworkState): void {
    if (!this.started) {
      return;
    }

    this.networkIsReachable = this.isReachable(state);

    if (this.networkIsReachable) {
      this.scheduleReconnect(0, {replaceExisting: true});
      return;
    }

    this.clearReconnectTimer();
    this.closeTransport();
    this.setStatus('offline');
  }

  private scheduleReconnect(delayMs?: number, options: {replaceExisting?: boolean} = {}): void {
    if (!this.canConnect()) {
      return;
    }

    if (this.reconnectTimer !== null) {
      if (!options.replaceExisting) {
        return;
      }

      this.clearReconnectTimer();
    }

    if (!this.canConnect()) {
      return;
    }

    const reconnectDelayMs = delayMs ?? this.nextReconnectDelay();
    const startGeneration = this.startGeneration;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.isCurrentStart(startGeneration)) {
        return;
      }

      void this.connect().catch(() => {
        if (this.isCurrentStart(startGeneration) && this.canConnect()) {
          this.scheduleReconnect();
        }
      });
    }, reconnectDelayMs);
  }

  private nextReconnectDelay(): number {
    const exponentialDelay = Math.min(
      this.maxDelayMs,
      this.baseDelayMs * 2 ** this.reconnectAttempt,
    );
    this.reconnectAttempt += 1;

    return Math.round(exponentialDelay + exponentialDelay * 0.2 * this.random());
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private isCurrentStart(startGeneration: number): boolean {
    return this.started && this.startGeneration === startGeneration;
  }

  private setStatus(status: RealtimeConnectionStatus): void {
    if (this.status === status) {
      return;
    }

    this.status = status;
    this.statusListeners.forEach(listener => listener(status));
  }
}

export const realtimeConnection = new RealtimeConnection();
