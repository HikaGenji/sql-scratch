import { useMemo, useState } from 'react';
import type { QueryResult } from '../lib/duckdb';
import { exportResultCSV, exportResultJSON } from '../lib/duckdb';
import ChartView from './ChartView';

const PAGE = 100;

interface Props {
  result: QueryResult | null;
  error: string | null;
  running: boolean;
}

export default function ResultsPanel({ result, error, running }: Props) {
  const [view, setView] = useState<'table' | 'chart'>('table');
  const [shown, setShown] = useState(PAGE);

  const download = (content: string, name: string, type: string) => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (running) {
    return (
      <div className="results-panel">
        <div className="results-empty"><div className="spinner" /> Running query…</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="results-panel">
        <div className="results-error">
          <strong>Query error</strong>
          <pre>{error}</pre>
        </div>
      </div>
    );
  }

  if (!result) {
    return (
      <div className="results-panel">
        <div className="results-empty">Run a query (Ctrl/Cmd+Enter) to see results.</div>
      </div>
    );
  }

  return (
    <div className="results-panel">
      <div className="results-toolbar">
        <span className="results-meta">
          {result.rowCount.toLocaleString()} row{result.rowCount === 1 ? '' : 's'} · {result.durationMs.toFixed(1)} ms
          {result.truncated ? ' · truncated at server row limit' : ''}
        </span>
        <div className="results-actions">
          <div className="segmented">
            <button className={view === 'table' ? 'active' : ''} onClick={() => setView('table')}>Table</button>
            <button className={view === 'chart' ? 'active' : ''} onClick={() => setView('chart')}>Chart</button>
          </div>
          <button
            className="btn small"
            onClick={() => void exportResultCSV(result).then((csv) => download(csv, 'results.csv', 'text/csv'))}
          >CSV</button>
          <button
            className="btn small"
            onClick={() => download(exportResultJSON(result), 'results.json', 'application/json')}
          >JSON</button>
        </div>
      </div>
      {view === 'table' ? (
        <TableGrid result={result} shown={shown} onShowMore={() => setShown((s) => s + PAGE * 5)} />
      ) : (
        <ChartView result={result} />
      )}
    </div>
  );
}

function TableGrid({ result, shown, onShowMore }: { result: QueryResult; shown: number; onShowMore(): void }) {
  const rows = useMemo(() => result.rows.slice(0, shown), [result, shown]);
  if (result.columns.length === 0) {
    return <div className="results-empty">Statement executed successfully (no result set).</div>;
  }
  return (
    <div className="grid-wrap">
      <table className="grid">
        <thead>
          <tr>
            <th className="row-num">#</th>
            {result.columns.map((c, i) => (
              <th key={i} title={result.columnTypes[i]}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>
              <td className="row-num">{r + 1}</td>
              {row.map((v, c) => (
                <td key={c} className={v == null ? 'null-cell' : typeof v === 'number' ? 'num-cell' : ''}>
                  {v == null ? 'NULL' : String(v)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {result.rows.length > shown && (
        <button className="btn show-more" onClick={onShowMore}>
          Show more ({(result.rows.length - shown).toLocaleString()} remaining)
        </button>
      )}
    </div>
  );
}
