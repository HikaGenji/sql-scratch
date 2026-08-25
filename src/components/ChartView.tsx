import { useMemo, useState } from 'react';
import type { QueryResult } from '../lib/duckdb';

// Dark-mode categorical slots, validated (CVD + contrast) against the app surface.
const SERIES_COLORS = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300'];
const MAX_POINTS = 500;
const MAX_SERIES = SERIES_COLORS.length;

interface Props {
  result: QueryResult;
}

function isNumericColumn(result: QueryResult, idx: number): boolean {
  return result.rows.slice(0, 50).every((r) => r[idx] == null || typeof r[idx] === 'number');
}

export default function ChartView({ result }: Props) {
  const numericCols = useMemo(
    () => result.columns.map((_, i) => i).filter((i) => isNumericColumn(result, i)),
    [result],
  );
  // -1 means "row number" — used when every column is numeric
  const defaultX = result.columns.findIndex((_, i) => !numericCols.includes(i));
  const [xCol, setXCol] = useState(defaultX);
  const [yCols, setYCols] = useState<number[]>(() => numericCols.filter((i) => i !== defaultX).slice(0, 1));
  const [kind, setKind] = useState<'bar' | 'line'>('bar');
  const [hover, setHover] = useState<{ row: number; x: number; y: number } | null>(null);

  const rows = useMemo(() => result.rows.slice(0, MAX_POINTS), [result]);

  if (result.rowCount === 0 || numericCols.length === 0) {
    return <div className="results-empty">Charting needs at least one numeric column and one row.</div>;
  }

  const toggleY = (i: number) => {
    setYCols((cur) =>
      cur.includes(i) ? cur.filter((c) => c !== i) : cur.length < MAX_SERIES ? [...cur, i] : cur,
    );
  };

  const W = 900;
  const H = 340;
  const M = { top: 16, right: 16, bottom: 46, left: 64 };
  const iw = W - M.left - M.right;
  const ih = H - M.top - M.bottom;

  const allVals = yCols.flatMap((c) => rows.map((r) => (typeof r[c] === 'number' ? (r[c] as number) : 0)));
  const maxV = Math.max(1e-9, ...allVals);
  const minV = Math.min(0, ...allVals);
  const range = maxV - minV || 1;
  const yPix = (v: number) => M.top + ih - ((v - minV) / range) * ih;
  const zeroY = yPix(0);

  const n = rows.length;
  const slot = iw / Math.max(1, n);
  const xPix = (i: number) => M.left + slot * i + slot / 2;

  const ticks = 4;
  const tickVals = Array.from({ length: ticks + 1 }, (_, i) => minV + (range * i) / ticks);

  const fmt = (v: number) =>
    Math.abs(v) >= 1000 ? Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(v) : String(Math.round(v * 100) / 100);

  const barGroupW = Math.min(slot * 0.7, 48);
  const barW = Math.max(2, barGroupW / Math.max(1, yCols.length) - 2);

  const hoverRow = hover ? rows[hover.row] : null;

  return (
    <div className="chart-view">
      <div className="chart-controls">
        <div className="segmented">
          <button className={kind === 'bar' ? 'active' : ''} onClick={() => setKind('bar')}>Bar</button>
          <button className={kind === 'line' ? 'active' : ''} onClick={() => setKind('line')}>Line</button>
        </div>
        <label>
          X
          <select value={xCol} onChange={(e) => setXCol(Number(e.target.value))}>
            <option value={-1}>(row number)</option>
            {result.columns.map((c, i) => (
              <option key={i} value={i}>{c}</option>
            ))}
          </select>
        </label>
        <div className="y-toggles">
          {numericCols.filter((i) => i !== xCol).map((i, k) => (
            <button
              key={i}
              className={`chip ${yCols.includes(i) ? 'active' : ''}`}
              style={yCols.includes(i) ? { borderColor: SERIES_COLORS[yCols.indexOf(i) % MAX_SERIES] } : undefined}
              onClick={() => toggleY(i)}
              title={k >= MAX_SERIES ? 'Up to 6 series' : undefined}
            >
              <span className="chip-dot" style={{ background: yCols.includes(i) ? SERIES_COLORS[yCols.indexOf(i) % MAX_SERIES] : '#475569' }} />
              {result.columns[i]}
            </button>
          ))}
        </div>
      </div>

      {yCols.length === 0 ? (
        <div className="results-empty">Pick at least one numeric series above.</div>
      ) : (
        <div className="chart-svg-wrap">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="chart-svg"
            onMouseLeave={() => setHover(null)}
            onMouseMove={(e) => {
              const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
              const px = ((e.clientX - rect.left) / rect.width) * W;
              const i = Math.max(0, Math.min(n - 1, Math.floor((px - M.left) / slot)));
              setHover({ row: i, x: e.clientX - rect.left, y: e.clientY - rect.top });
            }}
          >
            {tickVals.map((v, i) => (
              <g key={i}>
                <line x1={M.left} x2={W - M.right} y1={yPix(v)} y2={yPix(v)} stroke="#1e293b" strokeWidth="1" />
                <text x={M.left - 8} y={yPix(v) + 4} textAnchor="end" className="axis-text">{fmt(v)}</text>
              </g>
            ))}
            <line x1={M.left} x2={W - M.right} y1={zeroY} y2={zeroY} stroke="#334155" strokeWidth="1" />

            {kind === 'bar' &&
              rows.map((row, i) =>
                yCols.map((c, s) => {
                  const v = typeof row[c] === 'number' ? (row[c] as number) : 0;
                  const y0 = Math.min(zeroY, yPix(v));
                  const h = Math.abs(zeroY - yPix(v));
                  const x = xPix(i) - barGroupW / 2 + s * (barW + 2);
                  return (
                    <path
                      key={`${i}-${s}`}
                      d={roundedBar(x, y0, barW, Math.max(h, 1), v >= 0)}
                      fill={SERIES_COLORS[s]}
                      opacity={hover && hover.row !== i ? 0.45 : 1}
                    />
                  );
                }),
              )}

            {kind === 'line' &&
              yCols.map((c, s) => {
                const pts = rows.map((row, i) => {
                  const v = typeof row[c] === 'number' ? (row[c] as number) : 0;
                  return `${xPix(i)},${yPix(v)}`;
                });
                return (
                  <g key={s}>
                    <polyline points={pts.join(' ')} fill="none" stroke={SERIES_COLORS[s]} strokeWidth="2" strokeLinejoin="round" />
                    {hover && (
                      <circle
                        cx={xPix(hover.row)}
                        cy={yPix(typeof rows[hover.row][c] === 'number' ? (rows[hover.row][c] as number) : 0)}
                        r="4.5"
                        fill={SERIES_COLORS[s]}
                        stroke="#0f172a"
                        strokeWidth="2"
                      />
                    )}
                  </g>
                );
              })}

            {hover && kind === 'line' && (
              <line x1={xPix(hover.row)} x2={xPix(hover.row)} y1={M.top} y2={M.top + ih} stroke="#475569" strokeWidth="1" strokeDasharray="3 3" />
            )}

            {rows.map((row, i) => {
              const label = xCol >= 0 ? String(row[xCol] ?? '') : String(i + 1);
              const every = Math.ceil(n / 12);
              if (i % every !== 0) return null;
              return (
                <text key={i} x={xPix(i)} y={H - M.bottom + 18} textAnchor="middle" className="axis-text">
                  {label.length > 12 ? label.slice(0, 11) + '…' : label}
                </text>
              );
            })}
          </svg>

          {hoverRow && (
            <div
              className="chart-tooltip"
              style={{ left: Math.min(hover!.x + 12, 700), top: Math.max(hover!.y - 10, 0) }}
            >
              <div className="tooltip-title">{xCol >= 0 ? String(hoverRow[xCol] ?? '') : `row ${hover!.row + 1}`}</div>
              {yCols.map((c, s) => (
                <div key={c} className="tooltip-row">
                  <span className="chip-dot" style={{ background: SERIES_COLORS[s] }} />
                  <span>{result.columns[c]}</span>
                  <strong>{typeof hoverRow[c] === 'number' ? fmt(hoverRow[c] as number) : String(hoverRow[c] ?? 'NULL')}</strong>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {yCols.length >= 2 && (
        <div className="chart-legend">
          {yCols.map((c, s) => (
            <span key={c} className="legend-item">
              <span className="chip-dot" style={{ background: SERIES_COLORS[s] }} />
              {result.columns[c]}
            </span>
          ))}
        </div>
      )}
      {rows.length < result.rowCount && (
        <p className="chart-note">Showing the first {MAX_POINTS} of {result.rowCount.toLocaleString()} rows.</p>
      )}
    </div>
  );
}

function roundedBar(x: number, y: number, w: number, h: number, positive: boolean): string {
  const r = Math.min(4, w / 2, h);
  if (positive) {
    return `M${x},${y + h} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + w - r},${y} Q${x + w},${y} ${x + w},${y + r} L${x + w},${y + h} Z`;
  }
  return `M${x},${y} L${x},${y + h - r} Q${x},${y + h} ${x + r},${y + h} L${x + w - r},${y + h} Q${x + w},${y + h} ${x + w},${y + h - r} L${x + w},${y} Z`;
}
