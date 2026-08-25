import * as duckdb from '@duckdb/duckdb-wasm';
import duckdb_wasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import mvp_worker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import duckdb_wasm_eh from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import eh_worker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';

export interface QueryResult {
  columns: string[];
  columnTypes: string[];
  rows: unknown[][];
  rowCount: number;
  durationMs: number;
  /** Set by the backend when a remote result was capped at the server row limit. */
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

const MANUAL_BUNDLES: duckdb.DuckDBBundles = {
  mvp: { mainModule: duckdb_wasm, mainWorker: mvp_worker },
  eh: { mainModule: duckdb_wasm_eh, mainWorker: eh_worker },
};

let dbPromise: Promise<duckdb.AsyncDuckDB> | null = null;

export function getDB(): Promise<duckdb.AsyncDuckDB> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const bundle = await duckdb.selectBundle(MANUAL_BUNDLES);
      const worker = new Worker(bundle.mainWorker!);
      const logger = new duckdb.VoidLogger();
      const db = new duckdb.AsyncDuckDB(logger, worker);
      await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
      return db;
    })();
  }
  return dbPromise;
}

function toDisplayValue(v: unknown): unknown {
  if (v == null) return null;
  if (typeof v === 'bigint') {
    return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(v)
      : v.toString();
  }
  if (v instanceof Date) return v.toISOString().replace('T', ' ').replace(/\.000Z$/, '').replace('Z', '');
  if (v instanceof Uint8Array) return `<blob ${v.length}B>`;
  if (Array.isArray(v)) return JSON.stringify(v.map(toDisplayValue));
  if (typeof v === 'object') {
    // Arrow structs / maps expose toJSON
    const anyV = v as { toJSON?: () => unknown; toString?: () => string };
    if (typeof anyV.toJSON === 'function') {
      try {
        return JSON.stringify(anyV.toJSON(), (_k, val) => (typeof val === 'bigint' ? val.toString() : val));
      } catch {
        /* fall through */
      }
    }
    return String(v);
  }
  return v;
}

/** Arrow hands DECIMAL columns back as unscaled integers (e.g. 129.99 → 12999); rescale them. */
function decimalToNumber(v: unknown, scale: number): number | null {
  if (v == null) return null;
  let big: bigint;
  if (typeof v === 'bigint') {
    big = v;
  } else if (v instanceof Uint32Array) {
    // little-endian 32-bit limbs, two's-complement
    big = BigInt(0);
    for (let i = v.length - 1; i >= 0; i--) big = (big << BigInt(32)) | BigInt(v[i]);
    const bits = BigInt(v.length * 32);
    if ((big >> (bits - BigInt(1))) & BigInt(1)) big -= BigInt(1) << bits;
  } else {
    const digits = String(
      typeof (v as { toJSON?: () => unknown }).toJSON === 'function'
        ? (v as { toJSON: () => unknown }).toJSON()
        : v,
    ).replace(/[^0-9-]/g, '');
    if (!/^-?\d+$/.test(digits)) return null;
    big = BigInt(digits);
  }
  return Number(big) / 10 ** scale;
}

export async function runQuery(sql: string): Promise<QueryResult> {
  const db = await getDB();
  const conn = await db.connect();
  const start = performance.now();
  try {
    const result = await conn.query(sql);
    const durationMs = performance.now() - start;
    const columns = result.schema.fields.map((f) => f.name);
    const columnTypes = result.schema.fields.map((f) => String(f.type));
    const converters = result.schema.fields.map((f) => {
      const type = f.type as { scale?: number };
      if (String(f.type).startsWith('Decimal') && typeof type.scale === 'number') {
        const scale = type.scale;
        return (v: unknown) => decimalToNumber(v, scale) ?? toDisplayValue(v);
      }
      return toDisplayValue;
    });
    const rows: unknown[][] = [];
    for (const batch of result.batches) {
      const n = batch.numRows;
      const cols = columns.map((_, i) => batch.getChildAt(i));
      for (let r = 0; r < n; r++) {
        rows.push(cols.map((c, i) => converters[i](c?.get(r))));
      }
    }
    return { columns, columnTypes, rows, rowCount: rows.length, durationMs };
  } finally {
    await conn.close();
  }
}

/** Run multiple statements separated by semicolons; returns the result of the last one that yields rows. */
export async function runStatements(sql: string): Promise<QueryResult> {
  return runQuery(sql);
}

export async function getSchema(): Promise<TableInfo[]> {
  const tablesRes = await runQuery(`
    SELECT table_schema, table_name, table_type
    FROM information_schema.tables
    WHERE table_schema NOT IN ('information_schema', 'pg_catalog')
    ORDER BY table_schema, table_name
  `);
  const colsRes = await runQuery(`
    SELECT table_schema, table_name, column_name, data_type
    FROM information_schema.columns
    WHERE table_schema NOT IN ('information_schema', 'pg_catalog')
    ORDER BY table_schema, table_name, ordinal_position
  `);

  const colMap = new Map<string, ColumnInfo[]>();
  for (const row of colsRes.rows) {
    const [schema, table, col, type] = row as string[];
    const key = `${schema}.${table}`;
    if (!colMap.has(key)) colMap.set(key, []);
    colMap.get(key)!.push({ name: col, type });
  }

  const tables: TableInfo[] = [];
  for (const row of tablesRes.rows) {
    const [schema, name, type] = row as string[];
    tables.push({
      name,
      schema,
      kind: String(type).toUpperCase().includes('VIEW') ? 'view' : 'table',
      columns: colMap.get(`${schema}.${name}`) ?? [],
      rowCount: null,
    });
  }

  // Best-effort row counts (fast on DuckDB)
  await Promise.all(
    tables.map(async (t) => {
      if (t.kind !== 'table') return;
      try {
        const r = await runQuery(`SELECT count(*) FROM "${t.schema}"."${t.name}"`);
        t.rowCount = Number(r.rows[0]?.[0] ?? 0);
      } catch {
        t.rowCount = null;
      }
    }),
  );

  return tables;
}

function sanitizeTableName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, '');
  let name = base.replace(/[^a-zA-Z0-9_]/g, '_');
  if (/^[0-9]/.test(name)) name = 't_' + name;
  return name.toLowerCase() || 'imported';
}

/** Import a dropped/selected file (CSV, TSV, JSON, NDJSON, Parquet) as a table. Returns the table name. */
export async function importFile(file: File): Promise<string> {
  const db = await getDB();
  const buf = new Uint8Array(await file.arrayBuffer());
  await db.registerFileBuffer(file.name, buf);
  const table = sanitizeTableName(file.name);
  const conn = await db.connect();
  try {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.parquet') || lower.endsWith('.pq')) {
      await conn.query(`CREATE OR REPLACE TABLE "${table}" AS SELECT * FROM read_parquet('${file.name}')`);
    } else if (lower.endsWith('.json') || lower.endsWith('.ndjson') || lower.endsWith('.jsonl')) {
      await conn.query(`CREATE OR REPLACE TABLE "${table}" AS SELECT * FROM read_json_auto('${file.name}')`);
    } else {
      // CSV / TSV / anything else: let DuckDB sniff it
      await conn.query(`CREATE OR REPLACE TABLE "${table}" AS SELECT * FROM read_csv_auto('${file.name}', header=true)`);
    }
    return table;
  } finally {
    await conn.close();
  }
}

export async function exportResultCSV(result: QueryResult): Promise<string> {
  const esc = (v: unknown) => {
    if (v == null) return '';
    const s = String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [result.columns.map(esc).join(',')];
  for (const row of result.rows) lines.push(row.map(esc).join(','));
  return lines.join('\n');
}

export function exportResultJSON(result: QueryResult): string {
  const objs = result.rows.map((row) =>
    Object.fromEntries(result.columns.map((c, i) => [c, row[i]])),
  );
  return JSON.stringify(objs, null, 2);
}
