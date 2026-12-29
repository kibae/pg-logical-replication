import { LogicalReplicationService } from '../logical-replication-service.js';
import { PgoutputPlugin } from '../output-plugins/pgoutput/index.js';
import { TestClientConfig } from './client-config.js';
import { sleep, TestClient } from './test-common.js';

jest.setTimeout(10_000);
const [slotName, decoderName] = ['slot_disconnect', 'pgoutput'];

describe('connection loss', () => {
  let client: TestClient;
  let service: LogicalReplicationService;

  beforeAll(async () => {
    client = await TestClient.New(slotName, decoderName);
  });

  afterEach(async () => {
    await service.destroy();
  });

  afterAll(async () => {
    await client.dropSlot();
    await client.end();
  });

  it('stops the service and its standby status timer', async () => {
    service = new LogicalReplicationService(TestClientConfig, { acknowledge: { auto: true, timeoutSeconds: 1 } });
    const errors: Error[] = [];
    service.on('error', (e) => {
      errors.push(e);
    });
    const plugin = new PgoutputPlugin({ protoVersion: 1, publicationNames: ['unused'] });
    const subscription = service.subscribe(plugin, slotName);
    subscription.catch(() => {});
    await sleep(200);
    expect(service.isStop()).toBe(false);

    await client.query(`SELECT pg_terminate_backend(active_pid) FROM pg_replication_slots WHERE slot_name = $1`, [
      slotName,
    ]);
    await expect(subscription).rejects.toThrow(/terminating connection/);
    await sleep(200);
    expect(errors).toHaveLength(1);
    expect(service.isStop()).toBe(true);

    const acknowledge = jest.spyOn(service, 'acknowledge');
    await sleep(2_100);
    expect(acknowledge).not.toHaveBeenCalled();

    // The same service can subscribe again.
    service.subscribe(plugin, slotName).catch(() => {});
    await sleep(200);
    expect(service.isStop()).toBe(false);
  });

  it('still rejects when the connection ends without an error message', async () => {
    service = new LogicalReplicationService(TestClientConfig);
    service.on('error', () => {});
    const plugin = new PgoutputPlugin({ protoVersion: 1, publicationNames: ['unused'] });
    const subscription = service.subscribe(plugin, slotName);
    subscription.catch(() => {});
    await sleep(200);
    (service as any)._connection.stream.destroy();
    await expect(subscription).rejects.toThrow(/Connection terminated unexpectedly/);
    await sleep(50);
    expect(service.isStop()).toBe(true);
  });
});
