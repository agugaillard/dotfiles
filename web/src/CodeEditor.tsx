import { useEffect, useRef } from 'react';
import { basicSetup } from 'codemirror';
import { sql } from '@codemirror/lang-sql';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { tags } from '@lezer/highlight';

const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '13px',
    color: 'var(--text)',
    backgroundColor: 'var(--bg-raised)',
    border: '1px solid var(--border)',
    borderRadius: '4px',
    overflow: 'hidden',
  },
  '&.cm-focused': {
    outline: 'none',
    borderColor: 'var(--text-muted)',
    boxShadow: '0 0 0 2px var(--ring)',
  },
  '.cm-scroller': {
    fontFamily: 'var(--mono)',
    lineHeight: '1.65',
  },
  '.cm-content': {
    padding: '10px 0',
    caretColor: 'var(--text)',
  },
  '.cm-line': {
    padding: '0 12px',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--bg-raised)',
    color: 'var(--text-dim)',
    border: 'none',
    paddingLeft: '4px',
  },
  '.cm-activeLine': {
    backgroundColor: 'var(--bg-subtle)',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'var(--bg-subtle)',
    color: 'var(--text)',
  },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
    backgroundColor: 'var(--bg-subtle) !important',
  },
  '.cm-cursor': {
    borderLeftColor: 'var(--text)',
  },
  '.cm-placeholder': {
    color: 'var(--text-dim)',
  },
});

const highlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--text)', fontWeight: '600' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--ok-text)' },
  { tag: tags.number, color: 'var(--warn-text)' },
  { tag: [tags.lineComment, tags.blockComment], color: 'var(--text-dim)', fontStyle: 'italic' },
  { tag: tags.operator, color: 'var(--text-muted)' },
  { tag: [tags.variableName, tags.propertyName], color: 'var(--text)' },
  { tag: [tags.typeName, tags.className], color: 'var(--text-muted)' },
  { tag: tags.bool, color: 'var(--warn-text)' },
  { tag: tags.heading, color: 'var(--text)', fontWeight: '700' },
  { tag: [tags.emphasis, tags.strong], color: 'var(--text)' },
  { tag: tags.link, color: 'var(--accent-strong)', textDecoration: 'underline' },
  { tag: tags.url, color: 'var(--text-muted)' },
  { tag: tags.monospace, color: 'var(--ok-text)' },
  { tag: tags.quote, color: 'var(--text-dim)', fontStyle: 'italic' },
]);

export default function CodeEditor({
  value,
  onChange,
  onRun,
  language,
  height = '220px',
  placeholderText,
}: {
  value: string;
  onChange: (value: string) => void;
  onRun?: () => void;
  language: 'sql' | 'json' | 'markdown';
  height?: string;
  placeholderText?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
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
        language === 'json' ? json() : language === 'markdown' ? markdown() : sql(),
        editorTheme,
        syntaxHighlighting(highlightStyle),
        EditorView.lineWrapping,
        placeholder(
          placeholderText ??
            (language === 'json' ? '{ }' : language === 'markdown' ? 'Escribí acá…' : 'SELECT ...'),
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
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  return <div className="code-editor" ref={hostRef} style={{ height }} />;
}
