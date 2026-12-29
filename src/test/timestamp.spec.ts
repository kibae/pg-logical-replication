import { LogicalReplicationService } from '../logical-replication-service.js';
import { PgoutputPlugin } from '../output-plugins/pgoutput/index.js';
import { TestClientConfig } from './client-config.js';
import { sleep, TestClient } from './test-common.js';

jest.setTimeout(10_000);
const [slotName, decoderName] = ['slot_timestamp', 'pgoutput'];

describe('protocol timestamps', () => {
  let client: TestClient;
  let service: LogicalReplicationService;

  beforeAll(async () => {
    client = await TestClient.New(slotName, decoderName);
  });

  afterAll(async () => {
    await service.destroy();
    await client.dropSlot();
    await client.end();
  });

  it('reports the current time in heartbeats and standby status updates', async () => {
    service = new LogicalReplicationService(TestClientConfig, { acknowledge: { auto: false, timeoutSeconds: 0 } });
    const heartbeat = new Promise<number>((resolve) => service.on('heartbeat', (_, timestamp) => resolve(timestamp)));
    service.subscribe(new PgoutputPlugin({ protoVersion: 1, publicationNames: ['unused'] }), slotName).catch(() => {});

    const now = Number((await client.query(`SELECT extract(epoch FROM now()) * 1000 AS now`)).rows[0].now);
    expect(Math.abs((await heartbeat) - now)).toBeLessThan(60_000);

    await service.acknowledge('0/0');
    await sleep(200);
    const { rows } = await client.query(
      `SELECT abs(extract(epoch FROM now() - r.reply_time)) AS skew
         FROM pg_stat_replication r JOIN pg_replication_slots s ON s.active_pid = r.pid
        WHERE s.slot_name = $1`,
      [slotName]
    );
    expect(Number(rows[0].skew)).toBeLessThan(60);
  });
});
