export enum ProtocolBuffersOperation {
  UNKNOWN = -1,
  INSERT = 0,
  UPDATE = 1,
  DELETE = 2,
  BEGIN = 3,
  COMMIT = 4,
}
export declare namespace ProtocolBuffers {
  /** protobufjs decodes int64 and uint64 to Long objects (https://www.npmjs.com/package/long) if `long` is available. */
  export type Int64 =
    | number
    | { low: number; high: number; unsigned: boolean; toNumber(): number; toString(radix?: number): string };

  export interface Point {
    x: number;
    y: number;
  }

  export interface DatumMessage {
    columnName: string;
    columnType: Int64;

    datumInt32?: number;
    datumInt64?: Int64;
    datumFloat?: number;
    datumDouble?: number;
    datumBool?: boolean;
    datumString?: string;
    datumBytes?: Uint8Array;
    datumPoint?: Point;
    datumMissing?: boolean;
  }

  export interface TypeInfo {
    modifier: string;
    valueOptional: boolean;
  }

  export interface RowMessage {
    transactionId?: number;
    commitTime?: Int64;
    table?: string;
    op?: ProtocolBuffersOperation;
    newTuple: DatumMessage[];
    oldTuple: DatumMessage[];
    newTypeinfo: TypeInfo[];
  }
}
