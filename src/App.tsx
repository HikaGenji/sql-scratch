import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from './store';
import { getDB, importFile } from './lib/duckdb';
import { seedSampleData, WELCOME_SQL } from './lib/sampleData';
import Sidebar from './components/Sidebar';
import SQLEditor from './components/SQLEditor';
import ResultsPanel from './components/ResultsPanel';
import NLBar from './components/NLBar';

export default function App() {
  const ready = useStore((s) => s.ready);
  const initError = useStore((s) => s.initError);
  const setReady = useStore((s) => s.setReady);
  const refreshSchema = useStore((s) => s.refreshSchema);
  const tabs = useStore((s) => s.tabs);
  const activeTabId = useStore((s) => s.activeTabId);
  const addTab = useStore((s) => s.addTab);
  const closeTab = useStore((s) => s.closeTab);
  const setActiveTab = useStore((s) => s.setActiveTab);
  const updateTabSql = useStore((s) => s.updateTabSql);
  const runTab = useStore((s) => s.runTab);
  const saveQuery = useStore((s) => s.saveQuery);
  const schema = useStore((s) => s.schema);

  const [dragOver, setDragOver] = useState(false);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const initStarted = useRef(false);

  useEffect(() => {
    if (initStarted.current) return;
    initStarted.current = true;
    (async () => {
      try {
        await getDB();
        await seedSampleData();
        await refreshSchema();
        setReady(true);
        useStore.getState().addTab(WELCOME_SQL, 'Welcome');
      } catch (err) {
        setReady(false, err instanceof Error ? err.message : String(err));
      }
    })();
  }, [refreshSchema, setReady]);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;

  const handleFiles = useCallback(
    async (files: FileList | File[]) => {
      const names: string[] = [];
      for (const file of Array.from(files)) {
        try {
          names.push(await importFile(file));
        } catch (err) {
          setImportMsg(`Failed to import ${file.name}: ${err instanceof Error ? err.message : String(err)}`);
          setTimeout(() => setImportMsg(null), 6000);
          return;
        }
      }
      await refreshSchema();
      if (names.length > 0) {
        setImportMsg(`Imported ${names.map((n) => `"${n}"`).join(', ')}`);
        setTimeout(() => setImportMsg(null), 5000);
        const sql = `SELECT * FROM "${names[0]}" LIMIT 100;`;
        const id = useStore.getState().addTab(sql, names[0]);
        void useStore.getState().runTab(id, sql);
      }
    },
    [refreshSchema],
  );

  const onNLSQL = useCallback(
    (sql: string, autoRun: boolean) => {
      const state = useStore.getState();
      const active = state.tabs.find((t) => t.id === state.activeTabId);
      let id: string;
      if (active && !active.sql.trim()) {
        id = active.id;
        state.updateTabSql(id, sql);
      } else {
        id = state.addTab(sql, 'NL query');
      }
      if (autoRun) void state.runTab(id, sql);
    },
    [],
  );

  const onSave = () => {
    if (!activeTab || !activeTab.sql.trim()) return;
    const name = window.prompt('Save query as:', activeTab.title);
    if (name) {
      saveQuery(name, activeTab.sql);
      useStore.getState().renameTab(activeTab.id, name);
    }
  };

  if (initError) {
    return (
      <div className="boot-screen">
        <h1>🦆 QuackPad</h1>
        <p className="error-text">Failed to start DuckDB-WASM: {initError}</p>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="boot-screen">
        <h1>🦆 QuackPad</h1>
        <p><span className="spinner" /> Starting the in-browser DuckDB engine…</p>
      </div>
    );
  }

  return (
    <div
      className={`app ${dragOver ? 'drag-over' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={(e) => { if (e.target === e.currentTarget) setDragOver(false); }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer.files.length) void handleFiles(e.dataTransfer.files);
      }}
    >
      <header className="topbar">
        <div className="brand">
          <span className="brand-logo">🦆</span>
          <span className="brand-name">QuackPad</span>
          <span className="brand-sub">SQL IDE · DuckDB-WASM · runs entirely in your browser</span>
        </div>
        <div className="topbar-actions">
          <button className="btn small" onClick={() => fileInputRef.current?.click()} title="Import CSV / Parquet / JSON files as tables">
            ⬆ Import data
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".csv,.tsv,.txt,.json,.ndjson,.jsonl,.parquet,.pq"
            style={{ display: 'none' }}
            onChange={(e) => { if (e.target.files?.length) void handleFiles(e.target.files); e.target.value = ''; }}
          />
          <a className="btn small ghost" href="https://duckdb.org/docs/sql/introduction" target="_blank" rel="noreferrer">DuckDB docs</a>
        </div>
      </header>

      <div className="main">
        <Sidebar />
        <section className="workspace">
          <NLBar onSQL={onNLSQL} />

          <div className="tab-bar">
            {tabs.map((t) => (
              <div
                key={t.id}
                className={`tab ${t.id === activeTabId ? 'active' : ''}`}
                onClick={() => setActiveTab(t.id)}
              >
                <span className="tab-title">{t.title}</span>
                {t.running && <span className="spinner small" />}
                <button
                  className="tab-close"
                  onClick={(e) => { e.stopPropagation(); closeTab(t.id); }}
                  title="Close tab"
                >×</button>
              </div>
            ))}
            <button className="tab-add" onClick={() => addTab()} title="New query tab">＋</button>
          </div>

          {activeTab && (
            <>
              <div className="editor-toolbar">
                <button
                  className="btn primary small"
                  disabled={activeTab.running || !activeTab.sql.trim()}
                  onClick={() => void runTab(activeTab.id)}
                  title="Run (Ctrl/Cmd+Enter)"
                >
                  {activeTab.running ? 'Running…' : '▶ Run'}
                </button>
                <button className="btn small" onClick={onSave} disabled={!activeTab.sql.trim()} title="Save query">💾 Save</button>
                <span className="toolbar-hint">Ctrl/Cmd+Enter runs the query (or just the selected text)</span>
              </div>

              <div className="editor-wrap">
                <SQLEditor
                  key={activeTab.id}
                  value={activeTab.sql}
                  schema={schema}
                  onChange={(sql) => updateTabSql(activeTab.id, sql)}
                  onRun={(selection) => void runTab(activeTab.id, selection)}
                />
              </div>

              <ResultsPanel key={activeTab.id} result={activeTab.result} error={activeTab.error} running={activeTab.running} />
            </>
          )}
        </section>
      </div>

      {importMsg && <div className="toast">{importMsg}</div>}
      {dragOver && (
        <div className="drop-overlay">
          <div className="drop-box">Drop CSV / Parquet / JSON files to import them as tables</div>
        </div>
      )}
    </div>
  );
}
