import pg from 'pg';
import mysql from 'mysql2/promise';
import type { AttachEntry, ConnectionConfig, QueryResult, TableInfo } from './types.js';

const MAX_ROWS = Number(process.env.QUACKPAD_MAX_ROWS ?? 10_000);

/* ------------------------------------------------------------------ */
/* Value serialization (JSON-safe, mirrors the frontend's display)     */
/* ------------------------------------------------------------------ */

function toJSONValue(v: unknown): unknown {
  if (v == null) return null;
  if (typeof v === 'bigint') {
    return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(v)
      : v.toString();
  }
  if (v instanceof Date) return v.toISOString().replace('T', ' ').replace(/\.000Z$/, '').replace('Z', '');
  if (Buffer.isBuffer(v)) return `<blob ${v.length}B>`;
  if (Array.isArray(v)) return JSON.stringify(v.map(toJSONValue));
  if (typeof v === 'object') {
    const anyV = v as { toJSON?: () => unknown };
    try {
      const plain = typeof anyV.toJSON === 'function' ? anyV.toJSON() : v;
      return typeof plain === 'object' ? JSON.stringify(plain, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)) : plain;
    } catch {
      return String(v);
    }
  }
  return v;
}

/* ------------------------------------------------------------------ */
/* Postgres                                                            */
/* ------------------------------------------------------------------ */

const pgPools = new Map<string, pg.Pool>();

function pgPool(c: ConnectionConfig): pg.Pool {
  let pool = pgPools.get(c.id);
  if (!pool) {
    pool = new pg.Pool({
      host: c.host,
      port: c.port ?? 5432,
      database: c.database,
      user: c.user,
      password: c.password,
      ssl: c.ssl ? { rejectUnauthorized: false } : undefined,
      max: 4,
      connectionTimeoutMillis: 8000,
    });
    pool.on('error', () => {
      /* keep idle-connection errors from crashing the process */
    });
    pgPools.set(c.id, pool);
  }
  return pool;
}

// Common Postgres type OIDs — enough for display purposes.
const PG_TYPES: Record<number, string> = {
  16: 'bool', 17: 'bytea', 20: 'int8', 21: 'int2', 23: 'int4', 25: 'text',
  114: 'json', 700: 'float4', 701: 'float8', 1043: 'varchar', 1082: 'date',
  1114: 'timestamp', 1184: 'timestamptz', 1700: 'numeric', 2950: 'uuid', 3802: 'jsonb',
};

async function pgQuery(c: ConnectionConfig, sql: string): Promise<QueryResult> {
  const start = performance.now();
  const res = await pgPool(c).query({ text: sql, rowMode: 'array' });
  const durationMs = performance.now() - start;
  // Multi-statement SQL returns an array of results; show the last one with rows.
  const results = Array.isArray(res) ? res : [res];
  const last = [...results].reverse().find((r) => r.fields?.length) ?? results[results.length - 1];
  const fields: pg.FieldDef[] = last.fields ?? [];
  const columns = fields.map((f) => f.name);
  const columnTypes = fields.map((f) => PG_TYPES[f.dataTypeID] ?? `oid:${f.dataTypeID}`);
  // pg numerics arrive as strings; convert clean numeric strings for charts
  const rawRows: unknown[][] = (last.rows ?? []) as unknown[][];
  const truncated = rawRows.length > MAX_ROWS;
  const rows = rawRows.slice(0, MAX_ROWS).map((row) =>
    row.map((v, i) => {
      if (typeof v === 'string' && columnTypes[i] === 'numeric' && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
      return toJSONValue(v);
    }),
  );
  return { columns, columnTypes, rows, rowCount: rows.length, durationMs, truncated };
}

async function pgSchema(c: ConnectionConfig): Promise<TableInfo[]> {
  const res = await pgPool(c).query(`
    SELECT t.table_schema, t.table_name, t.table_type, c.column_name, c.data_type
    FROM information_schema.tables t
    LEFT JOIN information_schema.columns c
      ON c.table_schema = t.table_schema AND c.table_name = t.table_name
    WHERE t.table_schema NOT IN ('pg_catalog', 'information_schema')
    ORDER BY t.table_schema, t.table_name, c.ordinal_position
  `);
  return groupSchemaRows(res.rows.map((r) => [r.table_schema, r.table_name, r.table_type, r.column_name, r.data_type]));
}

/* ------------------------------------------------------------------ */
/* MySQL                                                               */
/* ------------------------------------------------------------------ */

const myPools = new Map<string, mysql.Pool>();

function myPool(c: ConnectionConfig): mysql.Pool {
  let pool = myPools.get(c.id);
  if (!pool) {
    pool = mysql.createPool({
      host: c.host,
      port: c.port ?? 3306,
      database: c.database,
      user: c.user,
      password: c.password,
      ssl: c.ssl ? { rejectUnauthorized: false } : undefined,
      connectionLimit: 4,
      connectTimeout: 8000,
      rowsAsArray: true,
      multipleStatements: false,
      dateStrings: true,
    });
    myPools.set(c.id, pool);
  }
  return pool;
}

const MY_TYPES: Record<number, string> = {
  0: 'decimal', 1: 'tinyint', 2: 'smallint', 3: 'int', 4: 'float', 5: 'double',
  7: 'timestamp', 8: 'bigint', 9: 'mediumint', 10: 'date', 11: 'time', 12: 'datetime',
  13: 'year', 15: 'varchar', 16: 'bit', 245: 'json', 246: 'decimal', 252: 'blob',
  253: 'varchar', 254: 'char',
};

async function myQuery(c: ConnectionConfig, sql: string): Promise<QueryResult> {
  const start = performance.now();
  const [rowsRaw, fields] = await myPool(c).query(sql);
  const durationMs = performance.now() - start;
  const fieldList = (fields ?? []) as mysql.FieldPacket[];
  const columns = fieldList.map((f) => f.name);
  const columnTypes = fieldList.map((f) => MY_TYPES[(f.type ?? -1) as number] ?? `type:${f.type}`);
  const rawRows = (Array.isArray(rowsRaw) ? (rowsRaw as unknown[][]) : []).filter(Array.isArray);
  const truncated = rawRows.length > MAX_ROWS;
  const numericTypes = new Set(['decimal', 'bigint']);
  const rows = rawRows.slice(0, MAX_ROWS).map((row) =>
    row.map((v, i) => {
      if (typeof v === 'string' && numericTypes.has(columnTypes[i]) && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
      return toJSONValue(v);
    }),
  );
  // Statements without a result set (INSERT, CREATE …) return an OkPacket
  if (columns.length === 0) {
    return { columns: [], columnTypes: [], rows: [], rowCount: 0, durationMs };
  }
  return { columns, columnTypes, rows, rowCount: rows.length, durationMs, truncated };
}

async function mySchema(c: ConnectionConfig): Promise<TableInfo[]> {
  const [rows] = await myPool(c).query(
    `
    SELECT t.table_schema, t.table_name, t.table_type, c.column_name, c.data_type
    FROM information_schema.tables t
    LEFT JOIN information_schema.columns c
      ON c.table_schema = t.table_schema AND c.table_name = t.table_name
    WHERE t.table_schema = ?
    ORDER BY t.table_name, c.ordinal_position
  `,
    [c.database],
  );
  return groupSchemaRows((rows as unknown[][]).map((r) => [String(r[0]), String(r[1]), String(r[2]), r[3] as string, r[4] as string]));
}

/* ------------------------------------------------------------------ */
/* DuckDB (server-side, with ATTACHed external databases)              */
/* ------------------------------------------------------------------ */

interface DuckSession {
  connection: import('@duckdb/node-api').DuckDBConnection;
  configHash: string;
}

const duckSessions = new Map<string, DuckSession>();

function attachSQL(a: AttachEntry): string {
  const esc = (s: string) => s.replace(/'/g, "''");
  if (a.type === 'postgres') {
    const conn = `host=${a.host} port=${a.port || 5432} dbname=${a.database} user=${a.user} password=${a.password ?? ''}`;
    return `ATTACH '${esc(conn)}' AS "${a.alias}" (TYPE postgres)`;
  }
  const conn = `host=${a.host} port=${a.port || 3306} database=${a.database} user=${a.user} password=${a.password ?? ''}`;
  return `ATTACH '${esc(conn)}' AS "${a.alias}" (TYPE mysql)`;
}

async function duckSession(c: ConnectionConfig): Promise<DuckSession['connection']> {
  const configHash = JSON.stringify(c.attaches ?? []);
  const existing = duckSessions.get(c.id);
  if (existing && existing.configHash === configHash) return existing.connection;
  if (existing) {
    try {
      existing.connection.closeSync();
    } catch {
      /* ignore */
    }
    duckSessions.delete(c.id);
  }
  const { DuckDBInstance } = await import('@duckdb/node-api');
  const instance = await DuckDBInstance.create(':memory:');
  const connection = await instance.connect();
  const types = new Set((c.attaches ?? []).map((a) => a.type));
  for (const t of types) {
    await connection.run(`INSTALL ${t}; LOAD ${t};`);
  }
  for (const a of c.attaches ?? []) {
    await connection.run(attachSQL(a));
  }
  duckSessions.set(c.id, { connection, configHash });
  return connection;
}

async function duckQuery(c: ConnectionConfig, sql: string): Promise<QueryResult> {
  const connection = await duckSession(c);
  const start = performance.now();
  const reader = await connection.runAndReadAll(sql);
  const durationMs = performance.now() - start;
  const columns = reader.columnNames();
  const columnTypes = reader.columnTypes().map((t) => String(t));
  const rawRows = reader.getRowsJS() as unknown[][];
  const truncated = rawRows.length > MAX_ROWS;
  const rows = rawRows.slice(0, MAX_ROWS).map((row) => row.map(toJSONValue));
  return { columns, columnTypes, rows, rowCount: rows.length, durationMs, truncated };
}

async function duckSchema(c: ConnectionConfig): Promise<TableInfo[]> {
  const connection = await duckSession(c);
  const reader = await connection.runAndReadAll(`
    SELECT t.table_catalog || '.' || t.table_schema, t.table_name, t.table_type, c.column_name, c.data_type
    FROM information_schema.tables t
    LEFT JOIN information_schema.columns c
      ON c.table_catalog = t.table_catalog AND c.table_schema = t.table_schema AND c.table_name = t.table_name
    WHERE t.table_schema NOT IN ('information_schema', 'pg_catalog')
      AND t.table_catalog NOT IN ('system', 'temp')
    ORDER BY 1, 2, c.ordinal_position
  `);
  const rows = reader.getRowsJS() as unknown[][];
  return groupSchemaRows(rows.map((r) => [String(r[0]), String(r[1]), String(r[2]), r[3] as string | null, r[4] as string | null]));
}

/* ------------------------------------------------------------------ */
/* Shared                                                              */
/* ------------------------------------------------------------------ */

function groupSchemaRows(rows: [string, string, string, string | null, string | null][]): TableInfo[] {
  const map = new Map<string, TableInfo>();
  for (const [schema, table, tableType, col, type] of rows) {
    const key = `${schema}.${table}`;
    let t = map.get(key);
    if (!t) {
      t = {
        name: table,
        schema,
        kind: String(tableType).toUpperCase().includes('VIEW') ? 'view' : 'table',
        columns: [],
        rowCount: null,
      };
      map.set(key, t);
    }
    if (col) t.columns.push({ name: col, type: String(type ?? '') });
  }
  return [...map.values()];
}

export function invalidateConnection(id: string): void {
  const pool = pgPools.get(id);
  if (pool) {
    void pool.end().catch(() => {});
    pgPools.delete(id);
  }
  const mpool = myPools.get(id);
  if (mpool) {
    void mpool.end().catch(() => {});
    myPools.delete(id);
  }
  const duck = duckSessions.get(id);
  if (duck) {
    try {
      duck.connection.closeSync();
    } catch {
      /* ignore */
    }
    duckSessions.delete(id);
  }
}

export async function runQuery(c: ConnectionConfig, sql: string): Promise<QueryResult> {
  switch (c.type) {
    case 'postgres':
      return pgQuery(c, sql);
    case 'mysql':
      return myQuery(c, sql);
    case 'duckdb':
      return duckQuery(c, sql);
  }
}

export async function getSchema(c: ConnectionConfig): Promise<TableInfo[]> {
  switch (c.type) {
    case 'postgres':
      return pgSchema(c);
    case 'mysql':
      return mySchema(c);
    case 'duckdb':
      return duckSchema(c);
  }
}

export async function testConnection(c: ConnectionConfig): Promise<void> {
  await runQuery(c, 'SELECT 1');
}
