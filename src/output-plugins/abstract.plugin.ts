import { Client } from 'pg';

export abstract class AbstractPlugin<OPTION = any> {
  public constructor(public readonly options: OPTION) {}

  public abstract get name(): string;
  public abstract start(client: Client, slotName: string, lastLsn: string): Promise<any>;
  public abstract parse(buffer: Buffer): any;
}

/** Quote a value as a string literal of the replication command grammar. */
export function quoteLiteral(value: unknown): string {
  return `'${String(value).replace(/'/g, "''")}'`;
}
