import { Client, Connection } from 'pg';
import { LogicalReplicationService, TestDecodingPlugin } from '../index.js';

type Wire = Connection & { sendCopyFromChunk(chunk: Buffer): void };

function frame(position: number, kind = 0x77) {
  const chunk = Buffer.alloc(25);
  chunk[0] = kind;
  chunk.writeUInt32BE(position, 5);
  return { chunk };
}

describe.each([false, true])('decoder errors with flow control %s', (enabled) => {
  const plugin = new TestDecodingPlugin();
  let service: LogicalReplicationService;
  const failure = new Error('Decoder failed');

  beforeEach(() => {
    jest.useFakeTimers();
    service = new LogicalReplicationService({}, { flowControl: { enabled } });
    jest.spyOn(Client.prototype, 'connect').mockImplementation(async () => {});
    jest.spyOn(Client.prototype, 'end').mockImplementation(async () => {});
    jest.spyOn(plugin, 'parse').mockImplementation(() => {
      throw failure;
    });
  });

  afterEach(async () => {
    await service.destroy();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  function start(queryResult = new Promise<void>(() => {})) {
    let ready!: (connection: Wire) => void;
    const opened = new Promise<Wire>((resolve) => (ready = resolve));
    const query = jest.spyOn(plugin, 'start').mockImplementation((client) => {
      const connection = (client as Client & { connection: Wire }).connection;
      jest.spyOn(connection, 'sendCopyFromChunk').mockImplementation(() => {});
      connection.emit('replicationStart');
      ready(connection);
      return queryResult;
    });
    const subscription = service.subscribe(plugin, 'slot');
    return { opened, subscription, query };
  }

  it('rejects without an error listener even if closing the client settles the query', async () => {
    let reject!: (error: Error) => void;
    const { opened, subscription } = start(new Promise<void>((_, fail) => (reject = fail)));
    jest.mocked(Client.prototype.end).mockImplementation(async () => {
      reject(new Error('Connection terminated'));
    });
    const connection = await opened;
    connection.emit('copyData', frame(1));
    await expect(subscription).rejects.toBe(failure);
    expect(service.isStop()).toBe(true);
    expect(service.lastLsn()).toBe('0/00000000');
    expect(Client.prototype.end).toHaveBeenCalledTimes(1);
  });

  if (enabled) {
    it('drops queued records and ignores late handler rejection after decoder shutdown', async () => {
      let reject!: (error: Error) => void;
      const pending = new Promise<void>((_, fail) => (reject = fail));
      const errors = jest.fn();
      const handler = jest.fn(() => pending);
      service.on('data', handler).on('error', errors);
      jest.mocked(plugin.parse).mockReturnValueOnce('first').mockReturnValueOnce('queued');
      const { opened, subscription } = start();
      const connection = await opened;
      connection.emit('copyData', frame(1));
      connection.emit('copyData', frame(2));
      connection.emit('copyData', frame(3));
      await expect(subscription).rejects.toBe(failure);
      reject(new Error('Late handler error'));
      await jest.advanceTimersByTimeAsync(12000);
      expect(errors.mock.calls).toEqual([[failure]]);
      expect(connection.sendCopyFromChunk).not.toHaveBeenCalled();
      expect(handler).toHaveBeenCalledTimes(1);
    });
  }

  it('ignores buffered frames and late work across a new subscription', async () => {
    const errors = jest.fn();
    const ack = jest.fn();
    let release!: () => void;
    const pending = new Promise<void>((resolve) => (release = resolve));
    const handler = jest.fn(() => pending);
    service.on('error', errors).on('acknowledge', ack).on('data', handler);
    jest.mocked(plugin.parse).mockReturnValueOnce('first');
    const { opened, subscription, query } = start();
    const old = await opened;
    old.emit('copyData', frame(1));
    old.emit('copyData', frame(2));
    expect(service.isStop()).toBe(true);
    old.emit('copyData', frame(3));
    old.emit('copyData', frame(4, 0x6b));
    query.mock.calls[0][0].emit('error', new Error('Closing'));
    expect(jest.getTimerCount()).toBe(0);
    const next = start();
    await expect(subscription).rejects.toBe(failure);
    const connection = await next.opened;
    expect(next.query.mock.calls[1][2]).toBe('0/1');
    release();
    await jest.advanceTimersByTimeAsync(1000);
    expect(errors.mock.calls).toEqual([[failure]]);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(plugin.parse).toHaveBeenCalledTimes(2);
    expect(ack.mock.calls).toEqual(enabled ? [] : [['0/1']]);
    expect(old.sendCopyFromChunk).toHaveBeenCalledTimes(enabled ? 0 : 1);
    expect(service.lastLsn()).toBe('0/1');
    expect(service.isStop()).toBe(false);
    jest.mocked(plugin.parse).mockReturnValueOnce('next');
    connection.emit('copyData', frame(5));
    await jest.advanceTimersByTimeAsync(0);
    expect(ack).toHaveBeenLastCalledWith('0/5');
    expect(service.lastLsn()).toBe('0/5');
  });
});
