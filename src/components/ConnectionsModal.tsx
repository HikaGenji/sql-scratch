import { useState } from 'react';
import { useStore } from '../store';
import type { AttachEntry, ConnectionType, ServerConnection } from '../lib/api';
import * as api from '../lib/api';

interface Props {
  onClose(): void;
}

const EMPTY: Partial<ServerConnection> = {
  name: '',
  type: 'postgres',
  host: 'localhost',
  port: 5432,
  database: '',
  user: '',
  password: '',
  ssl: false,
  attaches: [],
};

export default function ConnectionsModal({ onClose }: Props) {
  const connections = useStore((s) => s.connections);
  const loadConnections = useStore((s) => s.loadConnections);
  const [editing, setEditing] = useState<Partial<ServerConnection> | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  const startNew = () => {
    setMessage(null);
    setEditing({ ...EMPTY });
  };

  const startEdit = (c: ServerConnection) => {
    setMessage(null);
    setEditing({ ...c, password: '', attaches: c.attaches?.map((a) => ({ ...a, password: '' })) ?? [] });
  };

  const save = async (thenTest: boolean) => {
    if (!editing?.name?.trim()) {
      setMessage({ text: 'Name is required', ok: false });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const saved = await api.saveConnection(editing);
      await loadConnections();
      setEditing((e) => (e ? { ...e, id: saved.id } : e));
      if (thenTest) {
        await api.testConnection(saved.id);
        setMessage({ text: 'Connection OK ✓', ok: true });
      } else {
        setMessage({ text: 'Saved', ok: true });
      }
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : String(err), ok: false });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm('Delete this connection?')) return;
    try {
      await api.deleteConnection(id);
      await loadConnections();
      if (editing?.id === id) setEditing(null);
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : String(err), ok: false });
    }
  };

  const upd = (patch: Partial<ServerConnection>) => setEditing((e) => ({ ...e, ...patch }));

  const updAttach = (i: number, patch: Partial<AttachEntry>) =>
    setEditing((e) => ({
      ...e,
      attaches: e?.attaches?.map((a, j) => (j === i ? { ...a, ...patch } : a)) ?? [],
    }));

  const isDuck = editing?.type === 'duckdb';

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Database connections</h2>
          <button className="icon-btn" onClick={onClose} title="Close">✕</button>
        </div>
        <div className="modal-body">
          <div className="conn-list">
            <button className="btn small primary" onClick={startNew}>＋ New connection</button>
            {connections.map((c) => (
              <div key={c.id} className={`list-item ${editing?.id === c.id ? 'selected' : ''}`} onClick={() => startEdit(c)}>
                <div className="list-item-main">
                  <span className="list-item-title">{c.name}</span>
                  <span className="list-item-sub">
                    {c.type === 'duckdb'
                      ? `duckdb · ${c.attaches?.length ?? 0} attached DB${(c.attaches?.length ?? 0) === 1 ? '' : 's'}`
                      : `${c.type} · ${c.host ?? ''}${c.database ? '/' + c.database : ''}`}
                  </span>
                </div>
                <button className="icon-btn" title="Delete" onClick={(e) => { e.stopPropagation(); void remove(c.id); }}>🗑</button>
              </div>
            ))}
            {connections.length === 0 && <p className="panel-empty">No connections yet.</p>}
          </div>

          {editing ? (
            <div className="conn-form">
              <label>Name<input value={editing.name ?? ''} onChange={(e) => upd({ name: e.target.value })} placeholder="Production Postgres" /></label>
              <label>Type
                <select
                  value={editing.type}
                  onChange={(e) => {
                    const type = e.target.value as ConnectionType;
                    upd({ type, port: type === 'mysql' ? 3306 : type === 'postgres' ? 5432 : undefined });
                  }}
                >
                  <option value="postgres">PostgreSQL (native dialect)</option>
                  <option value="mysql">MySQL / MariaDB (native dialect)</option>
                  <option value="duckdb">DuckDB + ATTACH (cross-database joins)</option>
                </select>
              </label>

              {!isDuck && (
                <>
                  <div className="form-row">
                    <label className="grow">Host<input value={editing.host ?? ''} onChange={(e) => upd({ host: e.target.value })} /></label>
                    <label>Port<input type="number" value={editing.port ?? ''} onChange={(e) => upd({ port: Number(e.target.value) })} /></label>
                  </div>
                  <label>Database<input value={editing.database ?? ''} onChange={(e) => upd({ database: e.target.value })} /></label>
                  <div className="form-row">
                    <label className="grow">User<input value={editing.user ?? ''} onChange={(e) => upd({ user: e.target.value })} /></label>
                    <label className="grow">Password
                      <input
                        type="password"
                        value={editing.password ?? ''}
                        placeholder={editing.hasPassword ? '(unchanged)' : ''}
                        onChange={(e) => upd({ password: e.target.value })}
                      />
                    </label>
                  </div>
                  <label className="check"><input type="checkbox" checked={!!editing.ssl} onChange={(e) => upd({ ssl: e.target.checked })} /> Use SSL</label>
                </>
              )}

              {isDuck && (
                <div className="attach-list">
                  <p className="hint">
                    Queries run in a server-side DuckDB using <strong>DuckDB SQL</strong>. Each attached
                    database appears as a schema (e.g. <code>pg.public.users</code>) and you can join across them.
                  </p>
                  {(editing.attaches ?? []).map((a, i) => (
                    <div key={i} className="attach-entry">
                      <div className="form-row">
                        <label>Alias<input value={a.alias} onChange={(e) => updAttach(i, { alias: e.target.value })} placeholder="pg" /></label>
                        <label>Type
                          <select value={a.type} onChange={(e) => updAttach(i, { type: e.target.value as 'postgres' | 'mysql', port: e.target.value === 'mysql' ? 3306 : 5432 })}>
                            <option value="postgres">postgres</option>
                            <option value="mysql">mysql</option>
                          </select>
                        </label>
                        <button className="icon-btn" title="Remove" onClick={() => setEditing((e) => ({ ...e, attaches: e?.attaches?.filter((_, j) => j !== i) }))}>✕</button>
                      </div>
                      <div className="form-row">
                        <label className="grow">Host<input value={a.host} onChange={(e) => updAttach(i, { host: e.target.value })} /></label>
                        <label>Port<input type="number" value={a.port} onChange={(e) => updAttach(i, { port: Number(e.target.value) })} /></label>
                      </div>
                      <div className="form-row">
                        <label className="grow">Database<input value={a.database} onChange={(e) => updAttach(i, { database: e.target.value })} /></label>
                        <label className="grow">User<input value={a.user} onChange={(e) => updAttach(i, { user: e.target.value })} /></label>
                        <label className="grow">Password
                          <input type="password" value={a.password ?? ''} placeholder={a.hasPassword ? '(unchanged)' : ''} onChange={(e) => updAttach(i, { password: e.target.value })} />
                        </label>
                      </div>
                    </div>
                  ))}
                  <button
                    className="btn small"
                    onClick={() => setEditing((e) => ({
                      ...e,
                      attaches: [...(e?.attaches ?? []), { alias: `db${(e?.attaches?.length ?? 0) + 1}`, type: 'postgres', host: 'localhost', port: 5432, database: '', user: '' }],
                    }))}
                  >＋ Attach database</button>
                </div>
              )}

              <div className="form-actions">
                <button className="btn primary" disabled={busy} onClick={() => void save(false)}>Save</button>
                <button className="btn" disabled={busy} onClick={() => void save(true)}>{busy ? 'Testing…' : 'Save & test'}</button>
                {message && <span className={message.ok ? 'ok-text' : 'error-text'}>{message.text}</span>}
              </div>
            </div>
          ) : (
            <div className="conn-form conn-form-empty">
              <p className="panel-empty">Select a connection to edit it, or create a new one.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
