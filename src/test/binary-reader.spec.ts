import { BinaryReader } from '../output-plugins/pgoutput/binary-reader.js';

describe('BinaryReader', () => {
  it('keeps a leading U+FEFF in text values', () => {
    const reader = new BinaryReader(Buffer.from('\uFEFFname\0'));
    expect(reader.decodeText(Buffer.from('\uFEFFvalue'))).toBe('\uFEFFvalue');
    expect(reader.readString()).toBe('\uFEFFname');
  });
});
