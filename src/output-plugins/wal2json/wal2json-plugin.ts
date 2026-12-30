import { Client } from 'pg';
import { AbstractPlugin, quoteLiteral } from '../abstract.plugin.js';
import { StringOptionKeys, Wal2JsonPluginOptions } from './wal2json-plugin-options.type.js';

/**
 * wal2json
 * https://github.com/eulerto/wal2json
 */
export class Wal2JsonPlugin extends AbstractPlugin<Wal2JsonPluginOptions> {
  constructor(options?: Wal2JsonPluginOptions) {
    super(options || {});
  }

  get name(): string {
    return 'wal2json';
  }

  async start(client: Client, slotName: string, lastLsn: string): Promise<any> {
    const options: string[] = [];
    Object.entries(this.options).map(([key, value]) => {
      // An undefined option is not set. Leave the default to wal2json.
      if (value === undefined) return;
      if (StringOptionKeys.includes(key as keyof Wal2JsonPluginOptions)) options.push(`"${dashCase(key)}" ${quoteLiteral(value)}`);
      else options.push(`"${dashCase(key)}" '${value ? 'on' : 'off'}'`);
    });

    let sql = `START_REPLICATION SLOT "${slotName}" LOGICAL ${lastLsn}`;
    if (options.length > 0) sql += ` (${options.join(' , ')})`;
    // console.log(sql);
    return client.query(sql);
  }

  parse(buffer: Buffer): any {
    // console.log(buffer.toString());
    return JSON.parse(buffer.toString());
  }
}

function dashCase(str: string): string {
  return (str || '').replace(/[A-Z]/g, (found: string): string => '-' + found.toLowerCase());
}
