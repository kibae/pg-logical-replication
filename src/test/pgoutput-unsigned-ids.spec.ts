import { Pgoutput } from '../output-plugins/pgoutput/index.js';
import { PgoutputParser } from '../output-plugins/pgoutput/pgoutput-parser.js';

// OIDs and transaction IDs are unsigned 32-bit integers.
const [xid, relationOid, typeOid] = [3_000_000_000, 3_000_000_001, 3_000_000_002];

const u8 = (n: number) => Buffer.from([n]);
const u16 = (n: number) => Buffer.from([n >> 8, n & 0xff]);
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const str = (s: string) => Buffer.from(s + '\0');
const tuple = Buffer.concat([u16(1), Buffer.from('t'), u32(2), Buffer.from('ok')]);

describe('pgoutput identifiers above 2^31', () => {
  const parser = new PgoutputParser();
  const parse = (...parts: Buffer[]) => parser.parse(Buffer.concat(parts)) as any;

  it('reports transaction IDs as unsigned', () => {
    const begin: Pgoutput.MessageBegin = parse(Buffer.from('B'), Buffer.alloc(16), u32(xid));
    expect(begin.xid).toBe(xid);
  });

  it('reports relation and type OIDs as unsigned', () => {
    expect(parse(Buffer.from('Y'), u32(typeOid), str('public'), str('mood')).typeOid).toBe(typeOid);
    const relation: Pgoutput.MessageRelation = parse(
      Buffer.from('R'),
      u32(relationOid),
      str('public'),
      str('t'),
      Buffer.from('d'),
      u16(1),
      u8(1),
      str('feeling'),
      u32(typeOid),
      u32(0xffffffff)
    );
    expect(relation.relationOid).toBe(relationOid);
    expect(relation.columns[0]).toMatchObject({ typeOid, typeMod: -1, typeSchema: 'public', typeName: 'mood' });

    const N = Buffer.from('N');
    const K = Buffer.from('K');
    expect(parse(Buffer.from('I'), u32(relationOid), N, tuple).relation).toBe(relation);
    expect(parse(Buffer.from('U'), u32(relationOid), N, tuple).relation).toBe(relation);
    expect(parse(Buffer.from('D'), u32(relationOid), K, tuple).relation).toBe(relation);
    expect(parse(Buffer.from('T'), u32(1), u8(0), u32(relationOid)).relations).toEqual([relation]);
  });
});
