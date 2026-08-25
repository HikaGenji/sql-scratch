import { create } from 'zustand';
import type { QueryResult, TableInfo } from './lib/duckdb';
import { getSchema, runQuery } from './lib/duckdb';
import type { NLEngineStatus } from './lib/nl2sql';
import type { BackendStatus, ServerConnection } from './lib/api';
import * as api from './lib/api';

export const LOCAL_CONNECTION_ID = 'local';

export interface QueryTab {
  id: string;
  title: string;
  sql: string;
  connectionId: string;
  result: QueryResult | null;
  error: string | null;
  running: boolean;
  lastRunSql?: string;
}

export interface SavedQuery {
  id: string;
  name: string;
  sql: string;
  createdAt: number;
}

export interface HistoryEntry {
  id: string;
  sql: string;
  at: number;
  durationMs: number;
  rowCount: number;
  ok: boolean;
  connectionName?: string;
}

interface AppState {
  ready: boolean;
  initError: string | null;
  /** Schema of the in-browser DuckDB database. */
  schema: TableInfo[];
  /** Schemas of server-side connections, keyed by connection id. */
  remoteSchemas: Record<string, TableInfo[]>;
  backend: BackendStatus | null;
  connections: ServerConnection[];
  tabs: QueryTab[];
  activeTabId: string;
  savedQueries: SavedQuery[];
  history: HistoryEntry[];
  nlStatus: NLEngineStatus;
  nlProgressText: string;
  nlProgress: number;
  nlBusy: boolean;

  setReady(ready: boolean, error?: string | null): void;
  initBackend(): Promise<void>;
  setAuthenticated(): void;
  loadConnections(): Promise<void>;
  refreshSchema(): Promise<void>;
  loadRemoteSchema(connectionId: string): Promise<void>;
  schemaFor(connectionId: string): TableInfo[];
  connectionName(connectionId: string): string;
  addTab(sql?: string, title?: string, connectionId?: string): string;
  closeTab(id: string): void;
  setActiveTab(id: string): void;
  updateTabSql(id: string, sql: string): void;
  setTabConnection(id: string, connectionId: string): void;
  renameTab(id: string, title: string): void;
  runTab(id: string, sqlOverride?: string): Promise<void>;
  saveQuery(name: string, sql: string): void;
  deleteSavedQuery(id: string): void;
  clearHistory(): void;
  setNL(status: NLEngineStatus, text: string, progress: number): void;
  setNLBusy(busy: boolean): void;
}

let tabCounter = 0;
const uid = () => `${Date.now().toString(36)}-${(++tabCounter).toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;

const LS_SAVED = 'quackpad.savedQueries';
const LS_HISTORY = 'quackpad.history';

function loadLS<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveLS(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* quota / private mode — ignore */
  }
}

const DDL_RE = /\b(CREATE|DROP|ALTER|INSERT|UPDATE|DELETE|COPY|ATTACH|DETACH|IMPORT|LOAD)\b/i;

export const useStore = create<AppState>((set, get) => ({
  ready: false,
  initError: null,
  schema: [],
  remoteSchemas: {},
  backend: null,
  connections: [],
  tabs: [],
  activeTabId: '',
  savedQueries: loadLS<SavedQuery[]>(LS_SAVED, []),
  history: loadLS<HistoryEntry[]>(LS_HISTORY, []),
  nlStatus: 'idle',
  nlProgressText: '',
  nlProgress: 0,
  nlBusy: false,

  setReady(ready, error = null) {
    set({ ready, initError: error });
  },

  async initBackend() {
    const backend = await api.detectBackend();
    set({ backend });
    if (backend && (!backend.authRequired || backend.authenticated)) {
      await get().loadConnections();
    }
  },

  setAuthenticated() {
    const backend = get().backend;
    if (backend) set({ backend: { ...backend, authenticated: true } });
    void get().loadConnections();
  },

  async loadConnections() {
    try {
      const connections = await api.listConnections();
      set({ connections });
    } catch (err) {
      console.error('Failed to load connections', err);
    }
  },

  async refreshSchema() {
    try {
      const schema = await getSchema();
      set({ schema });
    } catch (err) {
      console.error('Failed to refresh schema', err);
    }
  },

  async loadRemoteSchema(connectionId) {
    try {
      const schema = await api.remoteSchema(connectionId);
      set((s) => ({ remoteSchemas: { ...s.remoteSchemas, [connectionId]: schema } }));
    } catch (err) {
      console.error('Failed to load remote schema', err);
      set((s) => ({ remoteSchemas: { ...s.remoteSchemas, [connectionId]: [] } }));
    }
  },

  schemaFor(connectionId) {
    return connectionId === LOCAL_CONNECTION_ID
      ? get().schema
      : get().remoteSchemas[connectionId] ?? [];
  },

  connectionName(connectionId) {
    if (connectionId === LOCAL_CONNECTION_ID) return 'Local DuckDB';
    return get().connections.find((c) => c.id === connectionId)?.name ?? 'unknown';
  },

  addTab(sql = '', title, connectionId) {
    const id = uid();
    const n = get().tabs.length + 1;
    const activeConn =
      connectionId ??
      get().tabs.find((t) => t.id === get().activeTabId)?.connectionId ??
      LOCAL_CONNECTION_ID;
    const tab: QueryTab = {
      id,
      title: title ?? `Query ${n}`,
      sql,
      connectionId: activeConn,
      result: null,
      error: null,
      running: false,
    };
    set((s) => ({ tabs: [...s.tabs, tab], activeTabId: id }));
    return id;
  },

  closeTab(id) {
    set((s) => {
      const tabs = s.tabs.filter((t) => t.id !== id);
      let activeTabId = s.activeTabId;
      if (activeTabId === id) {
        const idx = s.tabs.findIndex((t) => t.id === id);
        activeTabId = tabs[Math.min(idx, tabs.length - 1)]?.id ?? '';
      }
      return { tabs, activeTabId };
    });
    if (get().tabs.length === 0) get().addTab();
  },

  setActiveTab(id) {
    set({ activeTabId: id });
  },

  updateTabSql(id, sql) {
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, sql } : t)) }));
  },

  setTabConnection(id, connectionId) {
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, connectionId } : t)) }));
    if (connectionId !== LOCAL_CONNECTION_ID && !get().remoteSchemas[connectionId]) {
      void get().loadRemoteSchema(connectionId);
    }
  },

  renameTab(id, title) {
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, title } : t)) }));
  },

  async runTab(id, sqlOverride) {
    const tab = get().tabs.find((t) => t.id === id);
    if (!tab || tab.running) return;
    const sql = (sqlOverride ?? tab.sql).trim();
    if (!sql) return;
    const connectionId = tab.connectionId;

    set((s) => ({
      tabs: s.tabs.map((t) => (t.id === id ? { ...t, running: true, error: null } : t)),
    }));

    const started = Date.now();
    const record = (durationMs: number, rowCount: number, ok: boolean) => {
      const entry: HistoryEntry = {
        id: uid(), sql, at: started, durationMs, rowCount, ok,
        connectionName: get().connectionName(connectionId),
      };
      const history = [entry, ...get().history].slice(0, 200);
      set({ history });
      saveLS(LS_HISTORY, history);
    };

    try {
      const result =
        connectionId === LOCAL_CONNECTION_ID
          ? await runQuery(sql)
          : await api.remoteQuery(connectionId, sql);
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.id === id ? { ...t, running: false, result, error: null, lastRunSql: sql } : t,
        ),
      }));
      record(result.durationMs, result.rowCount, true);
      if (DDL_RE.test(sql)) {
        if (connectionId === LOCAL_CONNECTION_ID) await get().refreshSchema();
        else await get().loadRemoteSchema(connectionId);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.id === id ? { ...t, running: false, error: message, lastRunSql: sql } : t,
        ),
      }));
      record(Date.now() - started, 0, false);
    }
  },

  saveQuery(name, sql) {
    const saved: SavedQuery = { id: uid(), name, sql, createdAt: Date.now() };
    const savedQueries = [saved, ...get().savedQueries];
    set({ savedQueries });
    saveLS(LS_SAVED, savedQueries);
  },

  deleteSavedQuery(id) {
    const savedQueries = get().savedQueries.filter((q) => q.id !== id);
    set({ savedQueries });
    saveLS(LS_SAVED, savedQueries);
  },

  clearHistory() {
    set({ history: [] });
    saveLS(LS_HISTORY, []);
  },

  setNL(status, text, progress) {
    set({ nlStatus: status, nlProgressText: text, nlProgress: progress });
  },

  setNLBusy(busy) {
    set({ nlBusy: busy });
  },
}));
