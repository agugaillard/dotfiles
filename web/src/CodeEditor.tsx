import { useEffect, useRef } from 'react';
import { basicSetup } from 'codemirror';
import {
  MySQL,
  PostgreSQL,
  SQLite,
  sql,
  type SQLConfig,
  type SQLNamespace,
} from '@codemirror/lang-sql';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { yaml } from '@codemirror/lang-yaml';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { Compartment, type Extension } from '@codemirror/state';
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { useI18n } from './lib/i18n';

const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '13px',
    color: 'var(--text)',
    backgroundColor: 'var(--bg-input)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-sm, 7px)',
    overflow: 'hidden',
    transition: 'border-color 140ms ease, box-shadow 140ms ease',
  },
  '&.cm-focused': {
    outline: 'none',
    borderColor: 'var(--accent-ink, var(--accent))',
    boxShadow: '0 0 0 3px var(--ring)',
  },
  '.cm-scroller': {
    fontFamily: 'var(--mono)',
    lineHeight: '1.65',
  },
  '.cm-content': {
    padding: '10px 0',
    caretColor: 'var(--accent-ink, var(--text))',
  },
  '.cm-line': {
    padding: '0 12px',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--bg-raised)',
    color: 'var(--text-dim)',
    borderRight: '1px solid var(--border-soft)',
    paddingLeft: '6px',
    paddingRight: '4px',
  },
  '.cm-activeLine': {
    backgroundColor: 'color-mix(in srgb, var(--bg-subtle) 65%, transparent)',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'var(--bg-subtle)',
    color: 'var(--text)',
  },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
    backgroundColor: 'var(--accent-soft) !important',
  },
  '.cm-cursor': {
    borderLeftColor: 'var(--accent-ink, var(--text))',
    borderLeftWidth: '1.5px',
  },
  '.cm-placeholder': {
    color: 'var(--text-dim)',
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--bg-panel)',
    border: '1px solid var(--border)',
    borderRadius: '8px',
    boxShadow: 'var(--shadow-elevated, 0 12px 32px rgba(0, 0, 0, 0.24))',
    color: 'var(--text)',
    overflow: 'hidden',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    fontFamily: 'var(--mono)',
    fontSize: '12.5px',
    maxHeight: '240px',
    padding: '4px',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    padding: '5px 10px',
    borderRadius: '5px',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--accent-soft)',
    color: 'var(--text)',
  },
  '.cm-completionLabel': {
    color: 'var(--text)',
  },
  '.cm-completionDetail': {
    marginLeft: 'auto',
    color: 'var(--text-dim)',
    fontStyle: 'normal',
    fontSize: '11.5px',
  },
  '.cm-completionMatchedText': {
    textDecoration: 'none',
    fontWeight: '600',
    color: 'var(--accent-ink, var(--accent-strong))',
  },
});

const highlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--syntax-keyword)', fontWeight: '600' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--syntax-string)' },
  { tag: tags.number, color: 'var(--syntax-number)' },
  { tag: [tags.lineComment, tags.blockComment], color: 'var(--syntax-comment)', fontStyle: 'italic' },
  { tag: tags.operator, color: 'var(--text-muted)' },
  { tag: [tags.variableName, tags.propertyName], color: 'var(--syntax-variable)' },
  { tag: [tags.function(tags.variableName), tags.definition(tags.variableName)], color: 'var(--syntax-title)' },
  { tag: [tags.typeName, tags.className], color: 'var(--syntax-type)' },
  { tag: tags.bool, color: 'var(--syntax-number)', fontWeight: '500' },
  { tag: tags.heading, color: 'var(--syntax-title)', fontWeight: '700' },
  { tag: [tags.emphasis, tags.strong], color: 'var(--text)' },
  { tag: tags.link, color: 'var(--accent-strong)', textDecoration: 'underline' },
  { tag: tags.url, color: 'var(--text-muted)' },
  { tag: tags.monospace, color: 'var(--ok-text)' },
  { tag: tags.quote, color: 'var(--text-dim)', fontStyle: 'italic' },
]);

export type CodeLanguage =
  | 'markdown'
  | 'text'
  | 'javascript'
  | 'typescript'
  | 'python'
  | 'sql'
  | 'json'
  | 'html'
  | 'css'
  | 'yaml'
  | 'bash';

export type SqlCompletionSchema = {
  dialect: 'sqlite' | 'postgres' | 'mysql';
  tables: { name: string; columns: { name: string; type: string }[] }[];
};

function buildSqlExtension(completionSchema?: SqlCompletionSchema | null): Extension {
  const dialect =
    completionSchema?.dialect === 'postgres'
      ? PostgreSQL
      : completionSchema?.dialect === 'mysql'
        ? MySQL
        : SQLite;

  if (!completionSchema || completionSchema.tables.length === 0) {
    return sql({ dialect, upperCaseKeywords: true });
  }

  const schemaObj: Record<string, SQLNamespace> = {};
  for (const table of completionSchema.tables) {
    const columnCompletions = table.columns.map((column) => ({
      label: column.name,
      type: 'property',
      detail: column.type || undefined,
    }));

    if (table.name.includes('.')) {
      const [schemaName, tableName] = table.name.split('.', 2);
      if (schemaName && tableName) {
        const existing = schemaObj[schemaName];
        const bucket =
          existing && !Array.isArray(existing) && !('children' in existing)
            ? (existing as Record<string, SQLNamespace>)
            : {};
        bucket[tableName] = columnCompletions;
        schemaObj[schemaName] = bucket;
      }
    } else {
      schemaObj[table.name] = columnCompletions;
    }
  }

  const config: SQLConfig = {
    dialect,
    schema: schemaObj,
    upperCaseKeywords: true,
  };

  // Also provide bare column completions (e.g. `SELECT col FROM tbl`) boosting columns
  // from tables referenced in the current query.
  const columnCompletionExt = dialect.language.data.of({
    autocomplete: (context: {
      matchBefore: (re: RegExp) => { from: number; to: number; text: string } | null;
      state: { doc: { toString: () => string; sliceString: (from: number, to: number) => string } };
      pos: number;
      explicit: boolean;
    }) => {
      const word = context.matchBefore(/[A-Za-z_][A-Za-z0-9_$]*/);
      if (!word && !context.explicit) return null;
      const from = word ? word.from : context.pos;
      // Skip right after a dot: @codemirror/lang-sql's schemaCompletionSource handles table.column.
      if (from > 0 && context.state.doc.sliceString(from - 1, from) === '.') {
        return null;
      }

      const docText = context.state.doc.toString().toLowerCase();
      const options: { label: string; type: string; detail?: string; boost?: number }[] = [];
      const seen = new Set<string>();

      for (const table of completionSchema.tables) {
        const bareTable = table.name.includes('.')
          ? table.name.split('.').pop() ?? table.name
          : table.name;
        const referenced =
          docText.includes(table.name.toLowerCase()) ||
          docText.includes(bareTable.toLowerCase());

        for (const column of table.columns) {
          const dedupeKey = `${column.name}:${bareTable}`;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          options.push({
            label: column.name,
            type: 'property',
            detail: column.type ? `${bareTable} · ${column.type}` : bareTable,
            boost: referenced ? 25 : -5,
          });
        }
      }

      if (options.length === 0) return null;
      return {
        from,
        options,
        validFor: /^[A-Za-z0-9_$]*$/,
      };
    },
  });

  return [sql(config), columnCompletionExt];
}

function languageExtension(
  language: CodeLanguage,
  sqlSchema?: SqlCompletionSchema | null,
): Extension {
  switch (language) {
    case 'javascript':
      return javascript();
    case 'typescript':
      return javascript({ typescript: true });
    case 'python':
      return python();
    case 'sql':
      return buildSqlExtension(sqlSchema);
    case 'json':
      return json();
    case 'html':
      return html();
    case 'css':
      return css();
    case 'yaml':
      return yaml();
    case 'bash':
      return StreamLanguage.define(shell);
    case 'markdown':
      return markdown();
    case 'text':
      return [];
  }
}

export default function CodeEditor({
  value,
  onChange,
  onRun,
  language,
  sqlSchema,
  height = '220px',
  placeholderText,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  onRun?: () => void;
  language: CodeLanguage;
  sqlSchema?: SqlCompletionSchema | null;
  height?: string;
  placeholderText?: string;
  className?: string;
}) {
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const languageCompartment = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const onRunRef = useRef(onRun);

  onChangeRef.current = onChange;
  onRunRef.current = onRun;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const view = new EditorView({
      doc: value,
      parent: host,
      extensions: [
        basicSetup,
        languageCompartment.current.of(languageExtension(language, sqlSchema)),
        editorTheme,
        syntaxHighlighting(highlightStyle),
        EditorView.lineWrapping,
        placeholder(
          placeholderText ??
            (language === 'json'
              ? '{ }'
              : language === 'sql'
                ? 'SELECT ...'
                : t('Type here…', 'Escribe aquí…')),
        ),
        keymap.of([
          {
            key: 'Mod-Enter',
            run: () => {
              onRunRef.current?.();
              return true;
            },
          },
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onChangeRef.current(update.state.doc.toString());
        }),
      ],
    });

    viewRef.current = view;

    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && onRunRef.current) {
        event.preventDefault();
        event.stopPropagation();
        onRunRef.current();
      }
    };
    host.addEventListener('keydown', onKeyDown, true);

    return () => {
      host.removeEventListener('keydown', onKeyDown, true);
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: languageCompartment.current.reconfigure(languageExtension(language, sqlSchema)),
    });
  }, [language, sqlSchema]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  return (
    <div
      className={className ? `code-editor ${className}` : 'code-editor'}
      ref={hostRef}
      style={{ height }}
    />
  );
}
