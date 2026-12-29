import { ProtocolBuffers } from '../output-plugins/decoderbufs/decoderbufs-plugin-output.type.js';
import { ProtocolBuffersPlugin } from '../output-plugins/decoderbufs/decoderbufs-plugin.js';

describe('decoderbufs output types', () => {
  it('name the properties of a decoded message', () => {
    const plugin = new ProtocolBuffersPlugin();
    const rowMessage = (plugin as any).rowMessage;
    const tuple = [
      { columnName: 'id', columnType: 23, datumInt32: 1 },
      { columnName: 'raw', columnType: 17, datumBytes: Buffer.from('ab') },
    ];
    const encoded = rowMessage
      .encode({
        transactionId: 7,
        commitTime: 1798569753398117,
        table: 'public.t',
        op: 1,
        newTuple: tuple,
        oldTuple: tuple,
        newTypeinfo: [{ modifier: 'integer', valueOptional: false }],
      })
      .finish();

    // The type annotation makes `npm run typecheck` verify the names used below.
    const message: ProtocolBuffers.RowMessage = plugin.parse(Buffer.from(encoded));
    expect(message.transactionId).toBe(7);
    expect(message.commitTime!.toString()).toBe('1798569753398117');
    expect(message.commitTime).toMatchObject({ low: expect.any(Number), high: expect.any(Number), unsigned: true });
    expect(message.oldTuple[0].columnName).toBe('id');
    expect(message.newTuple[0].datumInt32).toBe(1);
    expect(Buffer.from(message.newTuple[1].datumBytes!).toString()).toBe('ab');
    expect(message.newTypeinfo[0].valueOptional).toBe(false);
  });
});
