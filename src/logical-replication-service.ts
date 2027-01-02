import EventEmitter2 from 'eventemitter2';
import { Client, ClientConfig, Connection } from 'pg';
import { AbstractPlugin } from './output-plugins/abstract.plugin.js';

export interface ReplicationClientConfig extends ClientConfig {
  replication: 'database';
}

/** Return this object to start at a fresh slot's consistent_point. */
export interface BeforeSubscribePosition {
  /** PostgreSQL WAL position such as "0/16B6C50". Conflicts with an explicit uptoLsn. */
  startLsn: string;
}

/**
 * The `{}` alternative accepts any non-nullish value while preserving `startLsn`
 * suggestions in synchronous and asynchronous object literal returns.
 * For compile-time checking, use `return { startLsn: point } satisfies BeforeSubscribePosition`.
 * The service validates the LSN at runtime because the hook accepts arbitrary results.
 */
export type BeforeSubscribeResult = BeforeSubscribePosition | {} | null | undefined | void;

export interface LogicalReplicationConfig {
  /**
   * Runs after each connection opens and before START_REPLICATION on that client.
   * Await all setup queries and leave the service-owned client open.
   *
   * Only a non-null object containing `startLsn` selects a new position. Extra fields are allowed.
   * Other results, including a typical pg.QueryResult, preserve the explicit `uptoLsn`,
   * the remembered LSN or the default `0/00000000`, in that order.
   * An invalid LSN or a conflict with `uptoLsn` fails setup.
   *
   * Calling stop() or subscribing again cancels pending setup. The service ignores late
   * results and rejections, but work started by the hook may continue.
   */
  beforeSubscribe?: (
    client: Client,
    context: { slotName: string; pluginName: string }
  ) => BeforeSubscribeResult | Promise<BeforeSubscribeResult>;
  acknowledge?: {
    /**
     * If the value is false, acknowledge must be done manually.
     * Default: true
     */
    auto: boolean;
    /**
     * Acknowledge is performed every set time (sec). If 0, do not do it.
     * Default: 10
     */
    timeoutSeconds: 0 | 10 | number;
  };
  /**
   * Flow control (backpressure) configuration.
   * When enabled, the stream will be paused until the data handler completes,
   * preventing memory overflow when processing is slower than the incoming message rate.
   */
  flowControl?: {
    /**
     * If true, pause the stream until the data handler completes.
     * This enables backpressure support for async handlers.
     * Default: false
     */
    enabled: boolean;
  };
}

export interface LogicalReplicationService {
  on(event: 'error', listener: (err: Error) => void): this;
  on(event: 'data', listener: (lsn: string, log: any) => Promise<void> | void): this;
  on(event: 'start', listener: () => Promise<void> | void): this;
  on(event: 'acknowledge', listener: (lsn: string) => Promise<void> | void): this;
  on(
    event: 'heartbeat',
    listener: (lsn: string, timestamp: number, shouldRespond: boolean) => Promise<void> | void
  ): this;
}

export class LogicalReplicationService extends EventEmitter2 implements LogicalReplicationService {
  public readonly config: LogicalReplicationConfig;
  constructor(public readonly clientConfig: ClientConfig, config?: Partial<LogicalReplicationConfig>) {
    super();
    this.config = {
      beforeSubscribe: config?.beforeSubscribe,
      acknowledge: {
        auto: true,
        timeoutSeconds: 10,
        ...(config?.acknowledge || {}),
      },
      flowControl: {
        enabled: false,
        ...(config?.flowControl || {}),
      },
    };
  }

  private _lastLsn: string | null = null;
  public lastLsn(): string {
    return this._lastLsn || '0/00000000';
  }

  private _client: Client | null = null;
  private _connection: Connection | null = null;
  private generation = 0;
  private closing: Promise<void> = Promise.resolve();
  private cancelSetup?: () => void;

  private setupError?: (error: Error) => void;

  /** @deprecated Use beforeSubscribe for setup on the replication connection. */
  private async client(): Promise<[Client, Connection]> {
    const client = new Client({ ...this.clientConfig, replication: 'database' } as ReplicationClientConfig);
    this._client = client;
    if (this.setupError) client.on('error', this.setupError);
    await client.connect();
    const connection = (client as Client & { connection: Connection }).connection;
    if (this._client === client) this._connection = connection;
    return [client, connection];
  }

  // Capture before callers can replace either the instance or prototype method.
  private static readonly originalClient = LogicalReplicationService.prototype.client;
  private static warnedAboutClient = false;

  private _stop: boolean = true;
  public isStop(): boolean {
    return this._stop;
  }

  // Flow control (backpressure) queue
  private _messageQueue: Array<{ lsn: string; data: any }> = [];
  private _processing: boolean = false;

  public async stop(): Promise<this> {
    ++this.generation;
    this.cancelSetup?.();
    this.cancelSetup = undefined;
    this.setupError = undefined;
    this._stop = true;
    this._messageQueue = [];
    this._processing = false;
    this.checkStandbyStatus(false);

    // Concurrent stops share teardown. Never clean up a replacement client's listeners.
    const client = this._client;
    const connection = this._connection;
    this._client = null;
    this._connection = null;
    if (client) {
      this.closing = client.end().finally(() => {
        connection?.removeAllListeners();
        client.removeAllListeners();
      });
    }
    await this.closing;
    return this;
  }

  public async destroy(): Promise<this> {
    await this.stop();
    this.removeAllListeners();
    return this;
  }

  async subscribe(plugin: AbstractPlugin, slotName: string): Promise<this>;
  async subscribe(plugin: AbstractPlugin, slotName: string, uptoLsn: string): Promise<this>;
  /**
   * subscribe
   * @param plugin One of [TestDecodingPlugin, ]
   * @param slotName
   * @param uptoLsn
   */
  async subscribe(plugin: AbstractPlugin, slotName: string, uptoLsn?: string): Promise<this> {
    const stopped = this.stop();
    const generation = this.generation;
    const current = () => generation === this.generation;
    await stopped;
    if (!current()) return this;

    try {
      if (this.client !== LogicalReplicationService.originalClient && !LogicalReplicationService.warnedAboutClient) {
        LogicalReplicationService.warnedAboutClient = true;
        process.emitWarning(
          'Overriding LogicalReplicationService.client() is deprecated. Use beforeSubscribe instead.',
          'DeprecationWarning',
        );
      }
      // pg may leave connect() pending when end() interrupts the handshake.
      // Route setup errors through one promise even if a query rejects as well.
      let fail!: (error: Error) => void;
      const cancelled = new Promise<void>((resolve, reject) => {
        this.cancelSetup = resolve;
        fail = reject;
      });
      this.setupError = fail;
      const session = await Promise.race([cancelled, this.client()]);
      if (!current() || !session) return this;
      const [client, connection] = session;

      if (this.config.beforeSubscribe) {
        const result = await Promise.race([
          cancelled,
          this.config.beforeSubscribe(client, { slotName, pluginName: plugin.name }),
        ]);
        if (!current()) return this;
        if (result !== null && typeof result === 'object' && 'startLsn' in result) {
          if (uptoLsn !== undefined) throw new Error('Cannot specify both uptoLsn and beforeSubscribe startLsn');
          if (typeof result.startLsn !== 'string' || !/^[0-9a-f]{1,8}\/[0-9a-f]{1,8}$/i.test(result.startLsn))
            throw new Error('Invalid beforeSubscribe startLsn');
          uptoLsn = result.startLsn;
        }
      }
      this.cancelSetup = undefined;
      this.setupError = undefined;
      client.off('error', fail);
      client.on('error', (e) => {
        if (current()) this.emit('error', e);
      });
      let rejectParse!: (error: Error) => void;
      const parseFailure = new Promise<never>((_, reject) => (rejectParse = reject));
      let teardown: Promise<this> | undefined;
      this._lastLsn = uptoLsn || this._lastLsn;

      // check replicationStart
      connection.once('replicationStart', () => {
        if (!current()) return;
        this._stop = false;
        this.checkStandbyStatus(true);
        this.emit('start');
      });

      connection.on('copyData', ({ chunk: buffer }: { length: number; chunk: Buffer; name: string }) => {
        if (!current()) return;
        if (buffer[0] != 0x77 && buffer[0] != 0x6b) {
          console.warn('Unknown message', buffer[0]);
          return;
        }
        const lsn =
          buffer.readUInt32BE(1).toString(16).toUpperCase() + '/' + buffer.readUInt32BE(5).toString(16).toUpperCase();

        if (buffer[0] == 0x77) {
          // Keep application listener errors outside the decoder boundary.
          let data;
          try {
            data = plugin.parse(buffer.subarray(25));
          } catch (cause) {
            if (!current()) return;
            const error = cause instanceof Error ? cause : new Error('Plugin parse failed', { cause });
            // Settle before end() can settle the replication query. stop() invalidates
            // this generation synchronously, including any buffered copyData.
            rejectParse(error);
            teardown = this.stop();
            if (this.listenerCount('error')) this.emit('error', error);
            return;
          }
          if (!current()) return;
          if (this.config.flowControl!.enabled) {
            // Flow control enabled: queue the message and process sequentially
            this._messageQueue.push({ lsn, data });
            this._processQueue();
          } else {
            // Original behavior: emit immediately
            this.emit('data', lsn, data);
            if (current()) this._acknowledge(lsn);
          }
        } else if (buffer[0] == 0x6b) {
          // Primary keepalive message
          const timestamp = Math.floor(
            buffer.readUInt32BE(9) * 4294967.296 + buffer.readUInt32BE(13) / 1000 + 946684800000
          );
          const shouldRespond = !!buffer.readInt8(17);
          this.emit('heartbeat', lsn, timestamp, shouldRespond);
        }
        if (current()) this._lastLsn = lsn;
      });

      const replication = plugin.start(client, slotName, this.lastLsn()).catch((e) => {
        if ((current() && !this._stop) || !/Connection\s+terminated/i.test(e?.toString()))
          throw e;
      });
      return Promise.race([parseFailure, replication]).catch(async (error) => {
        // Preserve the decoder error even if the connection also fails to close.
        if (teardown) await teardown.catch(() => {});
        throw error;
      });
    } catch (e) {
      if (!current()) return this;
      await this.stop();
      if (this.listenerCount('error')) this.emit('error', e);
      throw e;
    }
  }

  private async _acknowledge(lsn: string) {
    if (!this.config.acknowledge!.auto) return;

    this.emit('acknowledge', lsn);
    await this.acknowledge(lsn);
  }

  /**
   * Process messages in the queue sequentially with backpressure support.
   * Pauses the stream while processing and resumes when the queue is empty.
   */
  private _processQueue(): void {
    if (this._processing || this._stop) return;
    this._processing = true;
    const generation = this.generation;

    // Pause the stream to prevent buffer overflow
    // @ts-ignore - accessing internal stream property
    this._connection?.stream?.pause?.();

    const processNext = async (): Promise<void> => {
      while (this._messageQueue.length > 0 && !this._stop) {
        const message = this._messageQueue.shift()!;

        try {
          // Wait for all listeners to complete (supports async handlers)
          await this.emitAsync('data', message.lsn, message.data);
          if (generation !== this.generation) return;
          await this._acknowledge(message.lsn);
        } catch (e) {
          if (generation === this.generation) this.emit('error', e);
        }
        if (generation !== this.generation) return;
      }

      this._processing = false;

      // Resume the stream when queue is empty
      if (!this._stop) {
        // @ts-ignore - accessing internal stream property
        this._connection?.stream?.resume?.();
      }
    };

    processNext();
  }

  private lastStandbyStatusUpdatedTime = 0;
  private checkStandbyStatusTimer: NodeJS.Timeout | null = null;
  private checkStandbyStatus(enable: boolean) {
    if (this.checkStandbyStatusTimer) {
      clearInterval(this.checkStandbyStatusTimer);
      this.checkStandbyStatusTimer = null;
    }
    const generation = this.generation;
    if (this.config.acknowledge!.timeoutSeconds > 0 && enable)
      this.checkStandbyStatusTimer = setInterval(async () => {
        if (generation !== this.generation || this._stop) return;

        if (
          this._lastLsn &&
          Date.now() - this.lastStandbyStatusUpdatedTime > this.config.acknowledge!.timeoutSeconds * 1000
        )
          await this.acknowledge(this._lastLsn);
      }, 1000);
  }

  /**
   * @param lsn
   * @param ping Request server to respond
   */
  public async acknowledge(lsn: string, ping: boolean = false): Promise<boolean> {
    if (this._stop) return false;
    this.lastStandbyStatusUpdatedTime = Date.now();

    const slice = lsn.split('/');
    const [upperWAL, lowerWAL]: [number, number] = [parseInt(slice[0], 16), parseInt(slice[1], 16)];

    // Timestamp as microseconds since midnight 2000-01-01
    const now = (BigInt(Date.now()) - BigInt(946684800000)) * BigInt(1000);

    // Keepalive and pgoutput commit LSNs already identify the exclusive end of WAL.
    // Adding one can acknowledge unwritten WAL and prevent failover slot synchronization.

    const response = Buffer.alloc(34);
    response.fill(0x72); // 'r'

    // Last WAL Byte + 1 received and written to disk locally
    response.writeUInt32BE(upperWAL, 1);
    response.writeUInt32BE(lowerWAL, 5);

    // Last WAL Byte + 1 flushed to disk in the standby
    response.writeUInt32BE(upperWAL, 9);
    response.writeUInt32BE(lowerWAL, 13);

    // Last WAL Byte + 1 applied in the standby
    response.writeUInt32BE(upperWAL, 17);
    response.writeUInt32BE(lowerWAL, 21);

    // Timestamp as microseconds since midnight 2000-01-01
    response.writeBigInt64BE(now, 25);

    // If 1, requests server to respond immediately - can be used to verify connectivity
    response.writeInt8(ping ? 1 : 0, 33);

    // @ts-ignore
    this._connection?.sendCopyFromChunk(response);

    return true;
  }
}
