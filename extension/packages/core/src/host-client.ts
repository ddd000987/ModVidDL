import { isHostEvent, isRequest, isResponse, PROTOCOL_VERSION } from '@modviddl/sdk';
import type { ClientErrorCode, HelloResult, HostArgs, HostEvent, HostMethod, HostMethods, Job, Request, Response } from '@modviddl/sdk';

export interface NativePort {
  postMessage(message: Request): void;
  disconnect(): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
}
export interface NativeRuntime {
  connectNative(application: string): NativePort;
  readonly lastError?: { message?: string };
}

export class HostClientError extends Error {
  constructor(readonly code: ClientErrorCode | (string & {}), message: string) {
    super(message);
    this.name = 'HostClientError';
  }
}

type Result = Extract<Response, { ok: true }>['result'];
interface Pending {
  type: HostMethod;
  timer: ReturnType<typeof setTimeout>;
  resolve(result: Result): void;
  reject(error: HostClientError): void;
}
interface Connection {
  port: NativePort;
  ready: Promise<HelloResult>;
  nextId: number;
  pending: Map<string, Pending>;
  recovering: boolean;
  events: HostEvent[];
}
const BACKOFF = [1000, 2000, 5000, 10_000];
const DISCONNECTED = 'The native host disconnected.';

function connectionError(message: string): HostClientError {
  return new HostClientError(
    message.includes('Specified native messaging host not found') ? 'host_not_installed' : 'host_disconnected',
    message,
  );
}

export function requestTimeout(type: HostMethod): number {
  if (type.startsWith('components.')) return 900_000;
  if (type === 'probe') return 120_000;
  return 10_000;
}

export class HostClient {
  private connection?: Connection;
  private connectedBefore = false;
  private activeJobs = false;
  private interrupted = false;
  private retryDelay = 0;
  private retry?: ReturnType<typeof setTimeout>;
  private idle?: ReturnType<typeof setTimeout>;
  private readonly listeners = new Set<(event: HostEvent) => void>();
  private readonly recoveries = new Set<(jobs: Job[]) => void>();

  constructor(private readonly runtime: NativeRuntime = chrome.runtime) {}

  onEvent(listener: (event: HostEvent) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  onRecovery(listener: (jobs: Job[]) => void): () => void {
    this.recoveries.add(listener);
    return () => { this.recoveries.delete(listener); };
  }

  setActiveJobs(active: boolean): void {
    if (active === this.activeJobs) return;
    this.activeJobs = active;
    this.armIdle();
    this.scheduleReconnect();
  }

  connect(): Promise<HelloResult> {
    if (this.connection) return this.connection.ready;

    clearTimeout(this.retry);
    this.retry = undefined;
    let port: NativePort;
    try { port = this.runtime.connectNative('com.modviddl.host'); }
    catch (error) {
      const failure = connectionError(error instanceof Error ? error.message : String(error));
      this.scheduleReconnect(failure);
      return Promise.reject(failure);
    }

    const connection: Connection = {
      port, pending: new Map(), nextId: 0, recovering: this.connectedBefore, events: [],
      ready: Promise.resolve(undefined as never),
    };
    this.connection = connection;
    port.onMessage.addListener(message => {
      if (this.connection === connection) this.receive(connection, message);
    });
    port.onDisconnect.addListener(() => {
      const error = connectionError(this.runtime.lastError?.message ?? DISCONNECTED);
      if (this.connection !== connection) return;
      this.interrupted ||= connection.pending.size > 0;
      this.close(connection, error);
      this.scheduleReconnect(error);
    });
    connection.ready = this.handshake(connection).catch((error: unknown) => {
      if (this.connection === connection) {
        const failure = error instanceof HostClientError ? error : connectionError(String(error));
        this.close(connection, failure, true);
        this.scheduleReconnect(failure);
      }
      throw error;
    });
    return connection.ready;
  }

  async hello(): Promise<HelloResult> {
    const existing = this.connection;
    const result = await this.connect();
    return existing ? this.checkProtocol(await this.send(existing, 'hello')) : result;
  }

  async request<K extends HostMethod>(type: K, ...[params]: HostArgs<K>): Promise<HostMethods[K][1]> {
    if (type === 'hello') return await this.hello() as HostMethods[K][1];
    const ready = this.connect();
    const connection = this.connection;
    await ready;
    return this.send(connection, type, params);
  }

  private async handshake(connection: Connection): Promise<HelloResult> {
    const hello = this.checkProtocol(await this.send(connection, 'hello'));
    this.connectedBefore = true;
    if (connection.recovering) {
      const { jobs } = await this.send(connection, 'job.list');
      this.recoveries.forEach(listener => listener(jobs));
      connection.recovering = false;
      for (const event of connection.events.splice(0)) this.emit(event);
    }
    this.interrupted = false;
    this.retryDelay = 0;
    this.armIdle();
    return hello;
  }

  private checkProtocol(hello: HelloResult): HelloResult {
    if (hello.protocolVersion !== PROTOCOL_VERSION) {
      throw new HostClientError('protocol_mismatch', 'The native host uses an incompatible protocol version.');
    }
    return hello;
  }

  private send<K extends HostMethod>(
    connection: Connection | undefined, type: K, params?: HostMethods[K][0],
  ): Promise<HostMethods[K][1]> {
    if (!connection || this.connection !== connection) return Promise.reject(connectionError(DISCONNECTED));

    const id = String(++connection.nextId);
    const request = { protocolVersion: PROTOCOL_VERSION, id, type, ...(params !== undefined && { params }) };
    if (!isRequest(request)) return Promise.reject(new HostClientError('bad_request', 'Invalid request parameters.'));
    clearTimeout(this.idle);
    return new Promise<Result>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.take(connection, id);
        reject(new HostClientError('timeout', `The native host timed out on ${type}.`));
      }, requestTimeout(type));
      connection.pending.set(id, { type, timer, resolve, reject });
      try { connection.port.postMessage(request); }
      catch (error) {
        const failure = connectionError(error instanceof Error ? error.message : String(error));
        this.interrupted = true;
        this.close(connection, failure, true);
        this.scheduleReconnect(failure);
      }
    }) as Promise<HostMethods[K][1]>;
  }

  private receive(connection: Connection, message: unknown): void {
    if (typeof message !== 'object' || message === null) return;
    if ('event' in message) {
      if (!isHostEvent(message) || message.protocolVersion !== PROTOCOL_VERSION) return;
      if (connection.recovering && message.event === 'job.updated') connection.events.push(message);
      else this.emit(message);
      return;
    }
    if (!('id' in message) || typeof message.id !== 'string' || !('type' in message)
      || connection.pending.get(message.id)?.type !== message.type) return;
    const pending = this.take(connection, message.id);
    if (!pending) return;
    if (isResponse(message) && !message.ok && message.error.code === 'protocol_mismatch') {
      pending.reject(new HostClientError(message.error.code, message.error.message));
    } else if ('protocolVersion' in message && Number.isInteger(message.protocolVersion)
      && message.protocolVersion !== PROTOCOL_VERSION) {
      pending.reject(new HostClientError('protocol_mismatch', 'The native host uses an incompatible protocol version.'));
    } else if (!isResponse(message)) {
      pending.reject(new HostClientError('invalid_response', 'The native host returned an invalid response.'));
    } else if (message.ok) {
      pending.resolve(message.result);
    } else {
      pending.reject(new HostClientError(message.error.code, message.error.message));
    }
  }

  private emit(event: HostEvent): void {
    this.listeners.forEach(listener => listener(event));
  }

  private take(connection: Connection, id: string): Pending | undefined {
    const pending = connection.pending.get(id);
    if (pending) {
      clearTimeout(pending.timer);
      connection.pending.delete(id);
      this.armIdle();
    }
    return pending;
  }

  private close(connection: Connection, error: HostClientError, disconnect = false): void {
    this.connection = undefined;
    clearTimeout(this.idle);
    for (const id of connection.pending.keys()) this.take(connection, id)?.reject(error);
    if (disconnect) connection.port.disconnect();
  }

  private scheduleReconnect(error?: HostClientError): void {
    if (error?.code === 'host_not_installed' || error?.code === 'protocol_mismatch') {
      this.interrupted = false;
      return;
    }
    if ((!this.activeJobs && !this.interrupted) || this.connection || this.retry) return;

    const delay = BACKOFF[Math.min(this.retryDelay++, BACKOFF.length - 1)];
    this.retry = setTimeout(() => {
      this.retry = undefined;
      if (this.activeJobs || this.interrupted) void this.connect().catch(() => {});
    }, delay);
  }

  private armIdle(): void {
    clearTimeout(this.idle);
    const connection = this.connection;
    if (!connection || this.activeJobs || connection.pending.size > 0) return;
    this.idle = setTimeout(() => {
      if (this.connection === connection) this.close(connection, connectionError(DISCONNECTED), true);
    }, 60_000);
  }
}
