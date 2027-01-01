function invalid(): never {
  throw new SyntaxError('Invalid or unsupported test_decoding record');
}

/** PostgreSQL doubles the delimiter inside quoted identifiers and string literals. */
class TableRecord {
  private offset = 0;

  constructor(private readonly text: string) {}

  private take(token: string) {
    if (!this.text.startsWith(token, this.offset)) return false;
    this.offset += token.length;
    return true;
  }

  private expect(token: string) {
    if (!this.take(token)) invalid();
  }

  private spaces() {
    this.expect(' ');
    while (this.take(' ')) {}
  }

  private quoted(delimiter: string) {
    this.expect(delimiter);
    let result = '';
    while (true) {
      const end = this.text.indexOf(delimiter, this.offset);
      if (end < 0) invalid();
      result += this.text.slice(this.offset, end);
      this.offset = end + 1;
      if (!this.take(delimiter)) return result;
      result += delimiter;
    }
  }

  private identifier() {
    if (this.text[this.offset] === '"') return this.quoted('"');
    const start = this.offset;
    while (this.offset < this.text.length && !/[\s.,:"\[\]]/.test(this.text[this.offset])) this.offset++;
    if (start === this.offset) invalid();
    return this.text.slice(start, this.offset);
  }

  private datatype() {
    this.expect('[');
    const start = this.offset;
    while (this.offset < this.text.length) {
      if (this.text[this.offset] === '"') this.quoted('"');
      else if (this.text[this.offset] === '[') this.expect('[]');
      else if (this.text[this.offset] === ']') break;
      else this.offset++;
    }
    const type = this.text.slice(start, this.offset);
    if (!type) invalid();
    this.expect(']:');
    return type;
  }

  private value() {
    if (this.text[this.offset] === "'") return this.quoted("'");
    const start = this.offset;
    while (this.offset < this.text.length && !/\s/.test(this.text[this.offset])) this.offset++;
    if (start === this.offset) invalid();
    const value = this.text.slice(start, this.offset);
    return value === 'null' ? null : value;
  }

  private fields() {
    const fields = [];
    do {
      this.spaces();
      const name = this.identifier();
      const type = this.datatype();
      fields.push({ name, type, value: this.value() });
    } while (this.offset < this.text.length && !this.text.startsWith(' new-tuple:', this.offset));
    return fields;
  }

  private relation() {
    const schema = this.identifier();
    this.expect('.');
    return { schema, table: this.identifier() };
  }

  parse() {
    this.expect('table');
    this.spaces();
    const tables = [this.relation()];
    while (this.take(', ')) tables.push(this.relation());
    this.expect(':');
    this.spaces();
    if (this.take('TRUNCATE: ')) {
      const flags = this.text.slice(this.offset);
      if (!['(no-flags)', 'restart_seqs', 'cascade', 'restart_seqs cascade'].includes(flags)) invalid();
      return {
        action: 'TRUNCATE',
        tables,
        restartSequences: flags.startsWith('restart_seqs'),
        cascade: flags.endsWith('cascade'),
      };
    }
    if (tables.length !== 1) invalid();
    const action = ['INSERT', 'UPDATE', 'DELETE'].find((name) => this.take(name + ':'));
    if (!action) invalid();
    const row = { ...tables[0], action };
    if (this.take(' (')) {
      const value = this.text.slice(this.offset, -1);
      if (!value || value.includes(')') || !this.text.endsWith(')')) invalid();
      return { ...row, data: { type: 'null', name: 'message', value } };
    }
    const oldKeys = action === 'UPDATE' && this.take(' old-key:') ? this.fields() : undefined;
    if (oldKeys) this.expect(' new-tuple:');
    const data = this.fields();
    if (this.offset !== this.text.length) invalid();
    return oldKeys ? { ...row, oldKeys, data } : { ...row, data };
  }
}

export function parse(text: string) {
  if (text.startsWith('table ')) return new TableRecord(text).parse();
  const begin = /^BEGIN(?: +(\d+))?$/.exec(text);
  if (begin) return { trx: 'BEGIN', xid: begin[1] ?? null };
  const commit = /^COMMIT(?: +(\d+))?(?: +\(at ([^)]+)\))?$/.exec(text);
  if (commit) return { trx: 'COMMIT', xid: commit[1] ?? null, time: commit[2] ?? null };

  const message = /^message: transactional: ([01]) prefix: (.*?), sz: (\d+) content:(.*)$/s.exec(text);
  if (!message || Buffer.byteLength(message[4]) !== Number(message[3])) invalid();
  return {
    action: 'MESSAGE',
    transactional: message[1] === '1',
    prefix: message[2],
    size: Number(message[3]),
    content: message[4],
  };
}
