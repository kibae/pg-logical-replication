// Run npm run build, configure PG* environment variables and create publication my_pub.
const { escapeIdentifier } = require('pg');
const { LogicalReplicationService, PgoutputPlugin } = require('../dist');

const service = new LogicalReplicationService(
  {},
  {
    async beforeSubscribe(client, { slotName, pluginName }) {
      const version = await client.query('SHOW server_version_num');
      const snapshot =
        Number(version.rows[0].server_version_num) >= 150000 ? "(SNAPSHOT 'nothing')" : 'NOEXPORT_SNAPSHOT';
      const result = await client.query(
        `CREATE_REPLICATION_SLOT ${escapeIdentifier(slotName)} TEMPORARY
       LOGICAL ${escapeIdentifier(pluginName)} ${snapshot}`,
      );
      return { startLsn: result.rows[0].consistent_point };
    },
  },
);

const plugin = new PgoutputPlugin({ protoVersion: 1, publicationNames: ['my_pub'] });
service.on('data', (lsn, message) => console.log(lsn, message));
service.on('start', () => console.log('Streaming. Press Ctrl+C to stop.'));
process.once('SIGINT', () => service.stop());

// A new subscription starts at a fresh consistent_point and misses changes during downtime.
service
  .subscribe(plugin, 'my_temp_slot')
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => service.destroy());
