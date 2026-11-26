export type ParsedCurl = {
  method: string;
  url: string;
  headers: { key: string; value: string }[];
  body: string;
};

export class CurlParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CurlParseError';
  }
}

function tokenize(input: string): string[] {
  const normalized = input.replace(/\\\r?\n/g, ' ');
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escaped = false;

  for (const char of normalized) {
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }

    if (char === '\\' && quote !== "'") {
      escaped = true;
      continue;
    }

    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }

    if (/\s/.test(char)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
      continue;
    }

    current += char;
  }

  if (escaped) current += '\\';
  if (quote) throw new CurlParseError('The command has an unterminated quote.');
  if (current) tokens.push(current);
  return tokens;
}

function isCurlCommand(token: string): boolean {
  const name = token.split('/').pop()?.toLowerCase() ?? token.toLowerCase();
  return name === 'curl' || name === 'curl.exe';
}

function setHeader(
  headers: { key: string; value: string }[],
  key: string,
  value: string,
): void {
  if (!key.trim()) return;
  const existing = headers.find((header) => header.key.toLowerCase() === key.toLowerCase());
  if (existing) existing.value = value;
  else headers.push({ key, value });
}

function appendQuery(url: string, data: string): string {
  if (!data) return url;
  return `${url}${url.includes('?') ? '&' : '?'}${data}`;
}

export function parseCurlCommand(input: string): ParsedCurl {
  const command = input.trim().replace(/^\$\s+/, '');
  if (!command) throw new CurlParseError('Paste a cURL command first.');

  const tokens = tokenize(command);
  if (tokens.length === 0 || !isCurlCommand(tokens[0])) {
    throw new CurlParseError('The command must start with curl.');
  }

  let method = '';
  let url = '';
  let head = false;
  let get = false;
  let json = false;
  const headers: { key: string; value: string }[] = [];
  const data: string[] = [];

  const valueOptions = new Set([
    '-o',
    '--output',
    '--cookie-jar',
    '--cert',
    '--key',
    '--proxy',
    '-x',
    '--cacert',
    '--resolve',
    '--max-time',
    '-m',
    '--connect-timeout',
    '--retry',
    '--retry-delay',
    '--limit-rate',
    '--interface',
    '--dns-servers',
    '--unix-socket',
  ]);

  const noValueOptions = new Set([
    '-L',
    '--location',
    '-k',
    '--insecure',
    '-s',
    '--silent',
    '-S',
    '--show-error',
    '-v',
    '--verbose',
    '--compressed',
    '-f',
    '--fail',
    '--fail-with-body',
    '-i',
    '--include',
    '-N',
    '--no-buffer',
    '--http1.1',
    '--http2',
    '--globoff',
    '-g',
    '--path-as-is',
    '--raw',
    '--no-progress-meter',
    '--progress-bar',
    '--http2-prior-knowledge',
  ]);

  const longValues: Record<string, (value: string) => void> = {
    '--request': (value) => {
      method = value.toUpperCase();
    },
    '--url': (value) => {
      if (!url) url = value;
    },
    '--header': (value) => addHeader(value),
    '--data': (value) => addData(value),
    '--data-raw': (value) => addData(value),
    '--data-binary': (value) => addData(value),
    '--data-ascii': (value) => addData(value),
    '--data-urlencode': (value) => addData(value, true),
    '--json': (value) => {
      json = true;
      addData(value);
    },
    '--user': (value) => addBasicAuth(value),
    '--cookie': (value) => setHeader(headers, 'Cookie', value),
    '--user-agent': (value) => setHeader(headers, 'User-Agent', value),
    '--referer': (value) => setHeader(headers, 'Referer', value),
    '--oauth2-bearer': (value) => setHeader(headers, 'Authorization', `Bearer ${value}`),
    '--form': () => {
      throw new CurlParseError('Multipart forms (-F/--form) are not supported yet.');
    },
    '--next': () => {
      throw new CurlParseError('Commands with --next are not supported. Import one request at a time.');
    },
  };

  const addHeader = (value: string) => {
    const index = value.indexOf(':');
    if (index <= 0) return;
    setHeader(headers, value.slice(0, index).trim(), value.slice(index + 1).trim());
  };

  const addData = (value: string, encode = false) => {
    if (value.startsWith('@')) {
      throw new CurlParseError('Reading data from a file (-d @file) is not supported.');
    }
    if (encode) {
      const index = value.indexOf('=');
      data.push(
        index >= 0
          ? `${value.slice(0, index)}=${encodeURIComponent(value.slice(index + 1))}`
          : encodeURIComponent(value),
      );
      return;
    }
    data.push(value);
  };

  const addBasicAuth = (value: string) => {
    try {
      setHeader(headers, 'Authorization', `Basic ${btoa(value)}`);
    } catch {
      // Ignore non-Latin1 credentials; the user can add the header manually.
    }
  };

  for (let index = 1; index < tokens.length; index += 1) {
    let token = tokens[index];

    if (token === '--') {
      const next = tokens[index + 1];
      if (next && !url) url = next;
      break;
    }

    const equalsIndex = token.startsWith('--') ? token.indexOf('=') : -1;
    if (equalsIndex > 2) {
      const name = token.slice(0, equalsIndex);
      const value = token.slice(equalsIndex + 1);
      const handler = longValues[name];
      if (handler) {
        handler(value);
        continue;
      }
    }

    if (token === '-X' || token === '--request') {
      method = (tokens[++index] ?? '').toUpperCase();
      continue;
    }
    if (token.startsWith('-X') && token.length > 2) {
      method = token.slice(2).toUpperCase();
      continue;
    }
    if (token === '-H' || token === '--header') {
      addHeader(tokens[++index] ?? '');
      continue;
    }
    if (token.startsWith('-H') && token.length > 2) {
      addHeader(token.slice(2));
      continue;
    }
    if (
      token === '-d' ||
      token === '--data' ||
      token === '--data-raw' ||
      token === '--data-binary' ||
      token === '--data-ascii'
    ) {
      addData(tokens[++index] ?? '');
      continue;
    }
    if (token === '--data-urlencode') {
      addData(tokens[++index] ?? '', true);
      continue;
    }
    if (token.startsWith('-d') && token.length > 2) {
      addData(token.slice(2));
      continue;
    }
    if (token === '--json') {
      json = true;
      addData(tokens[++index] ?? '');
      continue;
    }
    if (token.startsWith('--json=')) {
      json = true;
      addData(token.slice(7));
      continue;
    }
    if (token === '-u' || token === '--user') {
      addBasicAuth(tokens[++index] ?? '');
      continue;
    }
    if (token === '-b' || token === '--cookie') {
      setHeader(headers, 'Cookie', tokens[++index] ?? '');
      continue;
    }
    if (token === '-A' || token === '--user-agent') {
      setHeader(headers, 'User-Agent', tokens[++index] ?? '');
      continue;
    }
    if (token === '-e' || token === '--referer') {
      setHeader(headers, 'Referer', tokens[++index] ?? '');
      continue;
    }
    if (token === '--oauth2-bearer') {
      setHeader(headers, 'Authorization', `Bearer ${tokens[++index] ?? ''}`);
      continue;
    }
    if (token === '--form' || token === '-F') {
      throw new CurlParseError('Multipart forms (-F/--form) are not supported yet.');
    }
    if (token === '--next') {
      throw new CurlParseError('Commands with --next are not supported. Import one request at a time.');
    }
    if (token === '-I' || token === '--head') {
      head = true;
      continue;
    }
    if (token === '-G' || token === '--get') {
      get = true;
      continue;
    }
    if (token === '--url') {
      if (!url) url = tokens[++index] ?? '';
      continue;
    }
    if (valueOptions.has(token)) {
      index += 1;
      continue;
    }
    if (noValueOptions.has(token)) {
      continue;
    }
    if (token.startsWith('-')) {
      continue;
    }
    if (!url) url = token;
  }

  if (!url) throw new CurlParseError('Could not find a URL in the cURL command.');

  const bodyText = data.join('&');
  const body = get ? '' : bodyText;
  if (get && bodyText) url = appendQuery(url, bodyText);

  if (json) setHeader(headers, 'Content-Type', 'application/json');

  const resolvedMethod = method || (head ? 'HEAD' : get ? 'GET' : bodyText ? 'POST' : 'GET');

  return {
    method: resolvedMethod,
    url,
    headers,
    body,
  };
}
