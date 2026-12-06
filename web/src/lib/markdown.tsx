import type { ReactNode } from 'react';
import { highlightedCode } from './highlight';
import { useI18n } from './i18n';

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern =
    /(`[^`]+`|\*\*.+?\*\*|(?<![\w])__.+?__(?![\w])|~~.+?~~|\*[^*\n]+\*|(?<![\w])_[^_\n]+_(?![\w])|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g;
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
      // Recurse so code spans with a pointer star (for example `*Token`) work
      // inside bold text.
      nodes.push(<strong key={key++}>{renderInline(token.slice(2, -2))}</strong>);
    } else if (token.startsWith('~~')) {
      nodes.push(<del key={key++}>{renderInline(token.slice(2, -2))}</del>);
    } else if (token.startsWith('*') || token.startsWith('_')) {
      nodes.push(<em key={key++}>{renderInline(token.slice(1, -1))}</em>);
    } else {
      const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(token);
      if (link) {
        nodes.push(
          <a
            key={key++}
            className="inline-link"
            href={link[2]}
            target="_blank"
            rel="noreferrer"
          >
            {link[1]}
          </a>,
        );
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
      if (language.toLowerCase() === 'diff') {
        const diffLines = code.split('\n');
        blocks.push(
          <pre key={key++} className="md-code-block md-diff-block">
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
                  <span
                    key={index}
                    className={`md-diff-line diff-${kind}`}
                  >
                    {diffLine || ' '}
                  </span>
                );
              })}
            </code>
          </pre>,
        );
        continue;
      }
      const highlighted = highlightedCode(code, language);
      const languageClass = (language.split(/\s+/)[0] || 'text')
        .replace(/[^a-z0-9#+.-]/gi, '')
        .toLowerCase();
      blocks.push(
        <pre key={key++} className="md-code-block">
          {highlighted ? (
            <code
              className={`hljs language-${languageClass}`}
              dangerouslySetInnerHTML={{ __html: highlighted }}
            />
          ) : (
            <code>{code}</code>
          )}
        </pre>,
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

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i] ?? '')) {
        const raw = (lines[i] ?? '').replace(/^\s*[-*+]\s+/, '');
        const checkbox = /^\[( |x|X)\]\s+(.*)$/.exec(raw);
        if (checkbox) {
          const checked = checkbox[1].toLowerCase() === 'x';
          items.push(
            <li key={items.length} className="md-task-item">
              <input type="checkbox" checked={checked} readOnly />
              <span>{renderInline(checkbox[2])}</span>
            </li>,
          );
        } else {
          items.push(<li key={items.length}>{renderInline(raw)}</li>);
        }
        i += 1;
      }
      blocks.push(<ul key={key++}>{items}</ul>);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i] ?? '')) {
        items.push(<li key={items.length}>{renderInline((lines[i] ?? '').replace(/^\s*\d+\.\s+/, ''))}</li>);
        i += 1;
      }
      blocks.push(<ol key={key++}>{items}</ol>);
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
