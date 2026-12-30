export enum ProtocolBuffersOperation {
  UNKNOWN = -1,
  INSERT = 0,
  UPDATE = 1,
  DELETE = 2,
  BEGIN = 3,
  COMMIT = 4,
}
export declare namespace ProtocolBuffers {
  export interface Point {
    x: number;
    y: number;
  }

  /** @deprecated Use ProtocolBuffers.DecodedDatumMessage for camelCase decoderbufs output. */
  export interface DatumMessage {
    column_name: string;
    column_type: any;

    datum_int32?: number;
    datum_int64?: number;
    datum_float?: number;
    datum_double?: number;
    datum_bool?: boolean;
    datum_string?: string;
    datum_bytes?: string;
    datum_point?: Point;
    datum_missing?: boolean;
  }

  /** @deprecated Use ProtocolBuffers.DecodedTypeInfo for camelCase decoderbufs output. */
  export interface TypeInfo {
    modifier: string;
    value_optional: boolean;
  }

  /** @deprecated Use ProtocolBuffers.DecodedRowMessage for camelCase decoderbufs output. */
  export interface RowMessage {
    transaction_id?: number;
    commit_time?: number;
    table?: string;
    op?: ProtocolBuffersOperation;
    new_tuple: DatumMessage[];
    old_tuple: DatumMessage[];
    new_typeinfo: TypeInfo[];
  }

  /** protobufjs decodes int64 and uint64 to Long objects (https://www.npmjs.com/package/long) if `long` is available. */
  export type Int64 =
    | number
    | { low: number; high: number; unsigned: boolean; toNumber(): number; toString(radix?: number): string };

  export interface DecodedDatumMessage {
    columnName: string;
    columnType: Int64;

    /** Check this oneof selector before reading a value. Inactive fields can expose protobuf defaults. */
    datum?:
      | 'datumInt32'
      | 'datumInt64'
      | 'datumFloat'
      | 'datumDouble'
      | 'datumBool'
      | 'datumString'
      | 'datumBytes'
      | 'datumPoint'
      | 'datumMissing';
    datumInt32?: number;
    datumInt64?: Int64;
    datumFloat?: number;
    datumDouble?: number;
    datumBool?: boolean;
    datumString?: string;
    datumBytes?: Uint8Array;
    datumPoint?: Point | null;
    datumMissing?: boolean;
  }

  export interface DecodedTypeInfo {
    modifier: string;
    valueOptional: boolean;
  }

  export interface DecodedRowMessage {
    transactionId?: number;
    commitTime?: Int64;
    table?: string;
    op?: ProtocolBuffersOperation;
    newTuple: DecodedDatumMessage[];
    oldTuple: DecodedDatumMessage[];
    newTypeinfo: DecodedTypeInfo[];
  }
}
