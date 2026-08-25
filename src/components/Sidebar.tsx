import { useState } from 'react';
import { useStore } from '../store';
import type { TableInfo } from '../lib/duckdb';

type Section = 'schema' | 'saved' | 'history';

export default function Sidebar() {
  const [section, setSection] = useState<Section>('schema');
  return (
    <aside className="sidebar">
      <div className="sidebar-tabs">
        <button className={section === 'schema' ? 'active' : ''} onClick={() => setSection('schema')} title="Database schema">Schema</button>
        <button className={section === 'saved' ? 'active' : ''} onClick={() => setSection('saved')} title="Saved queries">Saved</button>
        <button className={section === 'history' ? 'active' : ''} onClick={() => setSection('history')} title="Query history">History</button>
      </div>
      <div className="sidebar-body">
        {section === 'schema' && <SchemaPanel />}
        {section === 'saved' && <SavedPanel />}
        {section === 'history' && <HistoryPanel />}
      </div>
    </aside>
  );
}

function SchemaPanel() {
  const schema = useStore((s) => s.schema);
  const refreshSchema = useStore((s) => s.refreshSchema);
  const addTab = useStore((s) => s.addTab);
  const runTab = useStore((s) => s.runTab);

  const preview = (t: TableInfo) => {
    const sql = `SELECT * FROM "${t.name}" LIMIT 100;`;
    const id = addTab(sql, t.name);
    void runTab(id, sql);
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <span>{schema.length} table{schema.length === 1 ? '' : 's'}</span>
        <button className="icon-btn" onClick={() => void refreshSchema()} title="Refresh schema">↻</button>
      </div>
      {schema.length === 0 && (
        <p className="panel-empty">No tables yet. Drop a CSV, Parquet, or JSON file anywhere to import it.</p>
      )}
      {schema.map((t) => (
        <TableItem key={`${t.schema}.${t.name}`} table={t} onPreview={() => preview(t)} />
      ))}
    </div>
  );
}

function TableItem({ table, onPreview }: { table: TableInfo; onPreview(): void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="table-item">
      <div className="table-row" onClick={() => setOpen(!open)}>
        <span className="chevron">{open ? '▾' : '▸'}</span>
        <span className="table-icon">{table.kind === 'view' ? '☰' : '▦'}</span>
        <span className="table-name" title={`${table.schema}.${table.name}`}>{table.name}</span>
        {table.rowCount != null && <span className="table-count">{table.rowCount.toLocaleString()}</span>}
        <button
          className="icon-btn table-preview"
          title="Preview 100 rows"
          onClick={(e) => { e.stopPropagation(); onPreview(); }}
        >▶</button>
      </div>
      {open && (
        <ul className="column-list">
          {table.columns.map((c) => (
            <li key={c.name}>
              <span className="col-name">{c.name}</span>
              <span className="col-type">{c.type}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SavedPanel() {
  const savedQueries = useStore((s) => s.savedQueries);
  const deleteSavedQuery = useStore((s) => s.deleteSavedQuery);
  const addTab = useStore((s) => s.addTab);

  return (
    <div className="panel">
      <div className="panel-header"><span>{savedQueries.length} saved</span></div>
      {savedQueries.length === 0 && (
        <p className="panel-empty">Nothing saved yet. Use the 💾 Save button above the editor.</p>
      )}
      {savedQueries.map((q) => (
        <div key={q.id} className="list-item" onClick={() => addTab(q.sql, q.name)} title={q.sql}>
          <div className="list-item-main">
            <span className="list-item-title">{q.name}</span>
            <span className="list-item-sub">{new Date(q.createdAt).toLocaleDateString()}</span>
          </div>
          <button
            className="icon-btn"
            title="Delete saved query"
            onClick={(e) => { e.stopPropagation(); deleteSavedQuery(q.id); }}
          >✕</button>
        </div>
      ))}
    </div>
  );
}

function HistoryPanel() {
  const history = useStore((s) => s.history);
  const clearHistory = useStore((s) => s.clearHistory);
  const addTab = useStore((s) => s.addTab);

  return (
    <div className="panel">
      <div className="panel-header">
        <span>{history.length} run{history.length === 1 ? '' : 's'}</span>
        {history.length > 0 && (
          <button className="icon-btn" onClick={clearHistory} title="Clear history">🗑</button>
        )}
      </div>
      {history.length === 0 && <p className="panel-empty">Queries you run will appear here.</p>}
      {history.map((h) => (
        <div key={h.id} className="list-item" onClick={() => addTab(h.sql)} title={h.sql}>
          <div className="list-item-main">
            <span className={`list-item-title mono ${h.ok ? '' : 'error-text'}`}>
              {h.sql.replace(/\s+/g, ' ').slice(0, 60)}
            </span>
            <span className="list-item-sub">
              {new Date(h.at).toLocaleTimeString()} · {h.ok ? `${h.rowCount} rows · ${h.durationMs.toFixed(0)}ms` : 'error'}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
