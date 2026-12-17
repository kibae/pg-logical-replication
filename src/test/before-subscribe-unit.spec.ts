import { Client, Connection } from 'pg';
import {
  BeforeSubscribePosition,
  LogicalReplicationConfig,
  LogicalReplicationService,
  TestDecodingPlugin,
} from '../index.js';

const plugin = new TestDecodingPlugin();
let service: LogicalReplicationService;
function setup(beforeSubscribe?: LogicalReplicationConfig['beforeSubscribe']) {
  service = new LogicalReplicationService({}, { beforeSubscribe });
  jest.spyOn(Client.prototype, 'connect').mockImplementation(async () => {});
  jest.spyOn(Client.prototype, 'end').mockImplementation(async () => {});
  return jest.spyOn(plugin, 'start').mockResolvedValue(undefined);
}
afterEach(async () => {
  await service.destroy();
  jest.restoreAllMocks();
});

it('keeps the default, explicit and remembered LSN when setup returns void', async () => {
  const start = setup(async () => {});
  await service.subscribe(plugin, 'slot');
  await service.subscribe(plugin, 'slot', '1/2');
  await service.subscribe(plugin, 'slot');
  expect(start.mock.calls.map((call) => call[2])).toEqual(['0/00000000', '1/2', '1/2']);
});

it('rejects competing positions before starting replication', async () => {
  const start = setup(() => ({ startLsn: '1/2' }));
  await expect(service.subscribe(plugin, 'slot', '3/4')).rejects.toThrow(/both/);
  expect(start).not.toHaveBeenCalled();
  expect(Client.prototype.end).toHaveBeenCalledTimes(1);
});

it('rejects invalid setup positions', async () => {
  const start = setup(() => ({ startLsn: '1/2 extra' }));
  await expect(service.subscribe(plugin, 'slot')).rejects.toThrow(/Invalid/);
  expect(start).not.toHaveBeenCalled();
});

it('reports a client error and a rejected query only once', async () => {
  const error = new Error('disconnected');
  const errors = jest.fn();
  setup(async (client) => {
    client.emit('error', error);
    throw error;
  });
  service.on('error', errors);
  await expect(service.subscribe(plugin, 'slot')).rejects.toBe(error);
  expect(errors.mock.calls).toEqual([[error]]);
});

it.each([false, true])('cancels pending setup on stop (resubscribe = %s)', async (replace) => {
  let entered!: () => void;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => (entered = resolve));
  const gate = new Promise<void>((resolve) => (release = resolve));
  const start = setup(async (_, { slotName }) => {
    if (slotName === 'old') {
      entered();
      await gate;
      throw new Error('late failure');
    }
    return { startLsn: '1/2' };
  });
  const old = service.subscribe(plugin, 'old');
  await pending;
  expect(start).not.toHaveBeenCalled();
  if (replace) await service.subscribe(plugin, 'new');
  else await service.stop();
  release();
  await old;
  expect(start.mock.calls.map((call) => call.slice(1))).toEqual(replace ? [['new', '1/2']] : []);
  expect(Client.prototype.end).toHaveBeenCalledTimes(1);
});

it('settles a subscription stopped during the connection handshake', async () => {
  const start = setup();
  let entered!: () => void;
  const connecting = new Promise<void>((resolve) => (entered = resolve));
  jest.mocked(Client.prototype.connect).mockImplementation(() => {
    entered();
    return new Promise<void>(() => {});
  });
  const stream = service.subscribe(plugin, 'slot');
  await connecting;
  await service.stop();
  await stream;
  expect(start).not.toHaveBeenCalled();
});

it.each([undefined, null, false, 42, '0/FF', { rows: [] }])('ignores unrelated results (%p)', async (result) => {
  const start = setup(() => result);
  await service.subscribe(plugin, 'slot', '1/2');
  await service.subscribe(plugin, 'slot');
  expect(start.mock.calls.map((call) => call[2])).toEqual(['1/2', '1/2']);
});

it('reads startLsn from an async result with extra fields', async () => {
  const start = setup(async () => ({ startLsn: '3/4', rows: [] }));
  await service.subscribe(plugin, 'slot');
  expect(start.mock.calls[0][2]).toBe('3/4');
});

it('validates an explicitly present undefined startLsn', async () => {
  const start = setup(() => ({ startLsn: undefined }));
  await expect(service.subscribe(plugin, 'slot')).rejects.toThrow(/Invalid/);
  expect(start).not.toHaveBeenCalled();
});

it('keeps normal subscriptions silent and warns once for a prototype override', async () => {
  const warn = jest.spyOn(process, 'emitWarning').mockImplementation(() => {});
  const start = setup();
  await service.subscribe(plugin, 'slot');
  expect(warn).not.toHaveBeenCalled();
  const prototype = LogicalReplicationService.prototype as unknown as {
    client(): Promise<[Client, Connection]>;
  };
  const wrapped = jest.spyOn(prototype, 'client');
  await service.subscribe(plugin, 'slot');
  await service.subscribe(plugin, 'slot');
  expect(wrapped.mock.calls).toEqual([[], []]);
  expect(start).toHaveBeenCalledTimes(3);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('beforeSubscribe'), 'DeprecationWarning');
});

it('exposes a typed position and accepts callbacks with unrelated result types', () => {
  const position: BeforeSubscribePosition = { startLsn: '1/2' };
  // @ts-expect-error Explicit position annotations require a string even though hooks allow arbitrary values.
  const invalid: BeforeSubscribePosition = { startLsn: 123 };
  expect(invalid.startLsn).toBe(123);
  const callbacks: LogicalReplicationConfig['beforeSubscribe'][] = [
    () => position,
    async () => ({ startLsn: '1/2', extra: true }),
    (): unknown => null,
    async (): Promise<unknown> => null,
    () => Symbol(),
    () => 1n,
    () => {},
    (client) => client.query('SHOW server_version_num'),
  ];
  expect(callbacks).toHaveLength(8);
});
