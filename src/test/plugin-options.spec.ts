import type { Client } from 'pg';
import { LogicalReplicationService } from '../logical-replication-service.js';
import { Pgoutput, PgoutputPlugin } from '../output-plugins/pgoutput/index.js';
import { Wal2JsonPlugin } from '../output-plugins/wal2json/wal2json-plugin.js';
import { TestClientConfig } from './client-config.js';
import { sleep, TestClient } from './test-common.js';

jest.setTimeout(10_000);

describe('plugin option values', () => {
  let client: TestClient;
  let service: LogicalReplicationService;

  beforeEach(() => {
    service = new LogicalReplicationService(TestClientConfig);
  });

  afterEach(async () => {
    await service.destroy();
    await client.query(`DROP TABLE IF EXISTS "it's", "its"`);
    await client.query(`DROP PUBLICATION IF EXISTS "o'pub"`);
    await client.dropSlot();
    await client.end();
  });

  it('accepts an escaped single quote in wal2json table filters', async () => {
    client = await TestClient.New('slot_options_wal2json', 'wal2json');
    await client.query(`CREATE TABLE "it's" (id int PRIMARY KEY); CREATE TABLE "its" (id int PRIMARY KEY)`);
    const tables: string[] = [];
    service.on('data', (_, log) => {
      tables.push(...log.change.map((change: any) => change.table));
    });
    const subscription = service.subscribe(new Wal2JsonPlugin({ addTables: "public.it\\'s" }), client.slotName);
    await Promise.race([subscription, sleep(200)]);

    await client.query(`INSERT INTO "it's" VALUES (1); INSERT INTO "its" VALUES (1)`);
    await sleep(300);
    expect(tables).toEqual(["it's"]);
  });

  it('leaves undefined wal2json options at their default', async () => {
    client = await TestClient.New('slot_options_undefined', 'wal2json');
    await client.query(`CREATE TABLE "its" (id int PRIMARY KEY)`);
    const changes: any[] = [];
    service.on('data', (_, log) => {
      changes.push(...log.change);
    });
    const plugin = new Wal2JsonPlugin({ filterTables: undefined, includeTypes: undefined });
    await Promise.race([service.subscribe(plugin, client.slotName), sleep(200)]);

    await client.query(`INSERT INTO "its" VALUES (1)`);
    await sleep(300);
    expect(changes).toMatchObject([{ table: 'its', columntypes: ['integer'] }]);
  });

  it('accepts a single quote in a pgoutput publication name', async () => {
    client = await TestClient.New('slot_options_pgoutput', 'pgoutput');
    await client.query(`CREATE TABLE "its" (id int PRIMARY KEY)`);
    await client.query(`CREATE PUBLICATION "o'pub" FOR TABLE "its"`);
    await client.createSlot();
    const tags: string[] = [];
    service.on('data', (_, log: Pgoutput.Message) => {
      tags.push(log.tag);
    });
    const plugin = new PgoutputPlugin({ protoVersion: 1, publicationNames: ["o'pub"] });
    await Promise.race([service.subscribe(plugin, client.slotName), sleep(200)]);

    await client.query(`INSERT INTO "its" VALUES (1)`);
    await sleep(300);
    expect(tags).toEqual(['begin', 'relation', 'insert', 'commit']);
  });
});

describe('START_REPLICATION commands', () => {
  const start = 'START_REPLICATION SLOT "slot" LOGICAL 0/0';

  async function command(plugin: Wal2JsonPlugin | PgoutputPlugin): Promise<string> {
    const query = jest.fn();
    await plugin.start({ query } as unknown as Client, 'slot', '0/0');
    expect(query).toHaveBeenCalledTimes(1);
    return query.mock.calls[0][0];
  }

  it('preserves explicit false and empty string options', async () => {
    const plugin = new Wal2JsonPlugin({ includeTypes: false, filterTables: '' });
    expect(await command(plugin)).toBe(`${start} ("include-types" 'off' , "filter-tables" '')`);
  });

  it('omits the option list when all values are undefined', async () => {
    const plugin = new Wal2JsonPlugin({ includeTypes: undefined, filterTables: undefined });
    expect(await command(plugin)).toBe(start);
  });

  it('doubles every quote and preserves wal2json filter escapes', async () => {
    const plugin = new Wal2JsonPlugin({ addTables: "public.a\\'b\\'c" });
    expect(await command(plugin)).toBe(`${start} ("add-tables" 'public.a\\''b\\''c')`);
  });

  it('doubles every quote across publication names', async () => {
    const plugin = new PgoutputPlugin({ protoVersion: 1, publicationNames: ["a'b", "c'd"] });
    expect(await command(plugin)).toBe(`${start} (proto_version '1', publication_names 'a''b,c''d', messages 'false')`);
  });
});
