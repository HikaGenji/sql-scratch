import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { authMiddleware, authRequired, isAuthenticated, loginHandler } from './auth.js';
import {
  deleteConnection,
  getConnection,
  listConnections,
  upsertConnection,
} from './connections.js';
import { getSchema, invalidateConnection, runQuery, testConnection } from './query.js';
import type { ConnectionConfig } from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 8080);
// dist-server/index.js sits next to dist/ in the Docker image; in dev, both are under the repo root.
const DIST = [join(__dirname, '..', 'dist'), join(process.cwd(), 'dist')].find((p) =>
  existsSync(join(p, 'index.html')),
);

const app = express();
app.disable('x-powered-by');
app.use(compression());
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

const api = express.Router();
app.use('/api', api);
api.use(authMiddleware);

api.get('/status', (req, res) => {
  res.json({ backend: true, authRequired, authenticated: isAuthenticated(req) });
});

api.post('/login', loginHandler);

api.get('/connections', (_req, res) => {
  res.json(listConnections());
});

api.post('/connections', (req, res) => {
  const body = req.body as ConnectionConfig;
  if (!body?.name || !body?.type) {
    res.status(400).json({ error: 'name and type are required' });
    return;
  }
  const saved = upsertConnection(body);
  invalidateConnection(saved.id);
  res.json(saved);
});

api.delete('/connections/:id', (req, res) => {
  invalidateConnection(req.params.id);
  res.json({ ok: deleteConnection(req.params.id) });
});

api.post('/connections/:id/test', async (req, res) => {
  const conn = getConnection(req.params.id);
  if (!conn) {
    res.status(404).json({ error: 'Connection not found' });
    return;
  }
  try {
    await testConnection(conn);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

api.post('/query', async (req, res) => {
  const { connectionId, sql } = req.body as { connectionId?: string; sql?: string };
  if (!connectionId || !sql?.trim()) {
    res.status(400).json({ error: 'connectionId and sql are required' });
    return;
  }
  const conn = getConnection(connectionId);
  if (!conn) {
    res.status(404).json({ error: 'Connection not found' });
    return;
  }
  try {
    res.json(await runQuery(conn, sql));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

api.get('/schema/:id', async (req, res) => {
  const conn = getConnection(req.params.id);
  if (!conn) {
    res.status(404).json({ error: 'Connection not found' });
    return;
  }
  try {
    res.json(await getSchema(conn));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

if (DIST) {
  app.use(
    '/assets',
    express.static(join(DIST, 'assets'), { immutable: true, maxAge: '365d' }),
  );
  app.use(express.static(DIST));
  // SPA fallback
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) {
      next();
      return;
    }
    res.sendFile(join(DIST, 'index.html'));
  });
} else {
  console.warn('dist/ not found — API-only mode (run `npm run build` for the UI)');
}

app.listen(PORT, () => {
  console.log(`QuackPad server listening on http://localhost:${PORT}${authRequired ? ' (password protected)' : ''}`);
});
