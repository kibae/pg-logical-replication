// Run npm run build, configure PG* environment variables and create publication my_pub.
// Import the quoting helper because replication identifiers cannot use parameter placeholders.
const { escapeIdentifier } = require('pg');
// Load the local build to manage the connection and decode pgoutput messages.
const { LogicalReplicationService, PgoutputPlugin } = require('../dist');

// Let the service own the connection so stopping it also releases the temporary slot.
const service = new LogicalReplicationService(
  // Use the PG* environment variables for connection settings.
  {},
  // Configure setup separately from the database credentials.
  {
    // Use the streaming session and the names supplied by this subscription.
    async beforeSubscribe(client, { slotName, pluginName }) {
      // Ask the connected server which replication syntax it supports.
      const version = await client.query('SHOW server_version_num');
      // Skip snapshot export because this example only streams new changes.
      const snapshot =
        // PostgreSQL 15+ accepts an option list. PostgreSQL 14 uses the legacy keyword.
        Number(version.rows[0].server_version_num) >= 150000 ? "(SNAPSHOT 'nothing')" : 'NOEXPORT_SNAPSHOT';
      // Wait for the slot to exist before starting replication on this same session.
      // Line 1 quotes the slot name and scopes its lifetime to this connection.
      // Line 2 quotes the logical plugin name and applies the selected snapshot option.
      const result = await client.query(
        `CREATE_REPLICATION_SLOT ${escapeIdentifier(slotName)} TEMPORARY
       LOGICAL ${escapeIdentifier(pluginName)} ${snapshot}`,
      );
      // Start at the new slot's consistent WAL position, even after a previous subscription.
      return { startLsn: result.rows[0].consistent_point };
    },
  },
);

// Use pgoutput protocol v1 to stream the existing my_pub publication.
const plugin = new PgoutputPlugin({ protoVersion: 1, publicationNames: ['my_pub'] });
// Log each decoded message alongside its WAL position.
service.on('data', (lsn, message) => console.log(lsn, message));
// Announce readiness only after the server starts streaming.
service.on('start', () => console.log('Streaming. Press Ctrl+C to stop.'));
// Handle Ctrl+C once to close the connection and release the slot.
process.once('SIGINT', () => service.stop());

// A new subscription starts at a fresh consistent_point and misses changes during downtime.
service
  // Supply the plugin and slot name used by the setup hook.
  .subscribe(plugin, 'my_temp_slot')
  // Handle rejected setup queries and streaming failures.
  .catch((error) => {
    // Print the original error for diagnosis.
    console.error(error);
    // Report failure to the shell while allowing cleanup to finish.
    process.exitCode = 1;
  })
  // Release the connection and remove listeners after success or failure.
  .finally(() => service.destroy());
