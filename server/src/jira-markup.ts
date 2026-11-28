// Jira Server/DC stores rich text fields as wiki markup, while the dashboard
// renders and edits them as Markdown. These converters cover the constructs
// the app is likely to see; anything else passes through as plain text.

function inlineToMarkdown(text: string): string {
  let out = text;

  // [text|url] and [url]
  out = out.replace(/\[([^|\]]+)\|([^\]]+)\]/g, (_, label: string, url: string) =>
    `[${label.trim()}](${url.trim()})`,
  );
  out = out.replace(
    /\[([a-z][a-z0-9+.-]*:\/\/[^\]\s]+)\]/gi,
    (_, url: string) => `[${url}](${url})`,
  );

  // {{monospace}} and *bold* / _italic_ / -strike-
  out = out.replace(/\{\{([^}]+)\}\}/g, '`$1`');
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, '$1**$2**');
  out = out.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g, '$1*$2*');
  out = out.replace(/(^|[\s(])-([^\s-][^-\n]*)-(?=[\s).,;:!?]|$)/g, '$1~~$2~~');

  // Unknown macros: {color:red}text{color} keeps the text.
  out = out.replace(/\{[a-zA-Z]+(?::[^}]*)?\}/g, '');
  return out;
}

function inlineToWiki(text: string): string {
  let out = text;
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label: string, url: string) =>
    label.trim() === url.trim() ? `[${url}]` : `[${label.trim()}|${url}]`,
  );
  out = out.replace(/`([^`]+)`/g, '{{$1}}');
  // Italic before bold: otherwise the bold output (*x*) would be italicised.
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, '$1_$2_');
  out = out.replace(/\*\*([^*]+)\*\*/g, '*$1*');
  out = out.replace(/~~([^~]+)~~/g, '-$1-');
  return out;
}

function tableRow(line: string): string[] {
  if (line.startsWith('||')) {
    return line.replace(/^\|\|/, '').replace(/\|\|$/, '').split('||').map((cell) => cell.trim());
  }
  return line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}

export function wikiToMarkdown(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let fence: string | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (fence) {
      if (trimmed === `{${fence}}`) {
        out.push('```');
        fence = null;
      } else {
        out.push(line);
      }
      continue;
    }

    const open = /^\{(code|noformat)(?::([^}]*))?\}$/.exec(trimmed);
    if (open) {
      fence = open[1] ?? 'code';
      out.push(open[1] === 'code' && open[2] ? `\`\`\`${open[2]}` : '```');
      continue;
    }

    const heading = /^h([1-6])\.\s+(.*)$/.exec(trimmed);
    if (heading) {
      out.push(`${'#'.repeat(Number(heading[1]))} ${inlineToMarkdown(heading[2] ?? '')}`);
      continue;
    }

    const bullet = /^(\s*)(\*+)\s+(.*)$/.exec(line);
    if (bullet) {
      const depth = (bullet[2] ?? '*').length - 1;
      out.push(`${'  '.repeat(depth)}- ${inlineToMarkdown(bullet[3] ?? '')}`);
      continue;
    }

    const ordered = /^(\s*)(#+)\s+(.*)$/.exec(line);
    if (ordered) {
      const depth = (ordered[2] ?? '#').length - 1;
      out.push(`${'  '.repeat(depth)}1. ${inlineToMarkdown(ordered[3] ?? '')}`);
      continue;
    }

    if (/^-{4,}$/.test(trimmed)) {
      out.push('---');
      continue;
    }

    if (trimmed.startsWith('||') || (trimmed.startsWith('|') && trimmed.length > 1)) {
      const rows: string[] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('|')) {
        rows.push((lines[i] ?? '').trim());
        i += 1;
      }
      i -= 1;
      const cells = rows.map(tableRow);
      const header = cells[0] ?? [];
      out.push(`| ${header.join(' | ')} |`);
      out.push(`| ${header.map(() => '---').join(' | ')} |`);
      for (const row of cells.slice(1)) out.push(`| ${row.join(' | ')} |`);
      continue;
    }

    out.push(inlineToMarkdown(line));
  }

  return out.join('\n');
}

export function markdownToWiki(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let inCode = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (inCode) {
      if (/^```/.test(trimmed)) {
        out.push('{code}');
        inCode = false;
      } else {
        out.push(line);
      }
      continue;
    }

    const open = /^```([\w+-]*)$/.exec(trimmed);
    if (open) {
      const lang = (open[1] ?? '').trim();
      out.push(lang ? `{code:${lang}}` : '{code}');
      inCode = true;
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading) {
      out.push(`h${(heading[1] ?? '#').length}. ${inlineToWiki(heading[2] ?? '')}`);
      continue;
    }

    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    if (bullet) {
      const depth = Math.floor((bullet[1] ?? '').length / 2) + 1;
      out.push(`${'*'.repeat(depth)} ${inlineToWiki(bullet[2] ?? '')}`);
      continue;
    }

    const ordered = /^(\s*)\d+[.)]\s+(.*)$/.exec(line);
    if (ordered) {
      const depth = Math.floor((ordered[1] ?? '').length / 2) + 1;
      out.push(`${'#'.repeat(depth)} ${inlineToWiki(ordered[2] ?? '')}`);
      continue;
    }

    if (/^-{3,}$/.test(trimmed)) {
      out.push('----');
      continue;
    }

    if (/^\|.*\|$/.test(trimmed)) {
      const cells = tableRow(trimmed);
      if (cells.every((cell) => /^:?-{3,}:?$/.test(cell))) continue;
      const next = (lines[i + 1] ?? '').trim();
      const isHeader = /^\|.*\|$/.test(next) && tableRow(next).every((cell) => /^:?-{3,}:?$/.test(cell));
      out.push(isHeader ? `||${cells.join('||')}||` : `|${cells.join('|')}|`);
      continue;
    }

    out.push(inlineToWiki(line));
  }

  return out.join('\n');
}
