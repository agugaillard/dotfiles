import { useState, type ReactNode } from 'react';
import { Icon } from '../icons';
import { highlightedCode } from './highlight';
import { useI18n } from './i18n';

function CodeBlock({
  code,
  language,
  isDiff,
}: {
  code: string;
  language: string;
  isDiff?: boolean;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const displayLang = (language.split(/\s+/)[0] || (isDiff ? 'diff' : 'code')).toLowerCase();

  if (isDiff) {
    const diffLines = code.split('\n');
    return (
      <div className="md-code-wrap">
        <div className="md-code-head">
          <span className="md-code-lang">diff</span>
          <button
            type="button"
            className={`md-code-copy${copied ? ' is-copied' : ''}`}
            onClick={() => void handleCopy()}
            title={copied ? t('Copied', 'Copiado') : t('Copy diff', 'Copiar diff')}
          >
            <Icon name={copied ? 'check' : 'copy'} width={11} height={11} />
            <span>{copied ? t('Copied', 'Copiado') : t('Copy', 'Copiar')}</span>
          </button>
        </div>
        <pre className="md-code-block md-diff-block">
          <code>
            {diffLines.map((diffLine, index) => {
              const kind =
                diffLine.startsWith('@@')
                  ? 'hunk'
                  : diffLine.startsWith('+') && !diffLine.startsWith('+++')
                    ? 'add'
                    : diffLine.startsWith('-') && !diffLine.startsWith('---')
                      ? 'del'
                      : 'context';
              return (
                <span key={index} className={`md-diff-line diff-${kind}`}>
                  {diffLine || ' '}
                </span>
              );
            })}
          </code>
        </pre>
      </div>
    );
  }

  const highlighted = highlightedCode(code, language);
  const languageClass = (language.split(/\s+/)[0] || 'text')
    .replace(/[^a-z0-9#+.-]/gi, '')
    .toLowerCase();

  return (
    <div className="md-code-wrap">
      <div className="md-code-head">
        <span className="md-code-lang">{displayLang}</span>
        <button
          type="button"
          className={`md-code-copy${copied ? ' is-copied' : ''}`}
          onClick={() => void handleCopy()}
          title={copied ? t('Copied', 'Copiado') : t('Copy code', 'Copiar código')}
        >
          <Icon name={copied ? 'check' : 'copy'} width={11} height={11} />
          <span>{copied ? t('Copied', 'Copiado') : t('Copy', 'Copiar')}</span>
        </button>
      </div>
      <pre className="md-code-block">
        {highlighted ? (
          <code
            className={`hljs language-${languageClass}`}
            dangerouslySetInnerHTML={{ __html: highlighted }}
          />
        ) : (
          <code>{code}</code>
        )}
      </pre>
    </div>
  );
}

function resolveMarkdownLink(rawHref: string): {
  href: string | null;
  external: boolean;
  isFile: boolean;
  title?: string;
} {
  const trimmed = rawHref.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return { href: trimmed, external: true, isFile: false };
  }
  if (/^(mailto:|vscode:\/\/)/i.test(trimmed)) {
    return { href: trimmed, external: false, isFile: /^vscode:\/\//i.test(trimmed) };
  }
  if (/^file:\/\//i.test(trimmed) || /^\/[^\s)]+/.test(trimmed)) {
    let rawPath = trimmed.replace(/^file:\/\//i, '');
    try {
      rawPath = decodeURIComponent(rawPath);
    } catch {
      // keep raw path if not valid URI encoding
    }
    let lineSuffix = '';
    const hashLine = /#L(\d+)(?:-L?\d+)?$/i.exec(rawPath);
    if (hashLine) {
      lineSuffix = `:${hashLine[1]}`;
      rawPath = rawPath.slice(0, hashLine.index);
    } else {
      const colonLine = /:(\d+(?::\d+)?)$/.exec(rawPath);
      if (colonLine) {
        lineSuffix = `:${colonLine[1]}`;
        rawPath = rawPath.slice(0, colonLine.index);
      }
    }
    const encodedPath = rawPath
      .split('/')
      .map((part) => encodeURIComponent(part))
      .join('/');
    const href = `vscode://file${rawPath.startsWith('/') ? '' : '/'}${encodedPath}${lineSuffix}`;
    const displayPath = trimmed.replace(/^file:\/\//i, '').replace(/^\/Users\/[^/]+/, '~');
    return { href, external: false, isFile: true, title: displayPath };
  }
  return { href: null, external: false, isFile: false, title: trimmed };
}

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern =
    /(`[^`]+`|\*\*.+?\*\*|(?<![\w])__.+?__(?![\w])|~~.+?~~|\*[^*\n]+\*|(?<![\w])_[^_\n]+_(?![\w])|\[[^\]]+\]\([^)\s]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('`')) {
      nodes.push(<code key={key++}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith('**') || token.startsWith('__')) {
      // Recurse so code spans with a pointer star (for example `*Token`) and
      // links work inside bold text.
      nodes.push(<strong key={key++}>{renderInline(token.slice(2, -2))}</strong>);
    } else if (token.startsWith('~~')) {
      nodes.push(<del key={key++}>{renderInline(token.slice(2, -2))}</del>);
    } else if (token.startsWith('*') || token.startsWith('_')) {
      nodes.push(<em key={key++}>{renderInline(token.slice(1, -1))}</em>);
    } else {
      const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token);
      if (link) {
        const label = renderInline(link[1]);
        const resolved = resolveMarkdownLink(link[2]);
        if (resolved.href) {
          nodes.push(
            <a
              key={key++}
              className={resolved.isFile ? 'inline-link md-file-link' : 'inline-link'}
              href={resolved.href}
              title={resolved.title}
              target={resolved.external ? '_blank' : undefined}
              rel={resolved.external ? 'noreferrer' : undefined}
            >
              {label}
            </a>,
          );
        } else {
          nodes.push(
            <span key={key++} className="md-link-label" title={resolved.title}>
              {label}
            </span>,
          );
        }
      } else {
        nodes.push(token);
      }
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

type ListMarker = {
  ordered: boolean;
  indent: number;
  content: string;
};

function parseListLine(line: string): ListMarker | null {
  const ul = /^([ \t]*)[-*+]\s+(.*)$/.exec(line);
  if (ul) {
    return {
      ordered: false,
      indent: ul[1].replace(/\t/g, '  ').length,
      content: ul[2],
    };
  }
  const ol = /^([ \t]*)\d+\.\s+(.*)$/.exec(line);
  if (ol) {
    return {
      ordered: true,
      indent: ol[1].replace(/\t/g, '  ').length,
      content: ol[2],
    };
  }
  return null;
}

function parseListBlock(
  lines: string[],
  startIndex: number,
  baseIndent: number,
  ordered: boolean,
  blockKey: string,
): { node: ReactNode; nextIndex: number } {
  const items: ReactNode[] = [];
  let i = startIndex;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (!line.trim()) {
      // Allow a single blank line only if the list continues at the same or deeper indent.
      const nextLine = lines[i + 1] ?? '';
      const nextMarker = parseListLine(nextLine);
      if (nextMarker && nextMarker.indent >= baseIndent) {
        i += 1;
        continue;
      }
      break;
    }

    const marker = parseListLine(line);
    if (!marker || marker.indent < baseIndent) break;
    if (marker.indent === baseIndent && marker.ordered !== ordered) break;

    if (marker.indent > baseIndent) {
      // Orphan indented list without a preceding item at baseIndent
      const nested = parseListBlock(
        lines,
        i,
        marker.indent,
        marker.ordered,
        `${blockKey}-sub-${items.length}`,
      );
      items.push(
        <li key={items.length} className="md-nested-only">
          {nested.node}
        </li>,
      );
      i = nested.nextIndex;
      continue;
    }

    const contentParts = [marker.content];
    const children: ReactNode[] = [];
    i += 1;

    while (i < lines.length) {
      const lookahead = lines[i] ?? '';
      if (!lookahead.trim()) {
        const afterBlank = lines[i + 1] ?? '';
        const afterMarker = parseListLine(afterBlank);
        if (afterMarker && afterMarker.indent > baseIndent) {
          i += 1;
          continue;
        }
        break;
      }
      const nextMarker = parseListLine(lookahead);
      if (nextMarker) {
        if (nextMarker.indent > baseIndent) {
          const nested = parseListBlock(
            lines,
            i,
            nextMarker.indent,
            nextMarker.ordered,
            `${blockKey}-${items.length}-${children.length}`,
          );
          children.push(nested.node);
          i = nested.nextIndex;
          continue;
        }
        break;
      }
      const leading = /^([ \t]+)/.exec(lookahead)?.[1].replace(/\t/g, '  ').length ?? 0;
      if (leading > baseIndent && !/^```/.test(lookahead.trim())) {
        contentParts.push(lookahead.trim());
        i += 1;
        continue;
      }
      break;
    }

    const rawText = contentParts.join(' ');
    const checkbox = !ordered ? /^\[( |x|X)\]\s+(.*)$/.exec(rawText) : null;
    if (checkbox) {
      const checked = checkbox[1].toLowerCase() === 'x';
      items.push(
        <li key={items.length} className="md-task-item">
          <input type="checkbox" checked={checked} readOnly />
          <div className="md-task-body">
            <span>{renderInline(checkbox[2])}</span>
            {children}
          </div>
        </li>,
      );
    } else {
      items.push(
        <li key={items.length}>
          {renderInline(rawText)}
          {children}
        </li>,
      );
    }
  }

  const node = ordered ? (
    <ol key={blockKey}>{items}</ol>
  ) : (
    <ul key={blockKey}>{items}</ul>
  );
  return { node, nextIndex: i };
}

export function MarkdownPreview({ content }: { content: string }) {
  const { t } = useI18n();

  if (!content.trim()) {
    return (
      <p className="connection-empty">
        {t('Nothing to preview yet.', 'Todavía no hay nada para previsualizar.')}
      </p>
    );
  }

  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';

    // Fenced code block
    if (/^```/.test(line.trim())) {
      const fence = /^```(.*)$/.exec(line.trim());
      const language = fence?.[1]?.trim() ?? '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```/.test((lines[i] ?? '').trim())) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      i += 1; // skip closing fence
      const code = codeLines.join('\n');
      blocks.push(
        <CodeBlock
          key={key++}
          code={code}
          language={language}
          isDiff={language.toLowerCase() === 'diff'}
        />,
      );
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      blocks.push(<hr key={key++} />);
      i += 1;
      continue;
    }

    // Heading
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const text = renderInline(heading[2]);
      const plainHeading = heading[2].trim().replace(/^`+|`+$/g, '');
      const isFilePath =
        level >= 3 &&
        /^[A-Za-z0-9_./-]+\.[A-Za-z0-9]+$/.test(plainHeading) &&
        (plainHeading.includes('/') ||
          /\.(go|ts|tsx|js|jsx|json|ya?ml|md|py|sql|sh|css|html|xml|java|kt|rb|rs|toml|ini)$/i.test(
            plainHeading,
          ));
      const className = isFilePath ? 'md-file-heading' : undefined;
      if (level === 1) blocks.push(<h1 key={key++}>{text}</h1>);
      else if (level === 2) blocks.push(<h2 key={key++}>{text}</h2>);
      else if (level === 3)
        blocks.push(
          <h3 key={key++} className={className}>
            {text}
          </h3>,
        );
      else
        blocks.push(
          <h4 key={key++} className={className}>
            {text}
          </h4>,
        );
      i += 1;
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i] ?? '')) {
        quoteLines.push((lines[i] ?? '').replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push(<blockquote key={key++}>{renderInline(quoteLines.join(' '))}</blockquote>);
      continue;
    }

    // Table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1] ?? '')
    ) {
      const parseRow = (row: string) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((cell) => cell.trim());
      const headers = parseRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && (lines[i] ?? '').includes('|') && (lines[i] ?? '').trim()) {
        rows.push(parseRow(lines[i] ?? ''));
        i += 1;
      }
      blocks.push(
        <div key={key++} className="table-wrap md-table-wrap">
          <table className="table">
            <thead>
              <tr>
                {headers.map((cell, idx) => (
                  <th key={idx}>{renderInline(cell)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_, cIdx) => (
                    <td key={cIdx}>{renderInline(row[cIdx] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Unordered or ordered list (with nesting support)
    const listMarker = parseListLine(line);
    if (listMarker) {
      const parsed = parseListBlock(
        lines,
        i,
        listMarker.indent,
        listMarker.ordered,
        `list-${key++}`,
      );
      blocks.push(parsed.node);
      i = parsed.nextIndex;
      continue;
    }

    // Paragraph
    const paragraphLines: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? '').trim() &&
      !/^(```|#{1,6}\s|>\s?|\s*[-*+]\s+|\s*\d+\.\s+|(-{3,}|\*{3,}|_{3,})$)/.test(lines[i] ?? '')
    ) {
      paragraphLines.push(lines[i] ?? '');
      i += 1;
    }
    blocks.push(<p key={key++}>{renderInline(paragraphLines.join(' '))}</p>);
  }

  return <div className="md-preview">{blocks}</div>;
}
