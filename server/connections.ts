import { mkdirSync, readFileSync, writeFileSync, chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AttachEntry, ConnectionConfig } from './types.js';

const DATA_DIR = process.env.QUACKPAD_DATA_DIR ?? join(process.cwd(), 'data');
const FILE = join(DATA_DIR, 'connections.json');

let cache: ConnectionConfig[] | null = null;

function load(): ConnectionConfig[] {
  if (cache) return cache;
  try {
    cache = JSON.parse(readFileSync(FILE, 'utf8')) as ConnectionConfig[];
  } catch {
    cache = [];
  }
  return cache;
}

function persist(): void {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(FILE, JSON.stringify(cache ?? [], null, 2), 'utf8');
  try {
    chmodSync(FILE, 0o600);
  } catch {
    /* windows / restricted fs */
  }
}

export function dataFileExists(): boolean {
  return existsSync(FILE);
}

/** Public view: never expose stored passwords to the client. */
export interface SanitizedConnection extends Omit<ConnectionConfig, 'password' | 'attaches'> {
  hasPassword: boolean;
  attaches?: (Omit<AttachEntry, 'password'> & { hasPassword: boolean })[];
}

export function sanitize(c: ConnectionConfig): SanitizedConnection {
  const { password, attaches, ...rest } = c;
  return {
    ...rest,
    hasPassword: !!password,
    attaches: attaches?.map(({ password: p, ...a }) => ({ ...a, hasPassword: !!p })),
  };
}

export function listConnections(): SanitizedConnection[] {
  return load().map(sanitize);
}

export function getConnection(id: string): ConnectionConfig | undefined {
  return load().find((c) => c.id === id);
}

export function upsertConnection(input: ConnectionConfig): SanitizedConnection {
  const all = load();
  const existing = input.id ? all.find((c) => c.id === input.id) : undefined;
  const next: ConnectionConfig = {
    ...input,
    id: existing?.id ?? input.id ?? randomUUID(),
    // Empty password on update means "keep the stored one"
    password: input.password || existing?.password || undefined,
    attaches: input.attaches?.map((a, i) => ({
      ...a,
      password: a.password || existing?.attaches?.[i]?.password || undefined,
    })),
  };
  if (existing) {
    all[all.indexOf(existing)] = next;
  } else {
    all.push(next);
  }
  cache = all;
  persist();
  return sanitize(next);
}

export function deleteConnection(id: string): boolean {
  const all = load();
  const idx = all.findIndex((c) => c.id === id);
  if (idx === -1) return false;
  all.splice(idx, 1);
  cache = all;
  persist();
  return true;
}
