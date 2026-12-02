import hljs from 'highlight.js/lib/common';

const aliases: Record<string, string> = {
  golang: 'go',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  js: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  md: 'markdown',
  html: 'xml',
  txt: 'plaintext',
  text: 'plaintext',
};

/**
 * Returns highlighted, escaped HTML for a fenced code block, or null when the
 * language is missing or unknown.
 */
export function highlightedCode(code: string, language?: string): string | null {
  const raw = language?.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  const lang = aliases[raw] ?? raw;
  if (!lang || !hljs.getLanguage(lang)) return null;
  try {
    return hljs.highlight(code, { language: lang }).value;
  } catch {
    return null;
  }
}
