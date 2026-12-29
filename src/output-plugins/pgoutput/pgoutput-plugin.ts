import { Client } from 'pg';

import { AbstractPlugin, quoteLiteral } from '../abstract.plugin.js';
import { PgoutputParser } from './pgoutput-parser.js';
import { Message, Options } from './pgoutput.types.js';

export class PgoutputPlugin extends AbstractPlugin<Options> {
  private parser: PgoutputParser;

  constructor(options: Options) {
    super(options);

    this.parser = new PgoutputParser();
  }

  get name(): string {
    return 'pgoutput';
  }

  parse(buffer: Buffer): Message {
    return this.parser.parse(buffer);
  }

  start(client: Client, slotName: string, lastLsn: string): Promise<any> {
    const options = [
      `proto_version '${this.options.protoVersion}'`,
      `publication_names ${quoteLiteral(this.options.publicationNames.join(','))}`,
      `messages '${this.options.messages ?? false}'`,
    ];

    const sql = `START_REPLICATION SLOT "${slotName}" LOGICAL ${lastLsn} (${options.join(', ')})`;

    return client.query(sql);
  }
}
