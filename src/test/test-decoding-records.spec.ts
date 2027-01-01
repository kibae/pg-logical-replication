import { TestDecodingPlugin } from '../index.js';

const plugin = new TestDecodingPlugin();
const parse = (record: string) => plugin.parse(Buffer.from(record));

it('preserves transaction and missing tuple shapes', () => {
  expect(parse('BEGIN')).toStrictEqual({ trx: 'BEGIN', xid: null });
  expect(parse('COMMIT 42 (at 2026-01-01 12:00:00+00)')).toStrictEqual({
    trx: 'COMMIT',
    xid: '42',
    time: '2026-01-01 12:00:00+00',
  });
  expect(parse('table public.items: DELETE: (no-tuple-data)').data).toStrictEqual({
    name: 'message',
    type: 'null',
    value: 'no-tuple-data',
  });
});

it('decodes quoted names and values and keeps arrays as text', () => {
  expect(
    parse(`table "a""b"."item.list": INSERT: "a""c"[text[]]:'{"it''s"}' note[text]:'''hello''' n[integer]:null`),
  ).toStrictEqual({
    schema: 'a"b',
    table: 'item.list',
    action: 'INSERT',
    data: [
      { name: 'a"c', type: 'text[]', value: `{"it's"}` },
      { name: 'note', type: 'text', value: "'hello'" },
      { name: 'n', type: 'integer', value: null },
    ],
  });
});

it('separates old keys from the updated row', () => {
  expect(
    parse("table public.items: UPDATE: old-key: id[integer]:1 new-tuple: id[integer]:2 label[text]:'new'"),
  ).toStrictEqual({
    schema: 'public',
    table: 'items',
    action: 'UPDATE',
    oldKeys: [{ name: 'id', type: 'integer', value: '1' }],
    data: [
      { name: 'id', type: 'integer', value: '2' },
      { name: 'label', type: 'text', value: 'new' },
    ],
  });
});

it('preserves all truncated tables and flags', () => {
  expect(parse('table public.a, public."b,c": TRUNCATE: restart_seqs cascade')).toStrictEqual({
    action: 'TRUNCATE',
    tables: [
      { schema: 'public', table: 'a' },
      { schema: 'public', table: 'b,c' },
    ],
    restartSequences: true,
    cascade: true,
  });
  expect(parse('table public.a: TRUNCATE: (no-flags)')).toMatchObject({ restartSequences: false, cascade: false });
});

it.each([0, 1])('reads text messages with byte lengths (transactional %i)', (flag) => {
  expect(parse(`message: transactional: ${flag} prefix: task, sz: 5 content:café`)).toStrictEqual({
    action: 'MESSAGE',
    transactional: !!flag,
    prefix: 'task',
    size: 5,
    content: 'café',
  });
});

it.each([
  'PREPARE',
  'opening a streamed block',
  'table public.a: UNKNOWN:',
  'message: transactional: 1 prefix: test, sz: 3 content:',
])('rejects unsupported or incomplete records (%#)', (record) => {
  expect(() => parse(record)).toThrow(/unsupported test_decoding/);
});
