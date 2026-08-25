export type ConnectionType = 'postgres' | 'mysql' | 'duckdb';

export interface AttachEntry {
  alias: string;
  type: 'postgres' | 'mysql';
  host: string;
  port: number;
  database: string;
  user: string;
  password?: string;
}

export interface ConnectionConfig {
  id: string;
  name: string;
  type: ConnectionType;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  ssl?: boolean;
  /** duckdb type only: external databases to ATTACH */
  attaches?: AttachEntry[];
}

/** Same shape the frontend's QueryResult / TableInfo use (src/lib/duckdb.ts). */
export interface QueryResult {
  columns: string[];
  columnTypes: string[];
  rows: unknown[][];
  rowCount: number;
  durationMs: number;
  truncated?: boolean;
}

export interface ColumnInfo {
  name: string;
  type: string;
}

export interface TableInfo {
  name: string;
  schema: string;
  kind: 'table' | 'view';
  columns: ColumnInfo[];
  rowCount: number | null;
}
