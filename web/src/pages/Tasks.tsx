import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { useIntegrationAccounts } from '../accounts';
import { EmptyState, Skeleton } from '../components';
import { Icon, type IconName } from '../icons';
import {
  api,
  formatAge,
  pullRequestLabel,
  type GithubPullRequest,
  type JiraIssue,
  type ServiceCatalogItem,
  type Task,
  type TaskBlock,
  type TaskBlockKind,
  type TaskDashboard,
  type TaskRunResult,
  type TaskTerminal,
} from '../lib/api';
import { highlightedCode } from '../lib/highlight';
import { useI18n, type I18nContextValue } from '../lib/i18n';
import { MarkdownPreview } from '../lib/markdown';
import { profileStorageKey } from '../lib/profile';
import { useSetViewContext } from '../lib/viewContext';
import { useTheme } from '../theme';
import { useUI } from '../ui';
import { storeReview } from './Github';
import { IssueDetailPanel } from './Jira';
import { TerminalSession } from './Terminal';

const BLOCK_META: Record<
  TaskBlockKind,
  { label: string; icon: IconName }
> = {
  sql: { label: 'SQL', icon: 'database' },
  aws: { label: 'AWS', icon: 'aws' },
  http: { label: 'HTTP', icon: 'http' },
  snippet: { label: 'Snippet', icon: 'code' },
  markdown: { label: 'Markdown', icon: 'note' },
};

function blockLabel(kind: TaskBlockKind, t: I18nContextValue['t']): string {
  if (kind === 'snippet') return t('Snippet', 'Fragmento');
  return BLOCK_META[kind].label;
}

const BLOCK_ORDER: TaskBlockKind[] = [
  'sql',
  'aws',
  'http',
  'snippet',
  'markdown',
];

function newBlockId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `block-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function nextDashboardName(
  dashboards: TaskDashboard[],
  t: I18nContextValue['t'],
): string {
  const base = t('Dashboard', 'Panel');
  const names = new Set(dashboards.map((dashboard) => dashboard.name));
  if (!names.has(base)) return base;
  let index = 2;
  while (
    names.has(t('Dashboard {index}', 'Panel {index}', { index }))
  ) {
    index += 1;
  }
  return t('Dashboard {index}', 'Panel {index}', { index });
}

function createBlock(
  kind: TaskBlockKind,
  t: I18nContextValue['t'],
): TaskBlock {
  const id = newBlockId();
  if (kind === 'sql') {
    return {
      id,
      kind,
      title: t('New SQL query', 'Nueva consulta SQL'),
      query: 'SELECT 1 AS ok;',
      columns: ['ok'],
      rows: [['1']],
    };
  }
  if (kind === 'aws') {
    return {
      id,
      kind,
      title: t('AWS resources', 'Recursos de AWS'),
      columns: [
        t('Resource', 'Recurso'),
        t('Type', 'Tipo'),
        t('State', 'Estado'),
      ],
      rows: [],
    };
  }
  if (kind === 'http') {
    return {
      id,
      kind,
      title: t('New HTTP request', 'Nueva petición HTTP'),
      method: 'GET',
      url: 'https://httpbin.org/get',
    };
  }
  if (kind === 'snippet') {
    return {
      id,
      kind,
      title: t('New snippet', 'Nuevo fragmento'),
      language: 'bash',
      content: 'echo "hello from xj-dashboard"',
    };
  }
  return {
    id,
    kind,
    title: t('New Markdown', 'Nuevo Markdown'),
    content: t(
      '## Title\n\nWrite the content here.',
      '## Título\n\nEscribe el contenido aquí.',
    ),
  };
}


function sortTasks(tasks: Task[]): Task[] {
  return [...tasks].sort(
    (a, b) =>
      b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id,
  );
}

const SELECTED_TASK_KEY = profileStorageKey('xj-tasks-selected');

function readSelectedTask(): number | null {
  try {
    const raw = sessionStorage.getItem(SELECTED_TASK_KEY);
    if (!raw) return null;
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

function storeSelectedTask(id: number): void {
  try {
    sessionStorage.setItem(SELECTED_TASK_KEY, String(id));
  } catch {
    // ignore storage failures
  }
}

function clearSelectedTask(): void {
  try {
    sessionStorage.removeItem(SELECTED_TASK_KEY);
  } catch {
    // ignore storage failures
  }
}

function normalizePrLink(value: string): string {
  const text = value.trim();
  if (!text) return '';
  const slug = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)$/.exec(text);
  if (slug) return `https://github.com/${slug[1]}/pull/${slug[2]}`;
  return text;
}

function prParts(value: string): { repo: string; number: number } | null {
  const match = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/i.exec(value);
  if (!match) return null;
  return { repo: `${match[1]}/${match[2]}`, number: Number(match[3]) };
}

function prLabel(value: string): string {
  const parts = prParts(value);
  return parts ? pullRequestLabel(parts.repo, parts.number) : value;
}

function jiraTone(issue: JiraIssue): string {
  if (issue.statusCategory === 'done') return 'ok';
  if (issue.statusCategory === 'indeterminate') return 'warn';
  return 'neutral';
}

function prTone(pr: GithubPullRequest): string {
  if (pr.state === 'MERGED') return 'ok';
  if (pr.state === 'CLOSED') return 'bad';
  if (pr.isDraft) return 'warn';
  if (pr.reviewDecision === 'APPROVED') return 'ok';
  if (pr.reviewDecision === 'CHANGES_REQUESTED' || pr.checks === 'FAILURE') {
    return 'bad';
  }
  if (pr.reviewDecision === 'REVIEW_REQUIRED' || pr.checks === 'PENDING') {
    return 'warn';
  }
  return 'neutral';
}

function prStatusLabel(
  pr: GithubPullRequest,
  t: I18nContextValue['t'],
): string {
  if (pr.state === 'MERGED') return t('Merged', 'Fusionado');
  if (pr.state === 'CLOSED') return t('Closed', 'Cerrado');
  if (pr.isDraft) return t('Draft', 'Borrador');
  if (pr.reviewDecision === 'APPROVED') return t('Approved', 'Aprobado');
  if (pr.reviewDecision === 'CHANGES_REQUESTED') {
    return t('Changes requested', 'Cambios solicitados');
  }
  if (pr.checks === 'FAILURE') {
    return t('Checks failed', 'Comprobaciones fallidas');
  }
  if (pr.checks === 'PENDING') {
    return t('Checks running', 'Comprobaciones en curso');
  }
  if (pr.reviewDecision === 'REVIEW_REQUIRED') {
    return t('Review required', 'Revisión requerida');
  }
  return t('Open', 'Abierto');
}

function storeReviewFromUrl(url: string): boolean {
  const parts = prParts(url);
  if (!parts) return false;
  storeReview({
    id: `${parts.repo}#${parts.number}`,
    number: parts.number,
    title: pullRequestLabel(parts.repo, parts.number),
    url,
    repo: parts.repo,
    author: '—',
    isDraft: false,
    reviewDecision: null,
    approvedBy: [],
    checks: null,
    state: 'OPEN',
    merged: false,
    updatedAt: new Date().toISOString(),
  });
  return true;
}

function usePrStatuses(prs: string[], accountId: number | null) {
  const { t } = useI18n();
  const [statuses, setStatuses] = useState<Record<string, GithubPullRequest>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const linkKey = prs.join('|');

  useEffect(() => {
    let alive = true;
    const entries = prs
      .map((url) => ({ url, parts: prParts(url) }))
      .filter(
        (
          entry,
        ): entry is { url: string; parts: { repo: string; number: number } } =>
          entry.parts !== null,
      );
    if (entries.length === 0) {
      setStatuses({});
      setErrors({});
      return;
    }
    void Promise.allSettled(
      entries.map((entry) =>
        api.github.pullStatus(
          entry.parts.repo,
          entry.parts.number,
          accountId ?? undefined,
        ),
      ),
    ).then((results) => {
      if (!alive) return;
      const nextStatuses: Record<string, GithubPullRequest> = {};
      const nextErrors: Record<string, string> = {};
      results.forEach((result, index) => {
        const url = entries[index].url;
        if (result.status === 'fulfilled') {
          nextStatuses[url] = result.value;
        } else {
          nextErrors[url] =
            result.reason instanceof Error
              ? result.reason.message
              : t('Could not load the PR', 'No se pudo cargar el PR');
        }
      });
      setStatuses(nextStatuses);
      setErrors(nextErrors);
    });
    return () => {
      alive = false;
    };
  }, [linkKey, accountId, t]);

  return { statuses, errors };
}

function TaskPullRequests({
  prs,
  accountId,
  onOpen,
}: {
  prs: string[];
  accountId: number | null;
  onOpen: (url: string) => void;
}) {
  const { statuses, errors } = usePrStatuses(prs, accountId);
  const { t } = useI18n();
  if (prs.length === 0) return null;
  return (
    <div className="task-row-prs">
      {prs.map((url) => {
        const status = statuses[url];
        const error = errors[url];
        return (
          <button
            key={url}
            className="task-assoc-chip task-row-pr"
            type="button"
            title={error ?? status?.title ?? url}
            onClick={(event) => {
              event.stopPropagation();
              onOpen(url);
            }}
          >
            <Icon name="git" width={12} height={12} />
            {prLabel(url)}
            {status ? (
              <span
                className={`badge badge-${prTone(status)} task-assoc-badge`}
              >
                {prStatusLabel(status, t)}
              </span>
            ) : error ? (
              <span className="task-assoc-badge task-assoc-badge-error">
                {t('no status', 'sin estado')}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function CodeBlock({
  code,
  language,
  className = '',
}: {
  code: string;
  language?: string;
  className?: string;
}) {
  const highlighted = language ? highlightedCode(code, language) : null;
  return (
    <pre className={`task-code ${className}`.trim()}>
      {highlighted ? (
        <code
          className={`hljs language-${language}`}
          dangerouslySetInnerHTML={{ __html: highlighted }}
        />
      ) : (
        <code>{code}</code>
      )}
    </pre>
  );
}

function DataTable({
  columns,
  rows,
}: {
  columns: string[];
  rows: string[][];
}) {
  return (
    <div className="table-wrap task-table">
      <table className="table">
        <thead>
          <tr>
            {columns.map((column, index) => (
              <th key={`${column}-${index}`}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {columns.map((column, cellIndex) => (
                <td
                  key={`${column}-${cellIndex}`}
                  className={cellIndex === 0 ? 'mono strong' : 'mono'}
                >
                  {row[cellIndex] ?? ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SnippetBlockBody({
  block,
  result,
  error,
}: {
  block: TaskBlock;
  result?: TaskRunResult;
  error?: string;
}) {
  const snippetResult = result?.kind === 'snippet' ? result : null;
  const { t } = useI18n();
  return (
    <div className="task-snippet">
      <CodeBlock code={block.content ?? ''} language={block.language || 'bash'} />
      {error && <div className="alert alert-tight mt">{error}</div>}
      {snippetResult && (
        <div
          className={`task-run-status mono ${
            snippetResult.ok ? 'is-ok' : 'is-error'
          }`}
        >
          {t('exit', 'salida')} {snippetResult.code ?? '—'}
          {snippetResult.timedOut
            ? t(' · timeout', ' · tiempo agotado')
            : ''}
        </div>
      )}
      {snippetResult && (snippetResult.stdout || snippetResult.stderr) && (
        <pre
          className={`task-snippet-output ${
            snippetResult.ok ? 'is-ok' : 'is-error'
          }`}
        >
          {snippetResult.stdout}
          {snippetResult.stderr
            ? `${snippetResult.stdout ? '\n' : ''}${snippetResult.stderr}`
            : ''}
        </pre>
      )}
    </div>
  );
}

function SqlBlockBody({
  block,
  result,
  error,
}: {
  block: TaskBlock;
  result?: TaskRunResult;
  error?: string;
}) {
  const sqlResult = result?.kind === 'sql' ? result : null;
  const { t } = useI18n();
  const columns = sqlResult?.columns ?? block.columns ?? [];
  const rows = sqlResult
    ? sqlResult.rows.map((row) =>
        sqlResult.columns.map((column) => {
          const value = row[column];
          return value === null || value === undefined ? '' : String(value);
        }),
      )
    : block.rows ?? [];

  return (
    <div className="task-sql">
      {block.query ? <CodeBlock code={block.query} language="sql" /> : null}
      {error && <div className="alert alert-tight mt">{error}</div>}
      {sqlResult && (
        <div className="task-run-status mono is-ok">
          {t('{count} rows', '{count} filas', { count: rows.length })} ·{' '}
          {sqlResult.elapsedMs} ms
          {sqlResult.truncated ? t(' · truncated', ' · truncado') : ''}
        </div>
      )}
      {columns.length > 0 && <DataTable columns={columns} rows={rows} />}
    </div>
  );
}

function HttpBlockBody({
  block,
  result,
  error,
}: {
  block: TaskBlock;
  result?: TaskRunResult;
  error?: string;
}) {
  const httpResult = result?.kind === 'http' ? result : null;
  const { t } = useI18n();
  const status = httpResult
    ? `${httpResult.status} ${httpResult.statusText} · ${httpResult.durationMs} ms`
    : block.status;
  const body = httpResult?.body ?? block.content ?? '';
  const url = httpResult?.finalUrl ?? block.url ?? '';
  const language =
    httpResult?.contentType.includes('json') ||
    body.trimStart().startsWith('{')
      ? 'json'
      : 'text';

  return (
    <div className="task-http">
      <div className="task-http-meta">
        {status ? (
          <span
            className={`badge ${
              httpResult && httpResult.status >= 400 ? 'badge-bad' : 'badge-ok'
            }`}
          >
            {status}
          </span>
        ) : null}
        {block.method || url ? (
          <span className="mono dim">
            {block.method ?? 'GET'} {url}
          </span>
        ) : null}
        {httpResult ? (
          <span className="muted mono">
            {httpResult.size} B
            {httpResult.truncated ? t(' · truncated', ' · truncado') : ''}
          </span>
        ) : null}
      </div>
      {error && <div className="alert alert-tight mt">{error}</div>}
      {body ? <CodeBlock code={body} language={language} /> : null}
    </div>
  );
}

function TaskBlockBody({
  block,
  result,
  error,
}: {
  block: TaskBlock;
  result?: TaskRunResult;
  error?: string;
}) {
  if (block.kind === 'sql') {
    return <SqlBlockBody block={block} result={result} error={error} />;
  }
  if (block.kind === 'aws') {
    return block.columns && block.rows ? (
      <DataTable columns={block.columns} rows={block.rows} />
    ) : null;
  }
  if (block.kind === 'http') {
    return <HttpBlockBody block={block} result={result} error={error} />;
  }
  if (block.kind === 'snippet') {
    return <SnippetBlockBody block={block} result={result} error={error} />;
  }
  return <MarkdownPreview content={block.content ?? ''} />;
}

const CELL_COLS = 12;
const DEFAULT_WIDTH = 4;

type Cell = { col: number; row: number };
type LayoutBlock = TaskBlock & {
  col: number;
  row: number;
  width: number;
  rowsSpan: number;
};

type TaskEditForm = {
  blockId: string;
  kind: TaskBlockKind;
  title: string;
  query: string;
  connectionId: string;
  method: string;
  url: string;
  requestBody: string;
  language: string;
  content: string;
  columnsText: string;
  rowsText: string;
};

function editFormFor(block: TaskBlock): TaskEditForm {
  return {
    blockId: block.id,
    kind: block.kind,
    title: block.title,
    query: block.query ?? '',
    connectionId: block.connectionId ? String(block.connectionId) : '',
    method: block.method ?? 'GET',
    url: block.url ?? '',
    requestBody: block.requestBody ?? '',
    language: block.language ?? 'bash',
    content: block.content ?? '',
    columnsText: (block.columns ?? []).join(', '),
    rowsText: (block.rows ?? []).map((row) => row.join(' | ')).join('\n'),
  };
}

function applyEditForm(block: TaskBlock, form: TaskEditForm): TaskBlock {
  const next: TaskBlock = {
    ...block,
    title: form.title.trim() || block.title,
  };
  if (block.kind === 'sql') {
    next.query = form.query;
    const connectionId = Number(form.connectionId);
    if (Number.isInteger(connectionId) && connectionId > 0) {
      next.connectionId = connectionId;
    } else {
      delete next.connectionId;
    }
  } else if (block.kind === 'http') {
    next.method = form.method.trim().toUpperCase() || 'GET';
    next.url = form.url.trim();
    next.requestBody = form.requestBody.trim() || undefined;
  } else if (block.kind === 'snippet') {
    next.language = form.language.trim() || 'bash';
    next.content = form.content;
  } else if (block.kind === 'markdown') {
    next.content = form.content;
  } else if (block.kind === 'aws') {
    next.columns = form.columnsText
      .split(',')
      .map((column) => column.trim())
      .filter(Boolean);
    next.rows = form.rowsText
      .split('\n')
      .map((line) => line.split('|').map((cell) => cell.trim()))
      .filter((row) => row.some(Boolean));
  }
  return next;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function blockWidth(block: TaskBlock): number {
  return clamp(Math.round(block.width ?? DEFAULT_WIDTH), 1, CELL_COLS);
}

function defaultRows(kind: TaskBlockKind): number {
  if (kind === 'sql' || kind === 'http') return 8;
  if (kind === 'aws' || kind === 'snippet' || kind === 'markdown') return 6;
  return 4;
}

function blockRows(block: TaskBlock): number {
  if (block.rowsSpan) return clamp(Math.round(block.rowsSpan), 1, 40);
  if (block.height) return clamp(Math.ceil(block.height / 60), 1, 40);
  return defaultRows(block.kind);
}

function overlaps(
  a: { col: number; row: number; width: number; rowsSpan: number },
  b: { col: number; row: number; width: number; rowsSpan: number },
): boolean {
  return (
    a.col < b.col + b.width &&
    a.col + a.width > b.col &&
    a.row < b.row + b.rowsSpan &&
    a.row + a.rowsSpan > b.row
  );
}

function findFreeCell(
  placed: LayoutBlock[],
  blockId: string,
  width: number,
  rowsSpan: number,
  startCol: number,
  startRow: number,
): Cell {
  const firstCol = clamp(startCol, 1, CELL_COLS - width + 1);
  const firstRow = Math.max(1, startRow);
  for (let row = firstRow; row < firstRow + 400; row += 1) {
    const from = row === firstRow ? firstCol : 1;
    for (let col = from; col <= CELL_COLS - width + 1; col += 1) {
      const candidate = { col, row, width, rowsSpan };
      if (
        !placed.some(
          (block) => block.id !== blockId && overlaps(candidate, block),
        )
      ) {
        return { col, row };
      }
    }
  }
  const bottom = placed.reduce(
    (max, block) => Math.max(max, block.row + block.rowsSpan),
    1,
  );
  return { col: 1, row: bottom };
}

function layoutBlocks(blocks: TaskBlock[]): LayoutBlock[] {
  const placed: LayoutBlock[] = [];
  for (const block of blocks) {
    const width = blockWidth(block);
    const rowsSpan = blockRows(block);
    const hasPosition =
      typeof block.col === 'number' && typeof block.row === 'number';
    const startCol = hasPosition ? clamp(block.col ?? 1, 1, CELL_COLS) : 1;
    const startRow = hasPosition ? Math.max(1, block.row ?? 1) : 1;
    const cell = findFreeCell(
      placed,
      block.id,
      width,
      rowsSpan,
      startCol,
      startRow,
    );
    placed.push({ ...block, col: cell.col, row: cell.row, width, rowsSpan });
  }
  return placed;
}

function DropPreview({
  col,
  row,
  width,
  rowsSpan,
}: {
  col: number;
  row: number;
  width: number;
  rowsSpan: number;
}) {
  const { t } = useI18n();
  return (
    <div
      className="task-drop-preview"
      style={{
        gridColumn: `${col} / span ${width}`,
        gridRow: `${row} / span ${rowsSpan}`,
      }}
    >
      {t('Drop here', 'Suelta aquí')}
    </div>
  );
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function CodeEditor({
  value,
  language,
  onChange,
  rows = 8,
  placeholder,
}: {
  value: string;
  language: string;
  onChange: (value: string) => void;
  rows?: number;
  placeholder?: string;
}) {
  const preRef = useRef<HTMLPreElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const html = highlightedCode(value, language) ?? escapeHtml(value);

  const syncScroll = () => {
    if (!preRef.current || !textareaRef.current) return;
    preRef.current.scrollTop = textareaRef.current.scrollTop;
    preRef.current.scrollLeft = textareaRef.current.scrollLeft;
  };

  return (
    <div className="task-code-editor">
      <pre ref={preRef} aria-hidden="true">
        <code
          className={`hljs language-${language}`}
          dangerouslySetInnerHTML={{ __html: html || ' ' }}
        />
      </pre>
      <textarea
        ref={textareaRef}
        rows={rows}
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        wrap="off"
        onChange={(event) => onChange(event.target.value)}
        onScroll={syncScroll}
      />
    </div>
  );
}

export function TaskDashboard({
  task,
  onBack,
  onDelete,
  onChange,
  onPersistDashboards,
  onRunBlock,
  backLabel,
  showTaskActions = true,
}: {
  task: Task;
  onBack: () => void;
  onDelete?: () => void;
  onChange?: (task: Task) => void;
  onPersistDashboards?: (dashboards: TaskDashboard[]) => Promise<void>;
  onRunBlock?: (blockId: string) => Promise<TaskRunResult>;
  backLabel?: string;
  showTaskActions?: boolean;
}) {
  const ui = useUI();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [dashboards, setDashboards] = useState<TaskDashboard[]>(() =>
    task.dashboards.map((dashboard) => ({
      ...dashboard,
      blocks: layoutBlocks(dashboard.blocks),
    })),
  );
  const [activeDashboardId, setActiveDashboardId] = useState<string>(
    () => task.dashboards[0]?.id ?? 'dashboard-1',
  );
  const [blocks, setBlocks] = useState<LayoutBlock[]>(() =>
    layoutBlocks(task.dashboards[0]?.blocks ?? []),
  );
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [dragPreview, setDragPreview] = useState<{
    col: number;
    row: number;
    width: number;
    rowsSpan: number;
  } | null>(null);
  const [resize, setResize] = useState<{
    id: string;
    startX: number;
    startY: number;
    startWidth: number;
    startRows: number;
    colStep: number;
    rowStep: number;
    maxWidth: number;
    maxRows: number;
    width: number;
    rowsSpan: number;
  } | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<TaskEditForm | null>(null);
  const [editingTask, setEditingTask] = useState<{
    title: string;
    serviceId: string;
    jiraTickets: string;
    prs: string;
  } | null>(null);
  const [services, setServices] = useState<ServiceCatalogItem[]>([]);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalInfo, setTerminalInfo] = useState<TaskTerminal | null>(null);
  const [terminalError, setTerminalError] = useState<string | null>(null);
  const [terminalLoading, setTerminalLoading] = useState(false);
  const { resolved } = useTheme();
  const [runningBlockId, setRunningBlockId] = useState<string | null>(null);
  const [runResults, setRunResults] = useState<
    Record<string, TaskRunResult>
  >({});
  const [runErrors, setRunErrors] = useState<Record<string, string>>({});
  const [jiraIssueKey, setJiraIssueKey] = useState<string | null>(null);
  const jiraAccount = useIntegrationAccounts('jira', 'xj-jira-account');
  const githubAccount = useIntegrationAccounts('github', 'xj-github-account');
  const [jiraIssues, setJiraIssues] = useState<Record<string, JiraIssue>>({});
  const [jiraStatusErrors, setJiraStatusErrors] = useState<Record<string, string>>(
    {},
  );
  const { statuses: prStatuses, errors: prStatusErrors } = usePrStatuses(
    task.prs,
    githubAccount.accountId,
  );
  const gridRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDashboards(
      task.dashboards.map((dashboard) => ({
        ...dashboard,
        blocks: layoutBlocks(dashboard.blocks),
      })),
    );
    setActiveDashboardId(task.dashboards[0]?.id ?? 'dashboard-1');
    setBlocks(layoutBlocks(task.dashboards[0]?.blocks ?? []));
    setDragId(null);
    setDragPreview(null);
    setResize(null);
    setAddOpen(false);
    setEditing(null);
    setEditingTask(null);
    setJiraIssueKey(null);
    setRunningBlockId(null);
    setRunResults({});
    setRunErrors({});
    setJiraIssues({});
    setJiraStatusErrors({});
    setTerminalOpen(false);
    setTerminalInfo(null);
    setTerminalError(null);
    setTerminalLoading(false);
  }, [task.id]);

  useEffect(() => {
    let alive = true;
    api.services
      .list()
      .then((list) => {
        if (alive) setServices(list);
      })
      .catch(() => {
        // the service catalog is optional for showing the dashboard
      });
    return () => {
      alive = false;
    };
  }, []);

  const jiraTicketList = task.jiraTickets.join('|');
  useEffect(() => {
    let alive = true;
    const keys = jiraTicketList ? jiraTicketList.split('|') : [];
    if (keys.length === 0) {
      setJiraIssues({});
      setJiraStatusErrors({});
      return;
    }
    void Promise.allSettled(
      keys.map((key) =>
        api.jira.detail(key, jiraAccount.accountId ?? undefined),
      ),
    ).then((results) => {
      if (!alive) return;
      const issues: Record<string, JiraIssue> = {};
      const errors: Record<string, string> = {};
      results.forEach((result, index) => {
        const key = keys[index];
        if (result.status === 'fulfilled') {
          issues[key] = result.value;
        } else {
          errors[key] =
            result.reason instanceof Error
              ? result.reason.message
              : t('Could not load the ticket', 'No se pudo cargar el ticket');
        }
      });
      setJiraIssues(issues);
      setJiraStatusErrors(errors);
    });
    return () => {
      alive = false;
    };
  }, [jiraTicketList, jiraAccount.accountId, t]);

  const taskService =
    services.find((service) => service.id === task.serviceId) ?? null;

  const loadTerminal = useCallback(async () => {
    if (!showTaskActions) return;
    setTerminalLoading(true);
    setTerminalError(null);
    try {
      const info = await api.tasks.terminal(
        task.id,
        githubAccount.accountId ?? undefined,
      );
      if (!info.cwd) {
        setTerminalInfo(null);
        setTerminalError(
          info.note ??
            t(
              'The service has no local directory configured.',
              'El service no tiene un directorio local configurado.',
            ),
        );
        return;
      }
      setTerminalInfo(info);
    } catch (err) {
      setTerminalInfo(null);
      setTerminalError(
        err instanceof Error
          ? err.message
          : t('Could not open the terminal', 'No se pudo abrir la terminal'),
      );
    } finally {
      setTerminalLoading(false);
    }
  }, [showTaskActions, task.id, githubAccount.accountId, t]);

  const openTerminal = useCallback(() => {
    setTerminalOpen(true);
    void loadTerminal();
  }, [loadTerminal]);

  useEffect(() => {
    if (!showTaskActions) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.code === 'Backquote'
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (terminalOpen) {
          setTerminalOpen(false);
        } else {
          openTerminal();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [showTaskActions, terminalOpen, openTerminal]);

  const saveDashboards = useCallback(
    async (nextDashboards: TaskDashboard[]) => {
      setDashboards(nextDashboards);
      try {
        if (onPersistDashboards) {
          await onPersistDashboards(nextDashboards);
        } else {
          const updated = await api.tasks.update(task.id, {
            dashboards: nextDashboards,
          });
          onChange?.(updated);
        }
      } catch (err) {
        ui.toast(
          err instanceof Error
            ? err.message
            : t('Could not save the dashboard', 'No se pudo guardar el panel'),
          'danger',
        );
        throw err;
      }
    },
    [onPersistDashboards, task.id, onChange, ui, t],
  );

  const persist = useCallback(
    async (next: TaskBlock[]) => {
      const laidOut = layoutBlocks(next);
      const nextDashboards = dashboards.map((dashboard) =>
        dashboard.id === activeDashboardId
          ? { ...dashboard, blocks: laidOut }
          : dashboard,
      );
      setBlocks(laidOut);
      await saveDashboards(nextDashboards);
    },
    [dashboards, activeDashboardId, saveDashboards],
  );

  const switchDashboard = (id: string) => {
    if (id === activeDashboardId) return;
    const currentBlocks = layoutBlocks(blocks);
    const nextDashboards = dashboards.map((dashboard) =>
      dashboard.id === activeDashboardId
        ? { ...dashboard, blocks: currentBlocks }
        : dashboard,
    );
    setDashboards(nextDashboards);
    setActiveDashboardId(id);
    const target = nextDashboards.find((dashboard) => dashboard.id === id);
    setBlocks(layoutBlocks(target?.blocks ?? []));
  };

  const createDashboard = async () => {
    const currentBlocks = layoutBlocks(blocks);
    const dashboard: TaskDashboard = {
      id: newBlockId(),
      name: nextDashboardName(dashboards, t),
      blocks: [],
    };
    const nextDashboards = [
      ...dashboards.map((item) =>
        item.id === activeDashboardId
          ? { ...item, blocks: currentBlocks }
          : item,
      ),
      dashboard,
    ];
    setDashboards(nextDashboards);
    setActiveDashboardId(dashboard.id);
    setBlocks([]);
    await saveDashboards(nextDashboards);
  };

  const duplicateDashboard = async () => {
    const current = dashboards.find(
      (dashboard) => dashboard.id === activeDashboardId,
    );
    if (!current) return;
    const currentBlocks = layoutBlocks(blocks);
    const copyBlocks = layoutBlocks(
      currentBlocks.map((block) => ({
        ...block,
        id: newBlockId(),
        col: undefined,
        row: undefined,
      })),
    );
    const copy: TaskDashboard = {
      id: newBlockId(),
      name: t('{name} (copy)', '{name} (copia)', { name: current.name }),
      blocks: copyBlocks,
    };
    const nextDashboards = [
      ...dashboards.map((dashboard) =>
        dashboard.id === current.id
          ? { ...dashboard, blocks: currentBlocks }
          : dashboard,
      ),
      copy,
    ];
    setDashboards(nextDashboards);
    setActiveDashboardId(copy.id);
    setBlocks(copyBlocks);
    await saveDashboards(nextDashboards);
  };

  const deleteDashboard = async () => {
    if (dashboards.length <= 1) {
      ui.toast(
        t(
          'A task needs at least one dashboard',
          'Una tarea necesita al menos un panel',
        ),
        'danger',
      );
      return;
    }
    const current = dashboards.find(
      (dashboard) => dashboard.id === activeDashboardId,
    );
    if (!current) return;
    const ok = await ui.confirm({
      title: t('Delete dashboard', 'Eliminar panel'),
      message: t(
        'Delete "{name}" and all its cards?',
        '¿Eliminar "{name}" y todas sus tarjetas?',
        { name: current.name },
      ),
      confirmLabel: t('Delete', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;
    const remaining = dashboards.filter(
      (dashboard) => dashboard.id !== current.id,
    );
    const target = remaining[0];
    if (!target) return;
    setActiveDashboardId(target.id);
    setBlocks(layoutBlocks(target.blocks));
    await saveDashboards(remaining);
  };

  const gridMetrics = () => {
    const grid = gridRef.current;
    if (!grid) return null;
    const style = getComputedStyle(grid);
    const gap = Number.parseFloat(style.columnGap) || 0;
    const rowGap = Number.parseFloat(style.rowGap) || 0;
    const widths = style.gridTemplateColumns
      .split(/\s+/)
      .map((value) => Number.parseFloat(value))
      .filter((value) => Number.isFinite(value));
    const rowHeight = Number.parseFloat(style.gridAutoRows) || 44;
    if (widths.length === 0) return null;
    const starts: number[] = [];
    let x = 0;
    for (const width of widths) {
      starts.push(x);
      x += width + gap;
    }
    return {
      grid,
      widths,
      starts,
      gap,
      rowGap,
      rowHeight,
      rect: grid.getBoundingClientRect(),
    };
  };

  const columnAt = (clientX: number): number => {
    const metrics = gridMetrics();
    if (!metrics) return 1;
    const relative = clientX - metrics.rect.left;
    let column = 1;
    for (let i = 0; i < metrics.starts.length; i += 1) {
      if (relative >= metrics.starts[i] - 2) column = i + 1;
    }
    return clamp(column, 1, CELL_COLS);
  };

  const rowAt = (clientY: number): number => {
    const metrics = gridMetrics();
    if (!metrics) return 1;
    const step = metrics.rowHeight + metrics.rowGap;
    return Math.max(
      1,
      Math.floor((clientY - metrics.rect.top) / step) + 1,
    );
  };

  const beginDrag = (event: DragEvent<HTMLElement>, block: LayoutBlock) => {
    const card = event.currentTarget.closest('.task-block') as HTMLElement | null;
    if (card) {
      const rect = card.getBoundingClientRect();
      setDragOffset({
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    }
    event.dataTransfer.setData('text/plain', block.id);
    event.dataTransfer.effectAllowed = 'move';
    setDragId(block.id);
    setDragPreview(null);
  };

  const dragOver = (event: DragEvent<HTMLDivElement>) => {
    const sourceId = dragId ?? event.dataTransfer.getData('text/plain');
    if (!sourceId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const source = blocks.find((block) => block.id === sourceId);
    if (!source) return;
    const col = columnAt(event.clientX - dragOffset.x);
    const row = rowAt(event.clientY - dragOffset.y);
    const cell = findFreeCell(
      blocks.filter((block) => block.id !== sourceId),
      sourceId,
      source.width,
      source.rowsSpan,
      col,
      row,
    );
    setDragPreview({
      ...cell,
      width: source.width,
      rowsSpan: source.rowsSpan,
    });
  };

  const dropCard = (event: DragEvent<HTMLDivElement>) => {
    const sourceId = dragId ?? event.dataTransfer.getData('text/plain');
    if (!sourceId) return;
    const source = blocks.find((block) => block.id === sourceId);
    if (!source) return;
    event.preventDefault();
    const target =
      dragPreview ??
      (() => {
        const col = columnAt(event.clientX - dragOffset.x);
        const row = rowAt(event.clientY - dragOffset.y);
        const cell = findFreeCell(
          blocks.filter((block) => block.id !== sourceId),
          sourceId,
          source.width,
          source.rowsSpan,
          col,
          row,
        );
        return {
          ...cell,
          width: source.width,
          rowsSpan: source.rowsSpan,
        };
      })();
    const next = blocks.map((block) =>
      block.id === sourceId
        ? {
            ...block,
            col: target.col,
            row: target.row,
          }
        : block,
    );
    setDragId(null);
    setDragPreview(null);
    void persist(next);
  };

  const addBlock = (kind: TaskBlockKind) => {
    setAddOpen(false);
    void persist(layoutBlocks([...blocks, createBlock(kind, t)]));
  };

  const changeBlock = (next: TaskBlock) => {
    void persist(
      blocks.map((block) => (block.id === next.id ? next : block)),
    );
  };

  const executeBlock = async (block: TaskBlock) => {
    if (
      block.kind !== 'sql' &&
      block.kind !== 'snippet' &&
      block.kind !== 'http'
    ) {
      return;
    }
    setRunningBlockId(block.id);
    setRunErrors((current) => {
      const next = { ...current };
      delete next[block.id];
      return next;
    });
    try {
      const result = onRunBlock
        ? await onRunBlock(block.id)
        : await api.tasks.runBlock(task.id, block.id);
      setRunResults((current) => ({ ...current, [block.id]: result }));
      if (result.kind === 'sql') {
        changeBlock({
          ...block,
          columns: result.columns,
          rows: result.rows.map((row) =>
            result.columns.map((column) => {
              const value = row[column];
              return value === null || value === undefined ? '' : String(value);
            }),
          ),
        });
      } else if (result.kind === 'http') {
        changeBlock({
          ...block,
          status: `${result.status} ${result.statusText} · ${result.durationMs} ms`,
          content: result.body,
        });
      }
    } catch (err) {
      setRunErrors((current) => ({
        ...current,
        [block.id]:
          err instanceof Error
            ? err.message
            : t('Could not run the card', 'No se pudo ejecutar la tarjeta'),
      }));
    } finally {
      setRunningBlockId(null);
    }
  };

  const removeBlock = async (block: TaskBlock) => {
    const ok = await ui.confirm({
      title: t('Delete card', 'Eliminar tarjeta'),
      message: t('Delete "{title}"?', '¿Eliminar "{title}"?', {
        title: block.title,
      }),
      confirmLabel: t('Delete', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;
    void persist(blocks.filter((item) => item.id !== block.id));
  };

  const duplicateBlock = (block: TaskBlock) => {
    const copy: TaskBlock = {
      ...block,
      id: newBlockId(),
      title: t('{title} (copy)', '{title} (copia)', { title: block.title }),
      col: undefined,
      row: undefined,
    };
    void persist(layoutBlocks([...blocks, copy]));
  };

  const saveEditing = () => {
    if (!editing) return;
    const block = blocks.find((item) => item.id === editing.blockId);
    if (!block) {
      setEditing(null);
      return;
    }
    changeBlock(applyEditForm(block, editing));
    setEditing(null);
  };

  const formatBody = () => {
    if (!editing) return;
    try {
      const parsed = JSON.parse(editing.requestBody) as unknown;
      setEditing({
        ...editing,
        requestBody: JSON.stringify(parsed, null, 2),
      });
    } catch {
      ui.toast(
        t('Body is not valid JSON', 'El cuerpo no es JSON válido'),
        'danger',
      );
    }
  };

  const saveTaskEdit = async () => {
    if (!editingTask) return;
    const title = editingTask.title.trim();
    if (!title) {
      ui.toast(t('Title is required', 'El título es obligatorio'), 'danger');
      return;
    }
    const serviceId = Number(editingTask.serviceId);
    if (!Number.isInteger(serviceId) || serviceId < 1) {
      ui.toast(
        t('Choose a service for the task', 'Elige un servicio para la tarea'),
        'danger',
      );
      return;
    }
    try {
      const jiraTickets = [
        ...new Set(
          editingTask.jiraTickets
            .split(/[\n,]+/)
            .map((key) => key.trim().toUpperCase())
            .filter(Boolean),
        ),
      ];
      const prs = [
        ...new Set(
          editingTask.prs
            .split('\n')
            .map(normalizePrLink)
            .filter(Boolean),
        ),
      ];
      const updated = await api.tasks.update(task.id, {
        title,
        serviceId,
        jiraTickets,
        prs,
      });
      onChange?.(updated);
      setEditingTask(null);
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not save the task', 'No se pudo guardar la tarea'),
        'danger',
      );
    }
  };

  const beginResize = (
    event: ReactPointerEvent<HTMLSpanElement>,
    block: LayoutBlock,
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const metrics = gridMetrics();
    if (!metrics) return;
    const colStep = metrics.widths[0] + metrics.gap;
    const rowStep = metrics.rowHeight + metrics.rowGap;
    const startCol = block.col;
    const startRow = block.row;
    const startWidth = block.width;
    const startRows = block.rowsSpan;

    let maxWidth = CELL_COLS - startCol + 1;
    for (const other of blocks) {
      if (other.id === block.id) continue;
      const verticalOverlap =
        other.row < startRow + startRows &&
        other.row + other.rowsSpan > startRow;
      if (verticalOverlap && other.col > startCol) {
        maxWidth = Math.min(maxWidth, other.col - startCol);
      }
    }
    maxWidth = Math.max(1, maxWidth);

    let maxRows = 40;
    for (const other of blocks) {
      if (other.id === block.id) continue;
      const horizontalOverlap =
        other.col < startCol + startWidth &&
        other.col + other.width > startCol;
      if (horizontalOverlap && other.row > startRow) {
        maxRows = Math.min(maxRows, other.row - startRow);
      }
    }
    maxRows = Math.max(1, maxRows);

    setResize({
      id: block.id,
      startX: event.clientX,
      startY: event.clientY,
      startWidth,
      startRows,
      colStep,
      rowStep,
      maxWidth,
      maxRows,
      width: startWidth,
      rowsSpan: startRows,
    });
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveResize = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (event.buttons !== 1) return;
    setResize((current) => {
      if (!current) return current;
      const width = clamp(
        current.startWidth +
          Math.round((event.clientX - current.startX) / current.colStep),
        1,
        current.maxWidth,
      );
      const rowsSpan = clamp(
        current.startRows +
          Math.round((event.clientY - current.startY) / current.rowStep),
        1,
        current.maxRows,
      );
      return { ...current, width, rowsSpan };
    });
  };

  const endResize = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (!resize) return;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    const next = blocks.map((block) =>
      block.id === resize.id
        ? { ...block, width: resize.width, rowsSpan: resize.rowsSpan }
        : block,
    );
    setResize(null);
    void persist(next);
  };

  const openPrReview = (url: string) => {
    if (!storeReviewFromUrl(url)) {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    navigate('/github');
  };

  return (
    <div className="task-dashboard">
      <div className="task-dashboard-top">
        <nav
          className="breadcrumbs"
          aria-label={t('Breadcrumb', 'Ruta de navegación')}
        >
          <button
            className="breadcrumb-link"
            type="button"
            onClick={onBack}
          >
            {backLabel ?? t('Tasks', 'Tareas')}
          </button>
          <span className="breadcrumb-sep" aria-hidden="true">
            /
          </span>
          <span className="breadcrumb-current" aria-current="page">
            {task.title}
          </span>
        </nav>
        <div className="task-actions">
          {showTaskActions && (
            <button
              className="btn"
              type="button"
              onClick={() =>
                setEditingTask({
                  title: task.title,
                  serviceId: task.serviceId ? String(task.serviceId) : '',
                  jiraTickets: task.jiraTickets.join('\n'),
                  prs: task.prs.join('\n'),
                })
              }
            >
              {t('Edit task', 'Editar tarea')}
            </button>
          )}
          <div className="task-add-wrap">
            <button
              className="btn"
              type="button"
              onClick={() => setAddOpen((open) => !open)}
            >
              + {t('Card', 'Tarjeta')}
            </button>
            {addOpen && (
              <div className="task-add-menu">
                {BLOCK_ORDER.map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => addBlock(kind)}
                  >
                    <Icon name={BLOCK_META[kind].icon} width={14} height={14} />
                    {blockLabel(kind, t)}
                  </button>
                ))}
              </div>
            )}
          </div>
          {showTaskActions && onDelete && (
            <button
              className="link-btn link-btn-danger task-dashboard-delete"
              type="button"
              onClick={onDelete}
            >
              {t('Delete task', 'Eliminar tarea')}
            </button>
          )}
        </div>
      </div>

      <div className="task-dashboard-heading">
        <h1>{task.title}</h1>
        <div className="task-associations">
          <div className="task-assoc-group">
            <span
              className="task-assoc-label task-assoc-icon"
              title={t('Service', 'Servicio')}
            >
              <Icon name="catalog" width={14} height={14} />
            </span>
            {taskService ? (
              <span
                className="task-assoc-chip"
                title={taskService.localPath || taskService.name}
              >
                {taskService.name}
              </span>
            ) : (
              <span className="task-assoc-chip task-assoc-chip-missing">
                {task.serviceId
                  ? t('Service #{id}', 'Servicio #{id}', {
                      id: task.serviceId,
                    })
                  : t('No service', 'Sin servicio')}
              </span>
            )}
          </div>
          {task.jiraTickets.length > 0 && (
              <div className="task-assoc-group">
                <span className="task-assoc-label task-assoc-icon" title="Jira">
                  <Icon name="jira" width={14} height={14} />
                </span>
                {task.jiraTickets.map((key) => {
                  const issue = jiraIssues[key];
                  const error = jiraStatusErrors[key];
                  return (
                    <button
                      key={key}
                      className="task-assoc-chip"
                      type="button"
                      title={error ?? issue?.summary ?? key}
                      onClick={() => setJiraIssueKey(key)}
                    >
                      {key}
                      {issue ? (
                        <span
                          className={`badge badge-${jiraTone(issue)} task-assoc-badge`}
                        >
                          {issue.status}
                        </span>
                      ) : error ? (
                        <span className="task-assoc-badge task-assoc-badge-error">
                          {t('no status', 'sin estado')}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
            {task.prs.length > 0 && (
              <div className="task-assoc-group">
                <span
                  className="task-assoc-label task-assoc-icon"
                  title={t('Pull requests', 'Solicitudes de cambio')}
                >
                  <Icon name="git" width={14} height={14} />
                </span>
                {task.prs.map((url) => {
                  const status = prStatuses[url];
                  const error = prStatusErrors[url];
                  return (
                    <button
                      key={url}
                      className="task-assoc-chip"
                      type="button"
                      title={error ?? status?.title ?? url}
                      onClick={() => openPrReview(url)}
                    >
                      {prLabel(url)}
                      {status ? (
                        <span
                          className={`badge badge-${prTone(status)} task-assoc-badge`}
                        >
                          {prStatusLabel(status, t)}
                        </span>
                      ) : error ? (
                        <span className="task-assoc-badge task-assoc-badge-error">
                          {t('no status', 'sin estado')}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
        </div>
      </div>

      <div className="task-dashboard-tabs">
        <div className="tabs">
          {dashboards.map((dashboard) => (
            <button
              key={dashboard.id}
              className={`tab${
                dashboard.id === activeDashboardId ? ' is-active' : ''
              }`}
              type="button"
              onClick={() => switchDashboard(dashboard.id)}
            >
              {dashboard.name}
            </button>
          ))}
        </div>
        <div className="task-dashboard-tab-actions">
          <button
            className="btn"
            type="button"
            onClick={() => void createDashboard()}
            title={t('Create an empty dashboard', 'Crear un panel vacío')}
            aria-label={t('New dashboard', 'Nuevo panel')}
          >
            +
          </button>
          <button
            className="btn"
            type="button"
            onClick={() => void duplicateDashboard()}
            title={t(
              'Duplicate the current dashboard',
              'Duplicar el panel actual',
            )}
          >
            {t('Duplicate', 'Duplicar')}
          </button>
          <button
            className="btn btn-danger task-dashboard-remove"
            type="button"
            onClick={() => void deleteDashboard()}
            title={
              dashboards.length <= 1
                ? t(
                    "You can't delete the only dashboard",
                    'No puedes eliminar el único panel',
                  )
                : t(
                    'Delete the current dashboard',
                    'Eliminar el panel actual',
                  )
            }
            aria-label={t('Delete dashboard', 'Eliminar panel')}
            disabled={dashboards.length <= 1}
          >
            ×
          </button>
        </div>
      </div>

      {blocks.length === 0 ? (
        <p className="connection-empty">
          {t(
            'This task has no blocks yet. Add SQL queries, logs, AWS resources, HTTP requests and snippets.',
            'Esta tarea aún no tiene tarjetas. Añade consultas SQL, logs, recursos de AWS, peticiones HTTP y fragmentos.',
          )}
        </p>
      ) : (
        <div
          className="task-blocks"
          ref={gridRef}
          onDragOver={dragOver}
          onDragLeave={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node)) return;
            setDragPreview(null);
          }}
          onDrop={dropCard}
        >
          {blocks.map((block) => {
            const meta = BLOCK_META[block.kind];
            const live = resize?.id === block.id ? resize : null;
            const width = live?.width ?? block.width;
            const rowsSpan = live?.rowsSpan ?? block.rowsSpan;
            return (
              <section
                key={block.id}
                className={`task-block task-block-${block.kind}${
                  dragId === block.id ? ' is-dragging' : ''
                }`}
                style={{
                  gridColumn: `${block.col} / span ${width}`,
                  gridRow: `${block.row} / span ${rowsSpan}`,
                }}
              >
                <div
                  className="task-block-head"
                  draggable
                  onDragStart={(event) => beginDrag(event, block)}
                  onDragEnd={() => {
                    setDragId(null);
                    setDragPreview(null);
                  }}
                >
                  <span
                    className="task-block-kind"
                    title={blockLabel(block.kind, t)}
                    aria-label={blockLabel(block.kind, t)}
                  >
                    <Icon name={meta.icon} width={15} height={15} />
                  </span>
                  {block.kind !== 'markdown' && (
                    <div className="task-block-title">
                      <h2>{block.title}</h2>
                    </div>
                  )}
                  <div className="task-block-actions">
                    {(block.kind === 'sql' ||
                      block.kind === 'snippet' ||
                      block.kind === 'http') && (
                      <button
                        className="btn task-run-btn"
                        type="button"
                        draggable={false}
                        onClick={(event) => {
                          event.stopPropagation();
                          void executeBlock(block);
                        }}
                        disabled={
                          runningBlockId === block.id ||
                          (block.kind === 'sql'
                            ? !block.query?.trim()
                            : block.kind === 'snippet'
                              ? !block.content?.trim()
                              : !block.url?.trim())
                        }
                      >
                        {runningBlockId === block.id
                          ? t('Running…', 'Ejecutando…')
                          : t('Run', 'Ejecutar')}
                      </button>
                    )}
                    <button
                      className="task-block-action"
                      type="button"
                      draggable={false}
                      onClick={(event) => {
                        event.stopPropagation();
                        setEditing(editFormFor(block));
                      }}
                      title={t('Edit card', 'Editar tarjeta')}
                      aria-label={t('Edit {title}', 'Editar {title}', {
                        title: block.title,
                      })}
                    >
                      <Icon name="edit" width={14} height={14} />
                    </button>
                    <button
                      className="task-block-action"
                      type="button"
                      draggable={false}
                      onClick={(event) => {
                        event.stopPropagation();
                        duplicateBlock(block);
                      }}
                      title={t('Duplicate card', 'Duplicar tarjeta')}
                      aria-label={t('Duplicate {title}', 'Duplicar {title}', {
                        title: block.title,
                      })}
                    >
                      <Icon name="copy" width={14} height={14} />
                    </button>
                    <span
                      className="task-drag-handle"
                      role="button"
                      tabIndex={0}
                      title={t('Drag block', 'Arrastrar bloque')}
                      aria-label={t('Drag block', 'Arrastrar bloque')}
                    >
                      ⠿
                    </span>
                    <button
                      className="task-block-delete"
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        void removeBlock(block);
                      }}
                      title={t('Delete card', 'Eliminar tarjeta')}
                      aria-label={t('Delete {title}', 'Eliminar {title}', {
                        title: block.title,
                      })}
                    >
                      ×
                    </button>
                  </div>
                </div>
                <div className="task-block-body">
                  <TaskBlockBody
                    block={block}
                    result={runResults[block.id]}
                    error={runErrors[block.id]}
                  />
                </div>
                <span
                  className="task-resize-handle"
                  role="button"
                  tabIndex={-1}
                  onPointerDown={(event) => beginResize(event, block)}
                  onPointerMove={moveResize}
                  onPointerUp={endResize}
                  onPointerCancel={endResize}
                  title={t('Resize block', 'Redimensionar bloque')}
                  aria-label={t('Resize block', 'Redimensionar bloque')}
                />
              </section>
            );
          })}
          {dragPreview && <DropPreview {...dragPreview} />}
        </div>
      )}

      {editing && (
        <div
          className="task-editor-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setEditing(null);
          }}
        >
          <form
            className="task-editor"
            onSubmit={(event) => {
              event.preventDefault();
              saveEditing();
            }}
          >
            <div className="task-editor-head">
              <h2>{t('Edit card', 'Editar tarjeta')}</h2>
              <span className="mono dim">{blockLabel(editing.kind, t)}</span>
            </div>

            <label>
              {t('Title', 'Título')}
              <input
                value={editing.title}
                onChange={(event) =>
                  setEditing({ ...editing, title: event.target.value })
                }
              />
            </label>

            {editing.kind === 'sql' && (
              <>
                <label>
                  {t('Query', 'Consulta')}
                  <textarea
                    rows={8}
                    value={editing.query}
                    onChange={(event) =>
                      setEditing({ ...editing, query: event.target.value })
                    }
                  />
                </label>
                <label>
                  {t(
                    'Connection ID (empty = local SQLite)',
                    'ID de conexión (vacío = SQLite local)',
                  )}
                  <input
                    inputMode="numeric"
                    value={editing.connectionId}
                    onChange={(event) =>
                      setEditing({
                        ...editing,
                        connectionId: event.target.value,
                      })
                    }
                  />
                </label>
              </>
            )}

            {editing.kind === 'http' && (
              <>
                <label>
                  {t('Method', 'Método')}
                  <select
                    value={editing.method}
                    onChange={(event) =>
                      setEditing({ ...editing, method: event.target.value })
                    }
                  >
                    {['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map(
                      (method) => (
                        <option key={method} value={method}>
                          {method}
                        </option>
                      ),
                    )}
                  </select>
                </label>
                <label>
                  URL
                  <input
                    value={editing.url}
                    onChange={(event) =>
                      setEditing({ ...editing, url: event.target.value })
                    }
                  />
                </label>
                <label>
                  <span className="task-editor-field-head">
                    {t('Body', 'Cuerpo')}
                    <button
                      className="link-btn"
                      type="button"
                      onClick={formatBody}
                    >
                      {t('Format JSON', 'Formatear JSON')}
                    </button>
                  </span>
                  <CodeEditor
                    value={editing.requestBody}
                    language={
                      editing.requestBody.trimStart().startsWith('{') ||
                      editing.requestBody.trimStart().startsWith('[')
                        ? 'json'
                        : 'text'
                    }
                    rows={9}
                    placeholder='{"key": "value"}'
                    onChange={(requestBody) =>
                      setEditing({ ...editing, requestBody })
                    }
                  />
                </label>
              </>
            )}

            {editing.kind === 'snippet' && (
              <>
                <label>
                  {t('Language', 'Lenguaje')}
                  <input
                    value={editing.language}
                    onChange={(event) =>
                      setEditing({ ...editing, language: event.target.value })
                    }
                  />
                </label>
                <label>
                  {t('Command', 'Comando')}
                  <textarea
                    rows={7}
                    value={editing.content}
                    onChange={(event) =>
                      setEditing({ ...editing, content: event.target.value })
                    }
                  />
                </label>
              </>
            )}

            {editing.kind === 'markdown' && (
              <label>
                Markdown
                <textarea
                  rows={12}
                  value={editing.content}
                  onChange={(event) =>
                    setEditing({ ...editing, content: event.target.value })
                  }
                />
              </label>
            )}

            {editing.kind === 'aws' && (
              <>
                <label>
                  {t('Columns (comma separated)', 'Columnas (separadas por comas)')}
                  <input
                    value={editing.columnsText}
                    onChange={(event) =>
                      setEditing({
                        ...editing,
                        columnsText: event.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  {t(
                    'Rows (one per line, cells separated by |)',
                    'Filas (una por línea, celdas separadas por |)',
                  )}
                  <textarea
                    rows={8}
                    value={editing.rowsText}
                    onChange={(event) =>
                      setEditing({ ...editing, rowsText: event.target.value })
                    }
                  />
                </label>
              </>
            )}

            <div className="task-editor-actions">
              <button
                className="btn"
                type="button"
                onClick={() => setEditing(null)}
              >
                {t('Cancel', 'Cancelar')}
              </button>
              <button className="btn btn-primary" type="submit">
                {t('Save', 'Guardar')}
              </button>
            </div>
          </form>
        </div>
      )}

      {editingTask && (
        <div
          className="task-editor-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setEditingTask(null);
          }}
        >
          <form
            className="task-editor"
            onSubmit={(event) => {
              event.preventDefault();
              void saveTaskEdit();
            }}
          >
            <div className="task-editor-head">
              <h2>{t('Edit task', 'Editar tarea')}</h2>
            </div>
            <label>
              {t('Title', 'Título')}
              <input
                value={editingTask.title}
                onChange={(event) =>
                  setEditingTask({
                    ...editingTask,
                    title: event.target.value,
                  })
                }
              />
            </label>
            <label>
              {t('Service', 'Servicio')}
              <select
                value={editingTask.serviceId}
                onChange={(event) =>
                  setEditingTask({
                    ...editingTask,
                    serviceId: event.target.value,
                  })
                }
              >
                <option value="" disabled>
                  {t('Choose a service', 'Elige un servicio')}
                </option>
                {services.map((service) => (
                  <option key={service.id} value={service.id}>
                    {service.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t(
                'Jira tickets (one per line or comma separated)',
                'Tickets de Jira (uno por línea o separados por comas)',
              )}
              <textarea
                rows={3}
                value={editingTask.jiraTickets}
                onChange={(event) =>
                  setEditingTask({
                    ...editingTask,
                    jiraTickets: event.target.value,
                  })
                }
                placeholder="CSC-123"
              />
            </label>
            <label>
              {t(
                'Pull requests (one URL per line; `owner/repo#123` also works)',
                'Pull requests (una URL por línea; `owner/repo#123` también funciona)',
              )}
              <textarea
                rows={3}
                value={editingTask.prs}
                onChange={(event) =>
                  setEditingTask({
                    ...editingTask,
                    prs: event.target.value,
                  })
                }
                placeholder="https://github.com/org/repo/pull/123"
              />
            </label>
            <div className="task-editor-actions">
              <button
                className="btn"
                type="button"
                onClick={() => setEditingTask(null)}
              >
                {t('Cancel', 'Cancelar')}
              </button>
              <button className="btn btn-primary" type="submit">
                {t('Save', 'Guardar')}
              </button>
            </div>
          </form>
        </div>
      )}

      {showTaskActions && terminalOpen && (
        <div className="pr-terminal-drawer">
          <div className="pr-terminal-bar">
            <span className="mono pr-terminal-title">
              tmux · xj · {terminalInfo?.window ?? taskService?.name ?? task.title}
              {terminalInfo?.worktree ? ' · worktree' : ''}
            </span>
            <div className="pr-terminal-actions">
              <span className="muted mono">Ctrl+`</span>
              <button
                className="link-btn"
                type="button"
                onClick={() => setTerminalOpen(false)}
              >
                {t('Close', 'Cerrar')}
              </button>
            </div>
          </div>
          {terminalLoading ? (
            <p className="connection-empty pr-terminal-loading">
              {t('Resolving {name}…', 'Resolviendo {name}…', {
                name: taskService?.name ?? t('service', 'servicio'),
              })}
            </p>
          ) : terminalError ? (
            <p className="connection-empty pr-terminal-loading">{terminalError}</p>
          ) : terminalInfo?.cwd ? (
            <TerminalSession
              resolved={resolved}
              tmuxWindow={terminalInfo.window}
              tmuxCwd={terminalInfo.cwd}
              sessionKey={`xj-task:${task.id}`}
            />
          ) : null}
        </div>
      )}

      {jiraIssueKey && (
        <IssueDetailPanel
          key={jiraIssueKey}
          issueKey={jiraIssueKey}
          accountId={jiraAccount.accountId}
          onClose={() => setJiraIssueKey(null)}
          onUpdated={(detail) => {
            setJiraIssues((current) => ({ ...current, [detail.key]: detail }));
            setJiraStatusErrors((current) => {
              if (!(detail.key in current)) return current;
              const next = { ...current };
              delete next[detail.key];
              return next;
            });
          }}
        />
      )}
    </div>
  );
}

export default function Tasks() {
  const ui = useUI();
  const { t } = useI18n();
  const navigate = useNavigate();
  const githubAccount = useIntegrationAccounts('github', 'xj-github-account');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [services, setServices] = useState<ServiceCatalogItem[]>([]);
  const [search, setSearch] = useState('');
  const [serviceFilter, setServiceFilter] = useState<number | null>(null);
  const [listJiraKey, setListJiraKey] = useState<string | null>(null);
  const [createForm, setCreateForm] = useState<{
    title: string;
    serviceId: string;
  } | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(() =>
    readSelectedTask(),
  );
  const jiraAccount = useIntegrationAccounts('jira', 'xj-jira-account');

  const load = useCallback(async () => {
    try {
      const list = sortTasks(await api.tasks.list());
      setTasks(list);
      setSelectedId((current) => {
        if (current && list.some((task) => task.id === current)) return current;
        if (current) clearSelectedTask();
        return null;
      });
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not load tasks', 'No se pudieron cargar las tareas'),
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let alive = true;
    api.services
      .list()
      .then((list) => {
        if (alive) setServices(list);
      })
      .catch(() => {
        // the catalog is optional until a task is created
      });
    return () => {
      alive = false;
    };
  }, []);

  const selected = tasks.find((task) => task.id === selectedId) ?? null;
  const selectedService = services.find(
    (service) => service.id === selected?.serviceId,
  );

  useSetViewContext(
    selected
      ? {
          page: 'Tasks',
          route: `/tasks?task=${selected.id}`,
          summary: selected.title,
          details: {
            Task: `#${selected.id} · ${selected.title}`,
            Service: selectedService?.name,
            Description: selected.description
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 2_000),
            Jira: selected.jiraTickets,
            'Pull requests': selected.prs,
          },
        }
      : null,
  );

  const replaceTask = (updated: Task) => {
    setTasks((current) =>
      sortTasks(current.map((task) => (task.id === updated.id ? updated : task))),
    );
  };

  const openPr = (url: string) => {
    if (!storeReviewFromUrl(url)) {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    navigate('/github');
  };

  const createTask = () => {
    if (services.length === 0) {
      ui.toast(
        t(
          'Create a service in the catalog before adding a task.',
          'Crea un servicio en el catálogo antes de añadir una tarea.',
        ),
        'danger',
      );
      return;
    }
    setCreateForm({
      title: '',
      serviceId: String(services[0]?.id ?? ''),
    });
  };

  const submitCreateTask = async () => {
    if (!createForm) return;
    const title = createForm.title.trim();
    const serviceId = Number(createForm.serviceId);
    if (!title) {
      ui.toast(t('Title is required', 'El título es obligatorio'), 'danger');
      return;
    }
    if (!Number.isInteger(serviceId) || serviceId < 1) {
      ui.toast(
        t('Choose a service for the task', 'Elige un servicio para la tarea'),
        'danger',
      );
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const created = await api.tasks.create({ title, serviceId });
      setTasks((current) => sortTasks([created, ...current]));
      storeSelectedTask(created.id);
      setSelectedId(created.id);
      setCreateForm(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not create the task', 'No se pudo crear la tarea'),
      );
    } finally {
      setCreating(false);
    }
  };

  const removeTask = async (task: Task) => {
    const ok = await ui.confirm({
      title: t('Delete task', 'Eliminar tarea'),
      message: t(
        'Delete "{title}" and all its blocks?',
        '¿Eliminar "{title}" y todas sus tarjetas?',
        { title: task.title },
      ),
      confirmLabel: t('Delete', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;
    setBusyId(task.id);
    setError(null);
    try {
      await api.tasks.delete(task.id);
      setTasks((current) => current.filter((item) => item.id !== task.id));
      if (selectedId === task.id) {
        clearSelectedTask();
        setSelectedId(null);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not delete the task', 'No se pudo eliminar la tarea'),
      );
    } finally {
      setBusyId(null);
    }
  };

  if (selected) {
    return (
      <TaskDashboard
        task={selected}
        onBack={() => {
          clearSelectedTask();
          setSelectedId(null);
        }}
        onDelete={() => void removeTask(selected)}
        onChange={replaceTask}
      />
    );
  }

  const serviceById = new Map(services.map((service) => [service.id, service] as const));
  const usedServices = services.filter((service) =>
    tasks.some((task) => task.serviceId === service.id),
  );

  const q = search.trim().toLowerCase();
  const filteredTasks = tasks.filter((task) => {
    if (serviceFilter !== null && task.serviceId !== serviceFilter) return false;
    if (!q) return true;
    const serviceName = task.serviceId ? (serviceById.get(task.serviceId)?.name ?? '') : '';
    const haystack = [
      task.title,
      serviceName,
      ...task.jiraTickets,
      ...task.prs,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });

  return (
    <div className="tasks-page">

      {error && <div className="alert">{error}</div>}

      {tasks.length > 0 && (
        <div className="tasks-filter-bar">
          <div className="tasks-search-wrap">
            <Icon name="search" width={14} height={14} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t(
                'Filter tasks by title, service, Jira key, or PR…',
                'Filtrar tareas por título, servicio, clave de Jira o PR…',
              )}
              aria-label={t('Filter tasks', 'Filtrar tareas')}
            />
            {search && (
              <button
                type="button"
                className="home-queue-clear"
                onClick={() => setSearch('')}
                aria-label={t('Clear search', 'Limpiar búsqueda')}
              >
                <Icon name="x" width={11} height={11} />
              </button>
            )}
          </div>

          {usedServices.length > 1 && (
            <div className="tasks-service-pills">
              <button
                type="button"
                className={`home-filter-pill${serviceFilter === null ? ' is-active' : ''}`}
                onClick={() => setServiceFilter(null)}
              >
                {t('All', 'Todos')}
              </button>
              {usedServices.map((service) => (
                <button
                  key={service.id}
                  type="button"
                  className={`home-filter-pill${
                    serviceFilter === service.id ? ' is-active' : ''
                  }`}
                  onClick={() =>
                    setServiceFilter((curr) => (curr === service.id ? null : service.id))
                  }
                >
                  {service.name}
                </button>
              ))}
            </div>
          )}

          <span className="tasks-count-label">
            {tasks.length === 1
              ? t(
                  '{filtered} of {total} task',
                  '{filtered} de {total} tarea',
                  { filtered: filteredTasks.length, total: tasks.length },
                )
              : t(
                  '{filtered} of {total} tasks',
                  '{filtered} de {total} tareas',
                  { filtered: filteredTasks.length, total: tasks.length },
                )}
          </span>
        </div>
      )}

      {loading ? (
        <Skeleton lines={5} />
      ) : tasks.length === 0 ? (
        <EmptyState
          icon="check"
          title={t('No task workspaces yet', 'Aún no hay tareas')}
          description={t(
            'Create a task to assemble executable SQL queries, HTTP calls, bash snippets, and Markdown notes around a ticket or PR.',
            'Crea una tarea para reunir consultas SQL ejecutables, llamadas HTTP, fragmentos de bash y notas Markdown en torno a un ticket o PR.',
          )}
          action={
            <button className="btn btn-primary" type="button" onClick={createTask}>
              <Icon name="plus" width={14} height={14} />{' '}
              {t('Create first task', 'Crear la primera tarea')}
            </button>
          }
        />
      ) : filteredTasks.length === 0 ? (
        <EmptyState
          icon="search"
          title={t('No matching tasks', 'No hay tareas coincidentes')}
          description={t(
            'Try clearing the search query or service filter.',
            'Prueba a borrar la búsqueda o el filtro de servicio.',
          )}
        />
      ) : (
        <ul className="tasks-list">
          {filteredTasks.map((task) => {
            const service = task.serviceId ? serviceById.get(task.serviceId) : null;
            const totalBlocks = task.dashboards.reduce(
              (sum, dashboard) => sum + dashboard.blocks.length,
              0,
            );
            const ageSecs = Math.max(
              0,
              Math.round((Date.now() - new Date(task.updatedAt).getTime()) / 1000),
            );
            return (
              <li key={task.id} className="task-row">
                <div className="task-row-body">
                  <button
                    className="task-open"
                    type="button"
                    onClick={() => {
                      storeSelectedTask(task.id);
                      setSelectedId(task.id);
                    }}
                  >
                    <div className="task-title-line">
                      <span className="task-title">{task.title}</span>
                      {service && (
                        <span className="badge badge-neutral task-service-badge">
                          <Icon name="catalog" width={11} height={11} />
                          {service.name}
                        </span>
                      )}
                    </div>
                    <div className="task-row-telemetry">
                      <span>
                        {task.dashboards.length === 1
                          ? t('{count} dashboard', '{count} panel', {
                              count: task.dashboards.length,
                            })
                          : t('{count} dashboards', '{count} paneles', {
                              count: task.dashboards.length,
                            })}
                      </span>
                      <span>·</span>
                      <span>
                        {totalBlocks === 1
                          ? t('{count} card', '{count} tarjeta', {
                              count: totalBlocks,
                            })
                          : t('{count} cards', '{count} tarjetas', {
                              count: totalBlocks,
                            })}
                      </span>
                      {Number.isFinite(ageSecs) && (
                        <>
                          <span>·</span>
                          <span>
                            {t(
                              'updated {age} ago',
                              'actualizada hace {age}',
                              { age: formatAge(ageSecs) },
                            )}
                          </span>
                        </>
                      )}
                    </div>
                  </button>

                  {(task.jiraTickets.length > 0 || task.prs.length > 0) && (
                    <div className="task-row-links">
                      {task.jiraTickets.map((ticketKey) => (
                        <button
                          key={ticketKey}
                          type="button"
                          className="task-assoc-chip"
                          onClick={() => setListJiraKey(ticketKey)}
                        >
                          <Icon name="jira" width={11} height={11} />
                          <span>{ticketKey}</span>
                        </button>
                      ))}
                      <TaskPullRequests
                        prs={task.prs}
                        accountId={githubAccount.accountId}
                        onOpen={openPr}
                      />
                    </div>
                  )}
                </div>

                <div className="task-row-right">
                  <button
                    className="btn btn-sm btn-ghost task-open-cta"
                    type="button"
                    onClick={() => {
                      storeSelectedTask(task.id);
                      setSelectedId(task.id);
                    }}
                  >
                    {t('Open →', 'Abrir →')}
                  </button>
                  <button
                    className="link-btn task-delete"
                    type="button"
                    onClick={() => void removeTask(task)}
                    disabled={busyId === task.id}
                    title={t('Delete task', 'Eliminar tarea')}
                  >
                    {t('Delete', 'Eliminar')}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {listJiraKey && (
        <IssueDetailPanel
          key={listJiraKey}
          issueKey={listJiraKey}
          accountId={jiraAccount.accountId}
          onClose={() => setListJiraKey(null)}
          onUpdated={() => {
            // issue status updated
          }}
        />
      )}

      {createForm && (
        <div
          className="task-editor-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setCreateForm(null);
          }}
        >
          <form
            className="task-editor"
            onSubmit={(event) => {
              event.preventDefault();
              void submitCreateTask();
            }}
          >
            <div className="task-editor-head">
              <h2>{t('New task', 'Nueva tarea')}</h2>
            </div>
            <label>
              {t('Title', 'Título')}
              <input
                autoFocus
                value={createForm.title}
                placeholder={t(
                  'e.g. investigate checkout v2',
                  'p. ej. investigar checkout v2',
                )}
                onChange={(event) =>
                  setCreateForm({ ...createForm, title: event.target.value })
                }
              />
            </label>
            <label>
              {t('Service', 'Servicio')}
              <select
                value={createForm.serviceId}
                onChange={(event) =>
                  setCreateForm({
                    ...createForm,
                    serviceId: event.target.value,
                  })
                }
              >
                {services.map((service) => (
                  <option key={service.id} value={service.id}>
                    {service.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="task-editor-actions">
              <button
                className="btn"
                type="button"
                onClick={() => setCreateForm(null)}
              >
                {t('Cancel', 'Cancelar')}
              </button>
              <button className="btn btn-primary" type="submit" disabled={creating}>
                {t('Create', 'Crear')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
