import type { TableInfo } from './duckdb';

export type NLEngineStatus = 'idle' | 'loading' | 'ready' | 'error' | 'unsupported';

export interface NLProgress {
  status: NLEngineStatus;
  progressText: string;
  progress: number; // 0..1
}

/**
 * Small instruction-tuned model that runs fully in the browser via WebLLM
 * (WebAssembly + WebGPU). ~360MB download, cached by the browser afterwards.
 */
export const NL_MODEL_ID = 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC';

type MLCEngine = {
  chat: {
    completions: {
      create(req: {
        messages: { role: 'system' | 'user'; content: string }[];
        temperature?: number;
        max_tokens?: number;
      }): Promise<{ choices: { message: { content: string | null } }[] }>;
    };
  };
};

let engine: MLCEngine | null = null;
let enginePromise: Promise<MLCEngine> | null = null;

export function isWebGPUAvailable(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator;
}

export function isModelReady(): boolean {
  return engine !== null;
}

export async function loadModel(onProgress: (p: NLProgress) => void): Promise<void> {
  if (engine) {
    onProgress({ status: 'ready', progressText: 'Model ready', progress: 1 });
    return;
  }
  if (!isWebGPUAvailable()) {
    onProgress({
      status: 'unsupported',
      progressText: 'WebGPU not available in this browser — using the built-in rule-based translator instead.',
      progress: 0,
    });
    return;
  }
  if (!enginePromise) {
    enginePromise = (async () => {
      // Lazy import keeps WebLLM (~1MB JS) out of the initial bundle.
      const webllm = await import('@mlc-ai/web-llm');
      const e = await webllm.CreateMLCEngine(NL_MODEL_ID, {
        initProgressCallback: (report) => {
          onProgress({
            status: 'loading',
            progressText: report.text,
            progress: report.progress ?? 0,
          });
        },
      });
      return e as unknown as MLCEngine;
    })();
  }
  try {
    engine = await enginePromise;
    onProgress({ status: 'ready', progressText: 'Model ready', progress: 1 });
  } catch (err) {
    enginePromise = null;
    onProgress({
      status: 'error',
      progressText: `Model failed to load: ${err instanceof Error ? err.message : String(err)}`,
      progress: 0,
    });
  }
}

function schemaDDL(schema: TableInfo[]): string {
  return schema
    .map(
      (t) =>
        `CREATE ${t.kind === 'view' ? 'VIEW' : 'TABLE'} ${t.name} (\n` +
        t.columns.map((c) => `  ${c.name} ${c.type}`).join(',\n') +
        '\n);',
    )
    .join('\n\n');
}

function extractSQL(text: string): string {
  const fenced = text.match(/```(?:sql)?\s*([\s\S]*?)```/i);
  let sql = fenced ? fenced[1] : text;
  sql = sql.trim();
  // Strip leading chatter before the first SQL keyword if present
  const m = sql.match(/\b(SELECT|WITH|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|SHOW|DESCRIBE|PIVOT|SUMMARIZE)\b[\s\S]*/i);
  if (m) sql = m[0];
  return sql.trim().replace(/;\s*$/, '') + ';';
}

export type NLDialect = 'DuckDB' | 'PostgreSQL' | 'MySQL';

/** Translate with the in-browser LLM. Requires loadModel() to have completed. */
export async function llmTranslate(
  question: string,
  schema: TableInfo[],
  dialect: NLDialect = 'DuckDB',
): Promise<string> {
  if (!engine) throw new Error('Model not loaded');
  const system = [
    `You are an expert ${dialect} SQL generator.`,
    `Given a database schema and a question, reply with ONE valid ${dialect} SQL query and nothing else.`,
    'No explanations, no markdown fences, just the SQL statement.',
    'Use only tables and columns from the schema. Prefer explicit JOINs and lowercase keywords are fine.',
    '',
    'Schema:',
    schemaDDL(schema),
  ].join('\n');

  const res = await engine.chat.completions.create({
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: question },
    ],
    temperature: 0,
    max_tokens: 400,
  });
  const raw = res.choices[0]?.message?.content ?? '';
  if (!raw.trim()) throw new Error('Model returned an empty response');
  return extractSQL(raw);
}

/* ------------------------------------------------------------------ */
/* Rule-based fallback: instant, offline, no model download required.  */
/* ------------------------------------------------------------------ */

interface MatchedTable {
  table: TableInfo;
  score: number;
}

function singularize(w: string): string {
  if (w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.endsWith('ses')) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

function findTables(question: string, schema: TableInfo[]): MatchedTable[] {
  const words = question.toLowerCase().split(/[^a-z0-9_]+/).filter(Boolean);
  const wordSet = new Set([...words, ...words.map(singularize)]);
  const matches: MatchedTable[] = [];
  for (const t of schema) {
    const name = t.name.toLowerCase();
    let score = 0;
    if (wordSet.has(name) || wordSet.has(singularize(name))) score += 10;
    else if (words.some((w) => name.includes(w) && w.length > 3)) score += 4;
    for (const c of t.columns) {
      if (wordSet.has(c.name.toLowerCase())) score += 1;
    }
    if (score > 0) matches.push({ table: t, score });
  }
  return matches.sort((a, b) => b.score - a.score);
}

function findColumn(question: string, table: TableInfo, kind?: 'numeric' | 'date'): string | null {
  const numericTypes = /INT|DECIMAL|DOUBLE|FLOAT|NUMERIC|BIGINT|HUGEINT|REAL/i;
  const dateTypes = /DATE|TIME/i;
  const words = new Set(
    question.toLowerCase().split(/[^a-z0-9_]+/).filter(Boolean).map((w) => [w, singularize(w)]).flat(),
  );
  for (const c of table.columns) {
    const matchesKind =
      !kind ||
      (kind === 'numeric' && numericTypes.test(c.type)) ||
      (kind === 'date' && dateTypes.test(c.type));
    if (matchesKind && (words.has(c.name.toLowerCase()) || words.has(singularize(c.name.toLowerCase())))) {
      return c.name;
    }
  }
  if (kind === 'numeric') {
    const c = table.columns.find((c) => numericTypes.test(c.type) && !/id$/i.test(c.name));
    return c?.name ?? null;
  }
  if (kind === 'date') {
    const c = table.columns.find((c) => dateTypes.test(c.type));
    return c?.name ?? null;
  }
  return null;
}

/**
 * Heuristic NL→SQL: covers the common "show / count / top N / average / group by"
 * shapes so natural language works even before (or without) the LLM.
 */
export function heuristicTranslate(
  question: string,
  schema: TableInfo[],
  dialect: NLDialect = 'DuckDB',
): string | null {
  const q = question.toLowerCase().trim();
  if (!q || schema.length === 0) return null;
  const tables = findTables(q, schema);
  if (tables.length === 0) return null;
  const qc = dialect === 'MySQL' ? '`' : '"';
  const qi = (name: string) => `${qc}${name}${qc}`;
  const t = tables[0].table;
  const tn = qi(t.name);

  const limitMatch = q.match(/\b(?:top|first|limit)\s+(\d+)/);
  const limit = limitMatch ? parseInt(limitMatch[1], 10) : null;

  // "how many X" / "count of X" / "number of X"
  if (/\b(how many|count|number of)\b/.test(q)) {
    const groupCol = q.match(/\b(?:by|per|for each|grouped by)\s+([a-z0-9_ ]+)/);
    if (groupCol) {
      const col = findColumn(groupCol[1], t);
      if (col) {
        return `SELECT ${qi(col)}, count(*) AS count\nFROM ${tn}\nGROUP BY ${qi(col)}\nORDER BY count DESC;`;
      }
    }
    return `SELECT count(*) AS count FROM ${tn};`;
  }

  // "average/sum/min/max <col> ..."
  const aggMatch = q.match(/\b(average|avg|mean|total|sum|maximum|max|highest|minimum|min|lowest)\b/);
  if (aggMatch) {
    const fn = { average: 'avg', avg: 'avg', mean: 'avg', total: 'sum', sum: 'sum', maximum: 'max', max: 'max', highest: 'max', minimum: 'min', min: 'min', lowest: 'min' }[aggMatch[1]]!;
    const col = findColumn(q, t, 'numeric');
    if (col) {
      const groupCol = q.match(/\b(?:by|per|for each|grouped by)\s+([a-z0-9_ ]+)/);
      if (groupCol) {
        const gcol = findColumn(groupCol[1], t);
        if (gcol) {
          return `SELECT ${qi(gcol)}, ${fn}(${qi(col)}) AS ${fn}_${col}\nFROM ${tn}\nGROUP BY ${qi(gcol)}\nORDER BY ${fn}_${col} DESC;`;
        }
      }
      return `SELECT ${fn}(${qi(col)}) AS ${fn}_${col} FROM ${tn};`;
    }
  }

  // "top N X by <col>"
  if (limit && /\bby\b/.test(q)) {
    const col = findColumn(q.split(/\bby\b/)[1] ?? '', t) ?? findColumn(q, t, 'numeric');
    if (col) {
      return `SELECT *\nFROM ${tn}\nORDER BY ${qi(col)} DESC\nLIMIT ${limit};`;
    }
  }

  // "recent / latest X"
  if (/\b(recent|latest|newest|last)\b/.test(q)) {
    const dcol = findColumn(q, t, 'date');
    if (dcol) {
      return `SELECT *\nFROM ${tn}\nORDER BY ${qi(dcol)} DESC\nLIMIT ${limit ?? 20};`;
    }
  }

  // Default: show rows
  if (/\b(show|list|display|get|select|all|view|see)\b/.test(q) || tables[0].score >= 10) {
    return `SELECT * FROM ${tn}${limit ? `\nLIMIT ${limit}` : '\nLIMIT 100'};`;
  }

  return null;
}
