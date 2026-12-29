import { LogicalReplicationService } from '../logical-replication-service.js';
import { Pgoutput, PgoutputPlugin } from '../output-plugins/pgoutput/index.js';
import { TestClientConfig } from './client-config.js';
import { sleep, TestClient } from './test-common.js';

jest.setTimeout(15_000);
const [slotName, decoderName, publicationName] = ['slot_flow_position', 'pgoutput', 'flow_position_pub'];

describe('flowControl position', () => {
  let client: TestClient;
  let service: LogicalReplicationService;
  const plugin = () => new PgoutputPlugin({ protoVersion: 1, publicationNames: [publicationName] });

  /** Record the inserted ids. The handler for `blockedId` waits for `release`. */
  const collect = (target: LogicalReplicationService, ids: number[], blockedId?: number, release?: Promise<void>) =>
    target.on('data', async (_: string, log: Pgoutput.Message) => {
      if (log.tag !== 'insert') return;
      if (log.new.id === blockedId) await release;
      ids.push(log.new.id);
    });

  beforeEach(async () => {
    client = await TestClient.New(slotName, decoderName);
    await client.query(`CREATE TABLE flow_position (id int PRIMARY KEY)`);
    await client.query(`CREATE PUBLICATION "${publicationName}" FOR TABLE flow_position`);
  });

  afterEach(async () => {
    await service.destroy();
    await client.query(`DROP PUBLICATION "${publicationName}"`);
    await client.query(`DROP TABLE flow_position`);
    await client.dropSlot();
    await client.end();
  });

  it('does not acknowledge queued messages with the periodic standby status', async () => {
    const consumer = new LogicalReplicationService(TestClientConfig, {
      flowControl: { enabled: true },
      acknowledge: { auto: true, timeoutSeconds: 1 },
    });
    service = consumer;
    collect(consumer, [], 1, new Promise(() => {}));
    consumer.subscribe(plugin(), slotName).catch(() => {});
    await sleep(200);
    for (const id of [1, 2, 3]) await client.query(`INSERT INTO flow_position VALUES (${id})`);
    await sleep(2_500);
    await consumer.destroy();

    // A new process has no remembered LSN and starts at the slot's confirmed position.
    const ids: number[] = [];
    service = new LogicalReplicationService(TestClientConfig);
    collect(service, ids);
    service.subscribe(plugin(), slotName).catch(() => {});
    await sleep(500);
    expect(ids).toEqual([1, 2, 3]);
  });

  it('receives queued messages again after stop() and subscribe()', async () => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const ids: number[] = [];
    service = new LogicalReplicationService(TestClientConfig, {
      flowControl: { enabled: true },
      acknowledge: { auto: true, timeoutSeconds: 0 },
    });
    collect(service, ids, 2, released);
    service.subscribe(plugin(), slotName).catch(() => {});
    await sleep(200);
    for (const id of [1, 2, 3]) await client.query(`INSERT INTO flow_position VALUES (${id})`);
    await sleep(300);
    expect(ids).toEqual([1]);

    await service.stop();
    release();
    await sleep(50);
    ids.length = 0;
    service.subscribe(plugin(), slotName).catch(() => {});
    await sleep(500);
    expect(ids).toEqual([2, 3]);
  });

  it('keeps sending standby status updates while the first message is handled', async () => {
    service = new LogicalReplicationService(TestClientConfig, {
      flowControl: { enabled: true },
      acknowledge: { auto: true, timeoutSeconds: 1 },
    });
    Object.assign(service, { _stop: false });
    const acknowledge = jest.spyOn(service, 'acknowledge').mockResolvedValue(true);
    (service as any).checkStandbyStatus(true);
    await sleep(1_100);
    expect(acknowledge).toHaveBeenCalledWith('0/00000000');
  });
});
