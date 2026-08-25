import type { QueryResult, TableInfo } from './duckdb';

export type ConnectionType = 'postgres' | 'mysql' | 'duckdb';

export interface AttachEntry {
  alias: string;
  type: 'postgres' | 'mysql';
  host: string;
  port: number;
  database: string;
  user: string;
  password?: string;
  hasPassword?: boolean;
}

export interface ServerConnection {
  id: string;
  name: string;
  type: ConnectionType;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  ssl?: boolean;
  hasPassword?: boolean;
  attaches?: AttachEntry[];
}

export interface BackendStatus {
  backend: boolean;
  authRequired: boolean;
  authenticated: boolean;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    credentials: 'same-origin',
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
    ...init,
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(body.error ?? `${res.status} ${res.statusText}`);
  }
  return body;
}

/** Returns null when no backend is reachable (pure static deploy → local-only mode). */
export async function detectBackend(): Promise<BackendStatus | null> {
  try {
    const res = await fetch('/api/status', { credentials: 'same-origin' });
    if (!res.ok) return null;
    const body = (await res.json()) as BackendStatus;
    return body.backend ? body : null;
  } catch {
    return null;
  }
}

export function login(password: string): Promise<{ ok: boolean }> {
  return call('/login', { method: 'POST', body: JSON.stringify({ password }) });
}

export function listConnections(): Promise<ServerConnection[]> {
  return call('/connections');
}

export function saveConnection(conn: Partial<ServerConnection>): Promise<ServerConnection> {
  return call('/connections', { method: 'POST', body: JSON.stringify(conn) });
}

export function deleteConnection(id: string): Promise<{ ok: boolean }> {
  return call(`/connections/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function testConnection(id: string): Promise<void> {
  await call(`/connections/${encodeURIComponent(id)}/test`, { method: 'POST' });
}

export function remoteQuery(connectionId: string, sql: string): Promise<QueryResult> {
  return call('/query', { method: 'POST', body: JSON.stringify({ connectionId, sql }) });
}

export function remoteSchema(connectionId: string): Promise<TableInfo[]> {
  return call(`/schema/${encodeURIComponent(connectionId)}`);
}
