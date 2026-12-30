import { ProtocolBuffers, ProtocolBuffersOperation, ProtocolBuffersPlugin } from '../index.js';

describe('decoderbufs output types', () => {
  it('preserves the 2.7.0 declarations for existing consumers', () => {
    const point: ProtocolBuffers.Point = { x: 1, y: 2 };
    const datum: ProtocolBuffers.DatumMessage = { column_name: 'raw', column_type: 'bytea', datum_bytes: 'ab' };
    const info: ProtocolBuffers.TypeInfo = { modifier: 'bytea', value_optional: false };
    const row: ProtocolBuffers.RowMessage = {
      new_tuple: [datum, { column_name: 'p', column_type: 600, datum_point: point }],
      old_tuple: [],
      new_typeinfo: [info],
    };
    const bytes: string | undefined = row.new_tuple[0].datum_bytes;
    const optional: boolean = row.new_typeinfo[0].value_optional;
    expect(bytes).toBe('ab');
    expect(optional).toBe(false);
  });

  it('matches the properties of a decoded message', () => {
    const plugin = new ProtocolBuffersPlugin();
    const rowMessage = (plugin as any).rowMessage;
    const tuple = [
      { columnName: 'id', columnType: 23, datumInt32: 1 },
      { columnName: 'raw', columnType: 17, datumBytes: Buffer.from('ab') },
      { columnName: 'big', columnType: 20, datumInt64: -42 },
      { columnName: 'p', columnType: 600, datumPoint: { x: 1, y: 2 } },
    ];
    const encoded = rowMessage
      .encode({
        transactionId: 7,
        commitTime: 1798569753398117,
        table: 'public.t',
        op: ProtocolBuffersOperation.UPDATE,
        newTuple: tuple,
        oldTuple: tuple,
        newTypeinfo: [{ modifier: 'integer', valueOptional: false }],
      })
      .finish();

    // The type annotation makes `npm run typecheck` verify the names used below.
    const message: ProtocolBuffers.DecodedRowMessage = plugin.parse(Buffer.from(encoded));
    const raw: ProtocolBuffers.DecodedDatumMessage = message.newTuple[1];
    const info: ProtocolBuffers.DecodedTypeInfo = message.newTypeinfo[0];
    const type: ProtocolBuffers.Int64 = raw.columnType;
    const bytes: Uint8Array | undefined = raw.datumBytes;
    expect(message.op).toBe(ProtocolBuffersOperation.UPDATE);
    expect(message.transactionId).toBe(7);
    expect(message.commitTime!.toString()).toBe('1798569753398117');
    expect(message.commitTime).toMatchObject({ low: expect.any(Number), high: expect.any(Number), unsigned: true });
    expect(message.oldTuple[0].columnName).toBe('id');
    expect(message.newTuple[0].datumInt32).toBe(1);
    expect(raw.datum).toBe('datumBytes');
    expect(type.toString()).toBe('17');
    expect(Buffer.from(bytes!).toString()).toBe('ab');
    expect(message.newTuple[2].datumInt64?.toString()).toBe('-42');
    expect(message.newTuple[3].datumPoint).toMatchObject({ x: 1, y: 2 });
    expect(info.valueOptional).toBe(false);
  });
});
