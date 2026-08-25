import { useState } from 'react';
import { LOCAL_CONNECTION_ID, useStore } from '../store';
import type { NLDialect } from '../lib/nl2sql';
import { heuristicTranslate, isModelReady, isWebGPUAvailable, llmTranslate, loadModel, NL_MODEL_ID } from '../lib/nl2sql';

interface Props {
  onSQL(sql: string, autoRun: boolean): void;
}

export default function NLBar({ onSQL }: Props) {
  const [question, setQuestion] = useState('');
  const tabs = useStore((s) => s.tabs);
  const activeTabId = useStore((s) => s.activeTabId);
  const connections = useStore((s) => s.connections);
  const localSchema = useStore((s) => s.schema);
  const remoteSchemas = useStore((s) => s.remoteSchemas);
  const nlStatus = useStore((s) => s.nlStatus);
  const nlProgressText = useStore((s) => s.nlProgressText);
  const nlProgress = useStore((s) => s.nlProgress);
  const nlBusy = useStore((s) => s.nlBusy);
  const setNL = useStore((s) => s.setNL);
  const setNLBusy = useStore((s) => s.setNLBusy);
  const [notice, setNotice] = useState<string | null>(null);

  const connectionId = tabs.find((t) => t.id === activeTabId)?.connectionId ?? LOCAL_CONNECTION_ID;
  const conn = connections.find((c) => c.id === connectionId);
  const schema = connectionId === LOCAL_CONNECTION_ID ? localSchema : remoteSchemas[connectionId] ?? [];
  const dialect: NLDialect =
    connectionId === LOCAL_CONNECTION_ID || conn?.type === 'duckdb'
      ? 'DuckDB'
      : conn?.type === 'mysql'
        ? 'MySQL'
        : 'PostgreSQL';

  const webgpu = isWebGPUAvailable();

  const enableModel = () => {
    void loadModel((p) => setNL(p.status, p.progressText, p.progress));
  };

  const ask = async () => {
    const q = question.trim();
    if (!q || nlBusy) return;
    setNotice(null);
    setNLBusy(true);
    try {
      if (isModelReady()) {
        const sql = await llmTranslate(q, schema, dialect);
        onSQL(`-- ${q}\n${sql}`, true);
      } else {
        const sql = heuristicTranslate(q, schema, dialect);
        if (sql) {
          onSQL(`-- ${q}\n-- (rule-based translation${webgpu ? ' — enable the AI model for harder questions' : ''})\n${sql}`, true);
        } else {
          setNotice(
            webgpu
              ? "The quick rule-based translator couldn't handle that — enable the in-browser AI model (⚡) for open-ended questions."
              : "Couldn't translate that. Try naming a table, e.g. “top 10 orders by quantity”.",
          );
        }
      }
    } catch (err) {
      setNotice(`Translation failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setNLBusy(false);
    }
  };

  return (
    <div className="nl-bar">
      <span className="nl-icon" title="Natural language to SQL">✨</span>
      <input
        className="nl-input"
        type="text"
        placeholder={`Ask in plain English — generates ${dialect} SQL for ${conn?.name ?? 'the local database'}`}
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') void ask(); }}
        disabled={nlBusy}
      />
      <button className="btn primary" onClick={() => void ask()} disabled={nlBusy || !question.trim()}>
        {nlBusy ? 'Thinking…' : 'Ask'}
      </button>

      {nlStatus === 'ready' ? (
        <span className="nl-status ready" title={`In-browser model ${NL_MODEL_ID} is loaded`}>⚡ AI on</span>
      ) : nlStatus === 'loading' ? (
        <span className="nl-status loading" title={nlProgressText}>
          <span className="spinner small" /> {Math.round(nlProgress * 100)}%
        </span>
      ) : webgpu ? (
        <button
          className="btn small ghost"
          onClick={enableModel}
          title={`Download & run ${NL_MODEL_ID} fully in your browser (~350MB once, then cached). Until then a fast rule-based translator is used.`}
        >⚡ Enable AI model</button>
      ) : (
        <span className="nl-status" title="WebGPU is not available in this browser; the rule-based translator is used instead.">rule-based</span>
      )}

      {(notice || nlStatus === 'error' || nlStatus === 'unsupported') && (
        <div className="nl-notice">{notice ?? nlProgressText}</div>
      )}
    </div>
  );
}
