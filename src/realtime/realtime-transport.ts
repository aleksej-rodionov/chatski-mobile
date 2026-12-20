import {realtimeEventSchema, type RealtimeEvent} from './realtime-event';

export type RealtimeTransportStatus = 'closed' | 'connecting' | 'idle' | 'open';

export type RealtimeTransportError =
  | {cause: unknown; type: 'invalid_event'}
  | {cause: unknown; type: 'socket_error'}
  | {type: 'send_failed'};

export type WebSocketFactory = (
  url: string,
  protocols?: string | string[] | null,
  options?: {headers: Record<string, string>} | null,
) => WebSocket;

type ReactNativeWebSocketConstructor = new (
  url: string,
  protocols?: string | string[] | null,
  options?: {headers: Record<string, string>} | null,
) => WebSocket;

type RealtimeTransportOptions = {
  accessToken: string;
  url: string;
  webSocketFactory?: WebSocketFactory;
};

type Listener<T> = (value: T) => void;
export type RealtimeTransportStatusListener = (
  status: RealtimeTransportStatus,
  closeCode?: number,
) => void;

export class RealtimeTransport {
  private readonly eventListeners = new Set<Listener<RealtimeEvent>>();
  private readonly errorListeners = new Set<Listener<RealtimeTransportError>>();
  private readonly statusListeners = new Set<RealtimeTransportStatusListener>();
  private socket: WebSocket | null = null;
  private status: RealtimeTransportStatus = 'idle';

  constructor({
    accessToken,
    url,
    webSocketFactory = (socketUrl, protocols, options) => {
      const WebSocketConstructor = WebSocket as unknown as ReactNativeWebSocketConstructor;

      return new WebSocketConstructor(socketUrl, protocols, options);
    },
  }: RealtimeTransportOptions) {
    this.accessToken = accessToken;
    this.url = url;
    this.webSocketFactory = webSocketFactory;
  }

  private readonly accessToken: string;
  private readonly url: string;
  private readonly webSocketFactory: WebSocketFactory;

  connect(): void {
    if (this.socket !== null) {
      return;
    }

    this.setStatus('connecting');
    const socket = this.webSocketFactory(this.url, null, {
      headers: {Authorization: `Bearer ${this.accessToken}`},
    });

    this.socket = socket;
    socket.onopen = () => this.setStatus('open');
    socket.onerror = event => {
      this.emitError({cause: event, type: 'socket_error'});
    };
    socket.onmessage = event => this.handleMessage(event.data);
    socket.onclose = event => {
      if (this.socket === socket) {
        this.socket = null;
      }
      this.setStatus('closed', event.code);
    };
  }

  close(code?: number, reason?: string): void {
    const socket = this.socket;

    if (socket === null) {
      this.setStatus('closed');
      return;
    }

    this.socket = null;
    socket.close(code, reason);
    this.setStatus('closed');
  }

  sendJson(payload: unknown): boolean {
    if (this.socket === null || this.status !== 'open') {
      this.emitError({type: 'send_failed'});
      return false;
    }

    try {
      this.socket.send(JSON.stringify(payload));
      return true;
    } catch {
      this.emitError({type: 'send_failed'});
      return false;
    }
  }

  subscribe(listener: Listener<RealtimeEvent>): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  subscribeErrors(listener: Listener<RealtimeTransportError>): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  subscribeStatus(listener: RealtimeTransportStatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => this.statusListeners.delete(listener);
  }

  private handleMessage(data: unknown): void {
    let event: RealtimeEvent;

    try {
      const rawEvent = typeof data === 'string' ? JSON.parse(data) : data;
      event = realtimeEventSchema.parse(rawEvent);
    } catch (error) {
      this.emitError({cause: error, type: 'invalid_event'});
      return;
    }

    this.eventListeners.forEach(listener => listener(event));
  }

  private emitError(error: RealtimeTransportError): void {
    this.errorListeners.forEach(listener => listener(error));
  }

  private setStatus(status: RealtimeTransportStatus, closeCode?: number): void {
    this.status = status;
    this.statusListeners.forEach(listener => listener(status, closeCode));
  }
}
