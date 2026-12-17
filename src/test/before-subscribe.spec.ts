import { Client, Connection, escapeIdentifier } from 'pg';
import { LogicalReplicationService, Pgoutput, PgoutputPlugin } from '../index.js';
import { TestClientConfig } from './client-config.js';
import { sleep } from './test-common.js';

const slot = 'hook_pgoutput';
const observer = new Client(TestClientConfig);
const plugin = new PgoutputPlugin({ protoVersion: 1, publicationNames: ['hook_pub'], messages: true });
let service: LogicalReplicationService;

beforeAll(async () => {
  await observer.connect();
  await observer.query('CREATE PUBLICATION hook_pub');
});
afterEach(async () => {
  await service.destroy();
  jest.restoreAllMocks();
});
afterAll(async () => {
  await observer.query('DROP PUBLICATION hook_pub');
  await observer.end();
});

async function expectDropped() {
  // The backend may still be processing the socket close.
  for (let i = 0; i < 100; i++) {
    const { rowCount } = await observer.query('SELECT FROM pg_replication_slots WHERE slot_name = $1', [slot]);
    if (!rowCount) return;
    await sleep(20);
  }
  throw new Error('Temporary slot still exists');
}

async function createSlot(client: Client, { slotName, pluginName }: { slotName: string; pluginName: string }) {
  const version = await client.query('SHOW server_version_num');
  const snapshot = Number(version.rows[0].server_version_num) >= 150000 ? "(SNAPSHOT 'nothing')" : 'NOEXPORT_SNAPSHOT';
  const result = await client.query(
    `CREATE_REPLICATION_SLOT ${escapeIdentifier(slotName)} TEMPORARY LOGICAL ${escapeIdentifier(pluginName)} ${snapshot}`,
  );
  return { startLsn: result.rows[0].consistent_point as string };
}

it('creates and streams from a fresh temporary slot on each connection', async () => {
  const setup = jest.fn(createSlot);
  const start = jest.spyOn(plugin, 'start');
  service = new LogicalReplicationService(TestClientConfig, { beforeSubscribe: setup });
  for (let i = 0; i < 2; i++) {
    const started = service.waitFor('start', 5000);
    const stream = service.subscribe(plugin, slot);
    await Promise.race([started, stream]);
    expect(setup.mock.calls[i][1]).toEqual({ slotName: slot, pluginName: plugin.name });
    expect(start.mock.calls[i][0]).toBe(setup.mock.calls[i][0]);
    expect(start.mock.calls[i][2]).toBe((await setup.mock.results[i].value).startLsn);
    const { rows } = await observer.query('SELECT temporary, active FROM pg_replication_slots WHERE slot_name = $1', [
      slot,
    ]);
    expect(rows).toEqual([{ temporary: true, active: true }]);
    const data = service.waitFor('data', {
      timeout: 5000,
      handleError: false,
      Promise,
      overload: false,
      filter: (_, m: Pgoutput.Message) => m.tag === 'message' && m.prefix === 'hook126',
    });
    await observer.query("SELECT pg_logical_emit_message(true, 'hook126', $1::text)", [String(i)]);
    const [, message] = await data;
    expect(Buffer.from(message.content).toString()).toBe(String(i));
    await service.stop();
    await stream;
    await expectDropped();
  }
  expect(setup.mock.calls[0][0]).not.toBe(setup.mock.calls[1][0]);
}, 20000);

it('rejects once and releases the slot when setup fails', async () => {
  const failure = new Error('setup failed');
  const errors = jest.fn();
  const start = jest.spyOn(plugin, 'start');
  service = new LogicalReplicationService(TestClientConfig, {
    beforeSubscribe: async (client, context) => {
      await createSlot(client, context);
      throw failure;
    },
  });
  service.on('error', errors);
  await expect(service.subscribe(plugin, slot)).rejects.toBe(failure);
  expect(errors.mock.calls).toEqual([[failure]]);
  expect(service.isStop()).toBe(true);
  expect(start).not.toHaveBeenCalled();
  await expectDropped();
});

it('accepts a query promise directly and preserves the explicit LSN', async () => {
  const start = jest.spyOn(plugin, 'start').mockResolvedValue(undefined);
  service = new LogicalReplicationService(TestClientConfig, {
    beforeSubscribe: (client) => client.query('SHOW server_version_num'),
  });
  await service.subscribe(plugin, slot, '1/2');
  expect(start.mock.calls[0][2]).toBe('1/2');
});

it('supports the #126 instance wrapper on the streaming session and warns once', async () => {
  const warn = jest.spyOn(process, 'emitWarning').mockImplementation(() => {});
  const start = jest.spyOn(plugin, 'start');
  service = new LogicalReplicationService(TestClientConfig);
  type PrivateClientMethod = () => Promise<[Client, Connection]>;
  const exposed = service as unknown as { client: PrivateClientMethod };
  const original = exposed.client.bind(service);
  exposed.client = async () => {
    const [client, connection] = await original();
    await createSlot(client, { slotName: slot, pluginName: plugin.name });
    return [client, connection];
  };
  for (let i = 0; i < 2; i++) {
    const started = service.waitFor('start', 5000);
    const stream = service.subscribe(plugin, slot);
    await Promise.race([started, stream]);
    expect(service.isStop()).toBe(false);
    await service.stop();
    await stream;
    await expectDropped();
  }
  expect(start).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('beforeSubscribe'), 'DeprecationWarning');
}, 15000);
