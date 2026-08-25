import { useEffect, useRef } from 'react';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from '@codemirror/view';
import { EditorState, Compartment } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { sql, PostgreSQL, MySQL } from '@codemirror/lang-sql';
import { autocompletion, closeBrackets } from '@codemirror/autocomplete';
import { bracketMatching, syntaxHighlighting, HighlightStyle } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import type { TableInfo } from '../lib/duckdb';

const editorTheme = EditorView.theme(
  {
    '&': { height: '100%', fontSize: '13.5px', backgroundColor: 'transparent' },
    '.cm-scroller': { fontFamily: "'JetBrains Mono', 'Fira Code', ui-monospace, monospace", overflow: 'auto' },
    '.cm-content': { caretColor: '#7dd3fc', padding: '10px 0' },
    '.cm-gutters': { backgroundColor: 'transparent', color: '#475569', border: 'none' },
    '.cm-activeLine': { backgroundColor: 'rgba(125, 211, 252, 0.05)' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#94a3b8' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'rgba(56, 130, 246, 0.25) !important' },
    '.cm-cursor': { borderLeftColor: '#7dd3fc' },
    '.cm-tooltip': { backgroundColor: '#1e293b', border: '1px solid #334155', color: '#e2e8f0' },
    '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: '#2563eb', color: '#fff' },
  },
  { dark: true },
);

const highlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#c084fc', fontWeight: '600' },
  { tag: tags.string, color: '#86efac' },
  { tag: tags.number, color: '#fbbf24' },
  { tag: tags.comment, color: '#64748b', fontStyle: 'italic' },
  { tag: tags.operator, color: '#7dd3fc' },
  { tag: tags.typeName, color: '#f472b6' },
  { tag: tags.propertyName, color: '#93c5fd' },
  { tag: tags.function(tags.variableName), color: '#93c5fd' },
]);

export type SQLDialectName = 'duckdb' | 'postgres' | 'mysql';

interface Props {
  value: string;
  schema: TableInfo[];
  dialect?: SQLDialectName;
  onChange(sql: string): void;
  onRun(selection?: string): void;
}

export default function SQLEditor({ value, schema, dialect = 'duckdb', onChange, onRun }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const sqlCompartment = useRef(new Compartment());
  const onRunRef = useRef(onRun);
  const onChangeRef = useRef(onChange);
  onRunRef.current = onRun;
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!containerRef.current) return;
    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        drawSelection(),
        history(),
        bracketMatching(),
        closeBrackets(),
        autocompletion(),
        keymap.of([
          {
            key: 'Mod-Enter',
            run: (view) => {
              const sel = view.state.sliceDoc(
                view.state.selection.main.from,
                view.state.selection.main.to,
              );
              onRunRef.current(sel.trim() ? sel : undefined);
              return true;
            },
          },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        sqlCompartment.current.of(makeSqlExt(schema, dialect)),
        syntaxHighlighting(highlight),
        editorTheme,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onChangeRef.current(update.state.doc.toString());
        }),
      ],
    });
    const view = new EditorView({ state, parent: containerRef.current });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // The editor is recreated per tab via the `key` prop in the parent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // External value changes (e.g. NL inserted SQL, loading a saved query)
  useEffect(() => {
    const view = viewRef.current;
    if (view && view.state.doc.toString() !== value) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
    }
  }, [value]);

  // Keep autocomplete schema and dialect fresh
  useEffect(() => {
    viewRef.current?.dispatch({
      effects: sqlCompartment.current.reconfigure(makeSqlExt(schema, dialect)),
    });
  }, [schema, dialect]);

  return <div className="sql-editor" ref={containerRef} />;
}

function makeSqlExt(schema: TableInfo[], dialect: SQLDialectName) {
  const schemaMap: Record<string, string[]> = {};
  for (const t of schema) {
    schemaMap[t.name] = t.columns.map((c) => c.name);
  }
  return sql({
    dialect: dialect === 'mysql' ? MySQL : PostgreSQL,
    schema: schemaMap,
    upperCaseKeywords: false,
  });
}
