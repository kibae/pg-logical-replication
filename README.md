# pg-logical-replication

- [PostgreSQL Logical Replication](https://www.postgresql.org/docs/current/logical-replication.html) client for node.js(
  `>=22.0.0`)
- Supported plugins
    - [pgoutput](https://www.postgresql.org/docs/current/protocol-logicalrep-message-formats.html) (Native to
      PostgreSQL, Recommended)
        - Use the pgoutput plugin to process huge transactions.
    - [wal2json](https://github.com/eulerto/wal2json)
    - [decoderbufs](https://github.com/debezium/postgres-decoderbufs)
    - [test_decoding](https://www.postgresql.org/docs/current/test-decoding.html) (Not recommended)
- [Document for old version(1.x)](https://github.com/kibae/pg-logical-replication/blob/master/README-1.x.md)

[![NPM Version](https://badge.fury.io/js/pg-logical-replication.svg)](https://www.npmjs.com/package/pg-logical-replication)
[![License](https://img.shields.io/github/license/kibae/pg-logical-replication)](https://github.com/kibae/pg-logical-replication/blob/main/LICENSE)

| PostgreSQL Versions | on Node.js 22, 24, 26                                                                                                                                                                                                        |
|---------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| PostgreSQL 14       | [![Node.js(22, 24, 26) w/Postgres 14](https://github.com/kibae/pg-logical-replication/actions/workflows/nodejs-pgsql14.yml/badge.svg)](https://github.com/kibae/pg-logical-replication/actions/workflows/nodejs-pgsql14.yml) |
| PostgreSQL 15       | [![Node.js(22, 24, 26) w/Postgres 15](https://github.com/kibae/pg-logical-replication/actions/workflows/nodejs-pgsql15.yml/badge.svg)](https://github.com/kibae/pg-logical-replication/actions/workflows/nodejs-pgsql15.yml) |
| PostgreSQL 16       | [![Node.js(22, 24, 26) w/Postgres 16](https://github.com/kibae/pg-logical-replication/actions/workflows/nodejs-pgsql16.yml/badge.svg)](https://github.com/kibae/pg-logical-replication/actions/workflows/nodejs-pgsql16.yml) |
| PostgreSQL 17       | [![Node.js(22, 24, 26) w/Postgres 17](https://github.com/kibae/pg-logical-replication/actions/workflows/nodejs-pgsql17.yml/badge.svg)](https://github.com/kibae/pg-logical-replication/actions/workflows/nodejs-pgsql17.yml) |
| PostgreSQL 18       | [![Node.js(22, 24, 26) w/Postgres 18](https://github.com/kibae/pg-logical-replication/actions/workflows/nodejs-pgsql18.yml/badge.svg)](https://github.com/kibae/pg-logical-replication/actions/workflows/nodejs-pgsql18.yml) |
| PostgreSQL 19       | [![Node.js(22, 24, 26) w/Postgres 19](https://github.com/kibae/pg-logical-replication/actions/workflows/nodejs-pgsql19.yml/badge.svg)](https://github.com/kibae/pg-logical-replication/actions/workflows/nodejs-pgsql19.yml) |

## 1. Install

- **pg-logical-replication** depends on [pg(node-postgres) >= 6.2.2](https://github.com/brianc/node-postgres)
  and [eventemitter2](https://www.npmjs.com/package/eventemitter2)

```sh
$ npm install pg-logical-replication
```

### Upgrading to 2.6.0

- Upgrade to Node.js 22 or later before installing 2.6.0.
- `acknowledge(lsn)` now sends the supplied position unchanged. Pass the exclusive end of durably processed WAL and remove any `-1` compensation for the previous behavior.
- For transaction-end checkpoints, use pgoutput's `commitEndLsn` or wal2json's `nextlsn` (enable `includeLsn: true`). The LSN passed to a wal2json `data` handler is not necessarily the transaction end.
- Method signatures and replication configuration options remain unchanged. See the [changelog](CHANGELOG.md) for details.

## 2. Usage

- This is an example using `wal2json`. A replication slot(`test_slot_wal2json`) must be created on the PostgreSQL
  server.
    - `SELECT * FROM pg_create_logical_replication_slot('test_slot_wal2json', 'wal2json')`

```typescript
const slotName = 'test_slot_wal2json';

const service = new LogicalReplicationService(
  /**
   * node-postgres Client options for connection
   * https://github.com/DefinitelyTyped/DefinitelyTyped/blob/master/types/pg/index.d.ts#L16
   */
  {
    database: 'playground',
    // ...
  },
  /**
   * Logical replication service config
   * https://github.com/kibae/pg-logical-replication/blob/main/src/logical-replication-service.ts#L9
   */
  {
    acknowledge: {
      auto: true,
      timeoutSeconds: 10
    }
  }
)

// `TestDecodingPlugin` for test_decoding and `ProtocolBuffersPlugin` for decoderbufs are also available.
const plugin = new Wal2JsonPlugin({
  /**
   * Plugin options for wal2json
   * https://github.com/kibae/pg-logical-replication/blob/main/src/output-plugins/wal2json/wal2json-plugin-options.type.ts
   */
  //...
});

/**
 * Wal2Json.Output
 * https://github.com/kibae/pg-logical-replication/blob/main/src/output-plugins/wal2json/wal2json-plugin-output.type.ts
 */
service.on('data', (lsn: string, log: Wal2Json.Output) => {
  // Do something what you want.
  // log.change.filter((change) => change.kind === 'insert').length;
});

// Start subscribing to data change events.
(function proc() {
  service.subscribe(plugin, slotName)
    .catch((e) => {
      console.error(e);
    })
    .then(() => {
      setTimeout(proc, 100);
    });
})();
```

----

## 3. LogicalReplicationService

### 3-1. `Constructor(clientConfig: ClientConfig, config?: Partial<LogicalReplicationConfig>)`

```typescript
const service = new LogicalReplicationService({
  /**
   * node-postgres Client options for connection
   * https://github.com/DefinitelyTyped/DefinitelyTyped/blob/master/types/pg/index.d.ts#L16
   */
  clientConfig: {
    user? : string | undefined;
    database? : string | undefined;
    password? : string | (() => string | Promise<string>) | undefined;
    port? : number | undefined;
    host? : string | undefined;
    connectionString? : string | undefined;
    keepAlive? : boolean | undefined;
    stream? : stream.Duplex | undefined;
    statement_timeout? : false | number | undefined;
    parseInputDatesAsUTC? : boolean | undefined;
    ssl? : boolean | ConnectionOptions | undefined;
    query_timeout? : number | undefined;
    keepAliveInitialDelayMillis? : number | undefined;
    idle_in_transaction_session_timeout? : number | undefined;
    application_name? : string | undefined;
    connectionTimeoutMillis? : number | undefined;
    types? : CustomTypesConfig | undefined;
    options? : string | undefined;
  },
  /**
   * Logical replication service config
   * https://github.com/kibae/pg-logical-replication/blob/main/src/logical-replication-service.ts#L9
   */
  config? : Partial<{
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
       * Periodically sends standby status (keepalive) to PostgreSQL.
       * When auto is true, also advances the WAL flush position.
       * Set to 0 to disable. Default: 10
       */
      timeoutSeconds: 0 | 10 | number;
    };
    flowControl?: {
      /**
       * If true, pause the stream until the data handler completes.
       * This enables backpressure support for async handlers.
       * Default: false
       */
      enabled: boolean;
    };
  }>
})
```

### 3-2. `subscribe(plugin: AbstractPlugin, slotName: string, uptoLsn?: string): Promise<this>`

- **Receive changes from the server.**
- `plugin` [output plugins](#4-output-plugins).
- `slotName` Logical replication slot name. You can create slot
  via [pg_create_logical_replication_slot](https://www.postgresql.org/docs/current/logicaldecoding-walsender.html)
  function.
- `uptoLsn` (optional) The starting point of the data to be streamed.

#### Temporary slots with `beforeSubscribe` (2.7.0)

On every subscription the service connects a new `pg.Client`, awaits the optional hook,
then starts replication on that same client. The service owns the client and closes it on
`stop()`. Finish all setup queries inside the hook and leave the client open.

The exported `BeforeSubscribeResult` type keeps `startLsn` visible in object literal
completions while allowing unrelated results. For compile-time checks on the position,
use the exported `BeforeSubscribePosition` interface, for example
`return { startLsn: point } satisfies BeforeSubscribePosition`. An unannotated hook can
return any value, so the service validates a supplied position at runtime.

**Migrating from the #126 workaround.** Move the setup query from your private
`client()` wrapper to `beforeSubscribe` and remove the wrapper. Overriding the private
method on an instance or its prototype is deprecated and triggers a single
`DeprecationWarning` per loaded copy of the library. Regular subscriptions are silent.

This example assumes an existing publication named `my_pub` and a role with replication privileges.
Use trusted slot and publication names. Quote both identifiers in the replication command with
`escapeIdentifier` because query parameters cannot represent identifiers.

```typescript
import { escapeIdentifier } from 'pg';
import { LogicalReplicationService, PgoutputPlugin } from 'pg-logical-replication';

const service = new LogicalReplicationService(dbConfig, {
  async beforeSubscribe(client, { slotName, pluginName }) {
    const version = await client.query('SHOW server_version_num');
    const snapshot = Number(version.rows[0].server_version_num) >= 150000
      ? "(SNAPSHOT 'nothing')"
      : 'NOEXPORT_SNAPSHOT';
    const result = await client.query(
      `CREATE_REPLICATION_SLOT ${escapeIdentifier(slotName)} TEMPORARY
       LOGICAL ${escapeIdentifier(pluginName)} ${snapshot}`
    );
    return { startLsn: result.rows[0].consistent_point };
  },
});

const plugin = new PgoutputPlugin({ protoVersion: 1, publicationNames: ['my_pub'] });
service.on('data', (lsn, message) => console.log(lsn, message));
await service.subscribe(plugin, 'my_temp_slot');
```

The [runnable example](examples/temporary-slot.cjs) disables snapshot export using
[PostgreSQL 14 syntax](https://www.postgresql.org/docs/14/protocol-replication.html)
or the [PostgreSQL 15+ option list](https://www.postgresql.org/docs/15/protocol-replication.html).
The returned `consistent_point` is the new slot's starting LSN. PostgreSQL drops the temporary
slot when the session ends. **Changes made while disconnected are missed** when you subscribe
again. Use a persistent slot if you need to resume across disconnects.

- A synchronous or asynchronous hook may return any value. The service awaits the result
  and ignores `undefined`, `null`, primitives and objects without `startLsn` (including a
  typical `pg.QueryResult`). In those cases it uses the explicit `uptoLsn`, the last
  remembered LSN, or `0/00000000`, in that order.
- Only a non-null object containing `startLsn` overrides the remembered position.
  Extra fields are allowed. Supplying both `uptoLsn` and
  `startLsn`, or returning an invalid LSN, fails setup.
- If setup throws or rejects, the service closes the connection, emits one `error` event
  when a listener is registered, and rejects `subscribe()` with the error. Catch the promise
  even when listening for errors. The `start` event signals that streaming has begun.
- Calling `stop()` or subscribing again during setup cancels that subscription. The service
  ignores late hook results. Any other work the hook started may still run.

### 3-3. `acknowledge(lsn: string): Promise<boolean>`

- After processing the data, it signals the PostgreSQL server that it is OK to clear the WAL log.
- `lsn` is the exclusive end position of durably processed WAL. It is sent unchanged in the written, flushed, and applied fields of the standby status update.
- Usually this is done **automatically**.
- Manually use only when `new LogicalReplicationService({}, {acknowledge: {auto: false}})`.

**Manual acknowledge example:**

```typescript
const service = new LogicalReplicationService(clientConfig, {
  acknowledge: {
    auto: false,      // Disable automatic acknowledgement
    timeoutSeconds: 0 // Disable periodic standby status as well
  }
});

service.on('data', async (lsn: string, log: Wal2Json.Output) => {
  try {
    // Process the change
    await processChange(log);

    // Manually acknowledge only after successful processing.
    // PostgreSQL will not advance the replication slot until this is called.
    await service.acknowledge(lsn);
  } catch (err) {
    // If you don't acknowledge, PostgreSQL will re-send this change on reconnect.
    console.error('Failed to process, skipping ack:', err);
  }
});
```

> **Note:** When `auto: false`, `timeoutSeconds` still sends periodic standby status (keepalive) to PostgreSQL to maintain the connection, but does **not** advance the WAL flush position. Set `timeoutSeconds: 0` to disable keepalive entirely.

### 3-4. Flow Control (Backpressure)

When processing messages takes longer than the rate at which PostgreSQL sends them, the internal buffer can grow
indefinitely, leading to memory issues (OOM). The `flowControl` option enables backpressure support to prevent this.

```typescript
const service = new LogicalReplicationService(clientConfig, {
  acknowledge: { auto: true, timeoutSeconds: 10 },
  flowControl: { enabled: true }  // Enable backpressure support
});

// Now async handlers are fully supported - the stream pauses until processing completes
service.on('data', async (lsn: string, log: Pgoutput.Message) => {
  await someSlowAsyncOperation(log);  // Safe: next message waits for this to complete
});
```

**How it works:**
- When `flowControl.enabled` is `true`, the stream is paused while processing each message
- Messages are queued and processed sequentially
- The stream resumes only after the handler (including async operations) completes
- This prevents memory overflow when handlers are slower than the incoming message rate

**Default behavior:**
- `flowControl.enabled` defaults to `false` for backward compatibility
- When disabled, messages are emitted immediately without waiting for handler completion

### 3-5. Event

- `on(event: 'start', listener: () => Promise<void> | void)`
    - Emitted when replication starts.
- `on(event: 'data', listener: (lsn: string, log: any) => Promise<void> | void)`
    - Emitted when PostgreSQL data changes. The log value type varies depending on the plugin.
- `on(event: 'error', listener: (err: Error) => void)`
- `on(event: 'acknowledge', listener: (lsn: string) => Promise<void> | void)`
    - Emitted when acknowledging automatically.
- `on(event: 'heartbeat', listener: (lsn: string, timestamp: number, shouldRespond: boolean) => Promise<void> | void)`
    - A heartbeat check signal has been received from the server. You may need to run `service.acknowledge()`.

### 3-6. Misc. method

- `stop(): Promise<this>`
    - Terminate the server's connection and stop replication.
    - Event listeners registered on the service are **preserved**, so you can re-subscribe and receive events again.
- `destroy(): Promise<this>`
    - Calls `stop()` and then removes all event listeners via `removeAllListeners()`.
    - Use this when you are done with the service entirely and want to ensure clean shutdown (e.g. at the end of a test or application lifecycle).
- `isStop(): boolean`
    - Returns false when replication starts from the server.
- `lastLsn(): string`
    - Returns the last [LSN(Log Sequence Number)](https://www.postgresql.org/docs/current/datatype-pg-lsn.html) received
      from the server.

----

## 4. Output Plugins

### 4-1. `PgoutputPlugin` for [pgoutput](https://www.postgresql.org/docs/current/protocol-logicalrep-message-formats.html) (Native to PostgreSQL)

- Use the pgoutput plugin to process large-scale transactions.

### 4-2. `Wal2JsonPlugin` for [wal2json](https://github.com/eulerto/wal2json)

### 4-3. `ProtocolBuffersPlugin` for [decoderbufs](https://github.com/debezium/postgres-decoderbufs)

### 4-4. `TestDecodingPlugin` for [test_decoding](https://www.postgresql.org/docs/current/test-decoding.html) (Not recommended)

## 5. Run the PostgreSQL 19 integration tests

Use Node.js 22 or later and Docker Compose with support for `up --wait`.
Run these commands from the repository root.

```sh
npm ci
npm run build
POSTGRES_PORT=54320 docker compose -f infra/docker-pg-logical-replication/docker-compose-pgsql19.yml up --build --wait
POSTGRES_HOST=127.0.0.1 POSTGRES_PORT=54320 npm test
docker compose -f infra/docker-pg-logical-replication/docker-compose-pgsql19.yml down --volumes
```

If port `54320` is in use, set `POSTGRES_PORT` to the same free port in the
Compose startup and test commands. The suite exercises `pgoutput`,
`test_decoding`, `wal2json`, and `decoderbufs`.

The test image builds from the official Debian-based `postgres:19-trixie` image
and installs `postgresql-19-wal2json` and `postgresql-19-decoderbufs` from the
[PostgreSQL APT repository](https://apt.postgresql.org/). The PostgreSQL 19.0
validation used wal2json 2.7 and decoderbufs 3.8.0 beta 1.

For your own PostgreSQL 19 server, enable logical decoding (the test image uses
`wal_level = logical`) and use a role with replication privileges. Install any
third-party output plugin for the server's PostgreSQL major version and add its
library name to [`output_plugin_libraries`](https://www.postgresql.org/docs/19/runtime-config-replication.html#GUC-OUTPUT-PLUGIN-LIBRARIES),
keeping the entries for any other plugins you use, then reload the server
configuration. PostgreSQL 19 allows
`pgoutput` and `test_decoding` by default. The allowlist also applies on
PostgreSQL 14–18 releases that provide this setting.

## Contributors

<a href="https://github.com/kibae/pg-logical-replication/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=kibae/pg-logical-replication" />
</a>
