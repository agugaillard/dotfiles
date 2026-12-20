import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useIntegrationAccounts } from '../accounts';
import { EmptyState, Skeleton } from '../components';
import { Icon, type IconName } from '../icons';
import {
  api,
  formatAge,
  pullRequestLabel,
  type AuthenticatorKey,
  type DbConnection,
  type GithubOverview,
  type GithubPullRequest,
  type JiraIssue,
  type JiraOverview,
  type SavedSqlQuery,
  type ServiceCatalogItem,
  type SqliteQueryResult,
  type SqlQueryFolder,
} from '../lib/api';
import { highlightedCode } from '../lib/highlight';
import { useI18n, type I18nContextValue } from '../lib/i18n';
import { profileStorageKey } from '../lib/profile';
import { generateTotp } from '../lib/totp';
import { useSetViewContext } from '../lib/viewContext';
import { useUI } from '../ui';
import { storeReview } from './Github';

type RowKind = 'jira' | 'pr' | 'auth' | 'sql' | 'service';
type RowSource =
  | 'jira'
  | 'github'
  | 'gitlab'
  | 'aws'
  | 'redis'
  | 'auth'
  | 'sql'
  | 'service';
type Tone = 'accent' | 'ok' | 'warn' | 'bad' | 'neutral';

type DetailToken = {
  text: string;
  tone?: Tone;
  icon?: IconName;
  href?: string;
  title?: string;
};

type TableRow = {
  id: string;
  kind: RowKind;
  kindLabel: string;
  source: RowSource;
  sourceLabel: string;
  displayId: string;
  identifier: string;
  title: string;
  subtitle: string;
  subtitleIcon?: IconName;
  status: string;
  statusTone: Tone;
  context: string;
  details: string;
  detailTokens: DetailToken[];
  owner: string;
  ownerTitle: string;
  updatedAt: number;
  updatedLabel: string;
  updatedFull: string;
  url: string;
  issue?: JiraIssue;
  pullRequest?: GithubPullRequest;
  authKey?: AuthenticatorKey;
  sqlQuery?: SavedSqlQuery;
  service?: ServiceCatalogItem;
};

type SqlRunState = {
  running: boolean;
  result?: SqliteQueryResult;
  error?: string;
};

const SOURCE_META: Record<RowSource, { icon: IconName; label: string }> = {
  jira: { icon: 'jira', label: 'Jira' },
  github: { icon: 'github', label: 'GitHub' },
  gitlab: { icon: 'gitlab', label: 'GitLab' },
  aws: { icon: 'aws', label: 'AWS' },
  redis: { icon: 'redis', label: 'Redis' },
  auth: { icon: 'google-auth', label: 'Google Auth' },
  sql: { icon: 'database', label: 'Saved query' },
  service: { icon: 'catalog', label: 'Service catalog' },
};

const ALL_ROW_KINDS: RowKind[] = ['jira', 'pr', 'auth', 'sql', 'service'];
const TABLE_SOURCES_KEY = profileStorageKey('xj-table-sources');
const TABLE_PINNED_KEY = profileStorageKey('xj-table-pinned');

function readSelectedKinds(): Set<RowKind> {
  try {
    const raw = localStorage.getItem(TABLE_SOURCES_KEY);
    if (!raw) return new Set(ALL_ROW_KINDS);
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set(ALL_ROW_KINDS);
    return new Set(
      ALL_ROW_KINDS.filter((kind) => parsed.includes(kind)),
    );
  } catch {
    return new Set(ALL_ROW_KINDS);
  }
}

function readPinnedRowIds(): string[] {
  try {
    const raw = localStorage.getItem(TABLE_PINNED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string');
  } catch {
    return [];
  }
}

function SourceIcon({ source, label }: { source: RowSource; label?: string }) {
  const meta = SOURCE_META[source];
  const text = label ?? meta.label;
  return (
    <span
      className={`xjt-source-icon is-${source}`}
      title={text}
      role="img"
      aria-label={text}
    >
      <Icon name={meta.icon} width={15} height={15} />
    </span>
  );
}

function ageFromTimestamp(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '—';
  return formatAge(Math.max(0, Math.round((Date.now() - timestamp) / 1000)));
}

function timestampOf(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function vscodeHref(localPath: string): string {
  const normalized = localPath.trim();
  if (!normalized) return '';
  const encoded = normalized.split('/').map(encodeURIComponent).join('/');
  return `vscode://file${normalized.startsWith('/') ? '' : '/'}${encoded}`;
}

function jiraStatusTone(issue: JiraIssue): Tone {
  const category = issue.statusCategory.toLowerCase();
  if (category === 'done') return 'ok';
  if (category === 'indeterminate') return 'accent';
  return 'neutral';
}

function dueToken(
  issue: JiraIssue,
  t: I18nContextValue['t'],
): DetailToken | null {
  if (!issue.due) return null;
  const parts = issue.due.split('-').map(Number);
  const dueDate =
    parts.length === 3 && parts.every(Number.isFinite)
      ? new Date(parts[0], parts[1] - 1, parts[2])
      : null;
  const formattedDate = dueDate
    ? dueDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    : issue.due;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const delta = dueDate
    ? Math.round((dueDate.getTime() - today.getTime()) / 86_400_000)
    : null;

  let text = t('due {date}', 'vence {date}', { date: formattedDate });
  let tone: Tone = 'neutral';
  if (issue.statusCategory !== 'done' && delta !== null) {
    if (delta < 0) {
      text =
        delta === -1
          ? t('1d overdue', 'Vencida hace 1d')
          : t('{days}d overdue', 'Vencida hace {days}d', { days: Math.abs(delta) });
      tone = 'bad';
    } else if (delta === 0) {
      text = t('due today', 'vence hoy');
      tone = 'warn';
    } else if (delta <= 3) {
      text = t('due in {days}d', 'vence en {days}d', { days: delta });
      tone = 'warn';
    }
  }

  return {
    text,
    tone,
    icon: 'calendar',
    title: t('Due {date}', 'Vence {date}', { date: formattedDate }),
  };
}

function prStatus(pr: GithubPullRequest, t: I18nContextValue['t']): { label: string; tone: Tone } {
  if (pr.merged) return { label: t('Merged', 'Mergeado'), tone: 'ok' };
  if (pr.state === 'CLOSED') return { label: t('Closed', 'Cerrado'), tone: 'neutral' };
  if (pr.isDraft) return { label: t('Draft', 'Draft'), tone: 'warn' };
  return { label: t('Open', 'Abierto'), tone: 'accent' };
}

function prReviewLabel(decision: string | null, t: I18nContextValue['t']): string {
  if (!decision) return t('No review', 'Sin review');
  if (decision === 'APPROVED') return t('Approved', 'Aprobado');
  if (decision === 'CHANGES_REQUESTED') return t('Changes requested', 'Cambios pedidos');
  if (decision === 'REVIEW_REQUIRED') return t('Review required', 'Review requerido');
  return decision;
}

function prReviewTone(decision: string | null): Tone {
  if (decision === 'APPROVED') return 'ok';
  if (decision === 'CHANGES_REQUESTED') return 'bad';
  if (decision === 'REVIEW_REQUIRED') return 'warn';
  return 'neutral';
}

function prChecksLabel(checks: string | null, t: I18nContextValue['t']): string {
  if (!checks) return t('No checks', 'Sin checks');
  const value = checks.toUpperCase();
  if (value === 'SUCCESS') return t('Checks passed', 'Checks OK');
  if (value === 'FAILURE' || value === 'ERROR') return t('Checks failed', 'Checks fallaron');
  if (value === 'PENDING' || value === 'EXPECTED') return t('Checks pending', 'Checks pendientes');
  return checks;
}

function prChecksTone(checks: string | null): Tone {
  if (!checks) return 'neutral';
  const value = checks.toUpperCase();
  if (value === 'SUCCESS') return 'ok';
  if (value === 'FAILURE' || value === 'ERROR') return 'bad';
  if (value === 'PENDING' || value === 'EXPECTED') return 'warn';
  return 'neutral';
}

function buildJiraRows(
  overview: JiraOverview | null,
  t: I18nContextValue['t'],
): TableRow[] {
  if (!overview) return [];
  const byKey = new Map<string, { issue: JiraIssue; assigned: boolean; reported: boolean }>();
  for (const issue of overview.assigned) {
    byKey.set(issue.key, { issue, assigned: true, reported: false });
  }
  for (const issue of overview.reported) {
    const existing = byKey.get(issue.key);
    if (existing) existing.reported = true;
    else byKey.set(issue.key, { issue, assigned: false, reported: true });
  }
  const rows: TableRow[] = [];
  for (const { issue, assigned } of byKey.values()) {
    const updatedAt = timestampOf(issue.updated);
    const owner = assigned
      ? issue.assignee && issue.assignee !== '—'
        ? issue.assignee
        : t('Unassigned', 'Sin asignar')
      : issue.reporter && issue.reporter !== '—'
        ? issue.reporter
        : '—';
    const ownerTitle = [
      t('Assignee: {name}', 'Asignado: {name}', {
        name: issue.assignee && issue.assignee !== '—' ? issue.assignee : t('Unassigned', 'Sin asignar'),
      }),
      t('Reporter: {name}', 'Informador: {name}', {
        name: issue.reporter && issue.reporter !== '—' ? issue.reporter : '—',
      }),
    ].join(' · ');
    const tokens: DetailToken[] = [];
    const due = dueToken(issue, t);
    if (due) tokens.push(due);
    for (const pr of issue.pullRequests ?? []) {
      const gitlab = /gitlab/i.test(pr.url);
      const merged = pr.status.toUpperCase() === 'MERGED';
      const closed = ['CLOSED', 'DECLINED'].includes(pr.status.toUpperCase());
      tokens.push({
        text: pr.number ? `#${pr.number}` : pr.id,
        icon: merged ? 'git-merge' : 'pull-request',
        href: pr.url,
        tone: merged ? 'ok' : closed ? 'neutral' : 'accent',
        title: pr.name || `${gitlab ? 'GitLab' : 'GitHub'} PR`,
      });
    }
    rows.push({
      id: `jira:${issue.key}`,
      kind: 'jira',
      kindLabel: 'Jira',
      source: 'jira',
      sourceLabel: 'Jira',
      displayId: issue.key,
      identifier: issue.key,
      title: issue.summary,
      subtitle: '',
      status: issue.status,
      statusTone: jiraStatusTone(issue),
      context: '',
      details: tokens.map((token) => token.text).join(' · '),
      detailTokens: tokens,
      owner,
      ownerTitle,
      updatedAt,
      updatedLabel: ageFromTimestamp(updatedAt),
      updatedFull: updatedAt ? new Date(updatedAt).toLocaleString() : '—',
      url: issue.url,
      issue,
    });
  }
  return rows;
}

function buildPrRows(
  overview: GithubOverview | null,
  t: I18nContextValue['t'],
): TableRow[] {
  if (!overview) return [];
  return overview.pullRequests.map((pr) => {
    const updatedAt = timestampOf(pr.updatedAt);
    const status = prStatus(pr, t);
    const source: RowSource = /gitlab/i.test(pr.url) ? 'gitlab' : 'github';
    const tokens: DetailToken[] = [
      {
        text: prReviewLabel(pr.reviewDecision, t),
        tone: prReviewTone(pr.reviewDecision),
        title: t('Review: {decision}', 'Review: {decision}', {
          decision: prReviewLabel(pr.reviewDecision, t),
        }),
      },
      {
        text: prChecksLabel(pr.checks, t),
        tone: prChecksTone(pr.checks),
        title: t('Checks: {checks}', 'Checks: {checks}', {
          checks: prChecksLabel(pr.checks, t),
        }),
      },
    ];
    if (pr.approvedBy.length > 0) {
      tokens.push({
        text: t('by {names}', 'por {names}', { names: pr.approvedBy.join(', ') }),
        tone: 'ok',
        title: t('Approved by {names}', 'Aprobado por {names}', {
          names: pr.approvedBy.join(', '),
        }),
      });
    }
    return {
      id: `pr:${pr.repo}#${pr.number}`,
      kind: 'pr',
      kindLabel: 'PR',
      source,
      sourceLabel: SOURCE_META[source].label,
      displayId: pullRequestLabel(pr.repo, pr.number),
      identifier: `${pr.repo}#${pr.number}`,
      title: pr.title,
      subtitle: pr.headRefName ? pr.headRefName : pr.isDraft ? t('Draft', 'Draft') : '',
      subtitleIcon: pr.headRefName ? 'branch' : undefined,
      status: status.label,
      statusTone: status.tone,
      context: pr.repo,
      details: tokens.map((token) => token.text).join(' · '),
      detailTokens: tokens,
      owner: pr.author || '—',
      ownerTitle: t('Author: {name}', 'Autor: {name}', { name: pr.author || '—' }),
      updatedAt,
      updatedLabel: ageFromTimestamp(updatedAt),
      updatedFull: updatedAt ? new Date(updatedAt).toLocaleString() : '—',
      url: pr.url,
      pullRequest: pr,
    };
  });
}

function buildAuthRows(
  keys: AuthenticatorKey[],
  t: I18nContextValue['t'],
): TableRow[] {
  return keys.map((key) => {
    const createdAt = timestampOf(key.createdAt);
    const title = key.issuer || key.account || t('Authenticator', 'Autenticador');
    return {
      id: `auth:${key.id}`,
      kind: 'auth',
      kindLabel: t('Google Auth', 'Google Auth'),
      source: 'auth',
      sourceLabel: t('Google Auth', 'Google Auth'),
      displayId: '2FA',
      identifier: title,
      title,
      subtitle: '',
      status: 'TOTP',
      statusTone: 'accent',
      context: '',
      details: `${title} · TOTP`,
      detailTokens: [],
      owner: '—',
      ownerTitle: '',
      updatedAt: createdAt,
      updatedLabel: ageFromTimestamp(createdAt),
      updatedFull: createdAt ? new Date(createdAt).toLocaleString() : '—',
      url: '',
      authKey: key,
    };
  });
}

function TotpCodeCell({
  account,
  code,
  error,
}: {
  account: AuthenticatorKey;
  code: string;
  error?: string;
}) {
  const { t } = useI18n();
  const ui = useUI();
  const [copied, setCopied] = useState(false);
  const formatted =
    code && account.digits === 8
      ? `${code.slice(0, 4)} ${code.slice(4)}`
      : code
        ? `${code.slice(0, 3)} ${code.slice(3)}`
        : '——— ———';

  const copy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      ui.toast(t('TOTP code copied', 'Código TOTP copiado'), 'ok');
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      ui.toast(
        t('Could not copy to clipboard', 'No se pudo copiar al portapapeles'),
        'danger',
      );
    }
  };

  if (error) {
    return (
      <span className="xjt-totp-error" title={error}>
        {t('Code error', 'Error de código')}
      </span>
    );
  }

  return (
    <button
      type="button"
      className={`xjt-totp-code mono${copied ? ' is-copied' : ''}`}
      disabled={!code}
      title={t('Click to copy code', 'Haz clic para copiar el código')}
      aria-label={t('Copy TOTP code', 'Copiar código TOTP')}
      onClick={(event) => {
        event.stopPropagation();
        void copy();
      }}
    >
      <span>{formatted}</span>
      <Icon name={copied ? 'check' : 'copy'} width={11} height={11} />
    </button>
  );
}

function AuthCountdownSpinner({
  remaining,
  period,
}: {
  remaining: number;
  period: number;
}) {
  const { t } = useI18n();
  const tone: Tone = remaining <= 5 ? 'bad' : remaining <= 10 ? 'warn' : 'accent';
  const radius = 6;
  const circumference = 2 * Math.PI * radius;
  const progress = Math.max(0, Math.min(1, remaining / period));
  const label = t(
    'Code refreshes in {seconds}s',
    'El código se renueva en {seconds}s',
    { seconds: remaining },
  );
  return (
    <span
      className={`xjt-totp-spinner tone-${tone}`}
      title={label}
      role="img"
      aria-label={label}
    >
      <svg viewBox="0 0 16 16" width={15} height={15} aria-hidden="true">
        <circle
          className="xjt-totp-spinner-track"
          cx="8"
          cy="8"
          r={radius}
          fill="none"
          strokeWidth="2"
        />
        <circle
          className="xjt-totp-spinner-fill"
          cx="8"
          cy="8"
          r={radius}
          fill="none"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={-circumference * (1 - progress)}
        />
      </svg>
    </span>
  );
}

function sqlCellText(value: unknown): { text: string; muted?: boolean } {
  if (value === null || value === undefined) return { text: 'NULL', muted: true };
  if (typeof value === 'object') {
    try {
      return { text: JSON.stringify(value) };
    } catch {
      return { text: String(value) };
    }
  }
  return { text: String(value) };
}

function SqlQueryPanel({
  query,
  state,
  onRun,
}: {
  query: SavedSqlQuery;
  state?: SqlRunState;
  onRun: () => void;
}) {
  const { t } = useI18n();
  const highlighted = highlightedCode(query.query, 'sql');
  const result = state?.result;
  return (
    <div className="xjt-sql-panel" onClick={(event) => event.stopPropagation()}>
      <div className="xjt-sql-panel-head">
        <div className="xjt-sql-panel-left">
          <span className="xjt-sql-panel-label">{t('SQL query', 'Consulta SQL')}</span>
          <button
            type="button"
            className="btn btn-sm btn-primary xjt-sql-run-btn"
            disabled={state?.running || !query.query.trim()}
            title={t('Run (Ctrl+Enter)', 'Ejecutar (Ctrl+Enter)')}
            aria-keyshortcuts="Control+Enter Meta+Enter"
            onClick={onRun}
          >
            <Icon
              name={state?.running ? 'refresh' : 'play'}
              width={11}
              height={11}
              className={state?.running ? 'sql-spin' : undefined}
            />
            <span>
              {state?.running
                ? t('Running…', 'Ejecutando…')
                : t('Run', 'Ejecutar')}
            </span>
          </button>
        </div>
        <Link className="btn btn-sm xjt-sql-open-btn" to={`/sql?query=${query.id}`}>
          <Icon name="external" width={11} height={11} />
          <span>{t('Open in SQL', 'Abrir en SQL')}</span>
        </Link>
      </div>
      <pre className="xjt-sql-code mono">
        {highlighted ? (
          <code dangerouslySetInnerHTML={{ __html: highlighted }} />
        ) : (
          <code>{query.query}</code>
        )}
      </pre>
      {state?.error && (
        <div className="xjt-sql-error" role="alert">
          <Icon name="alert-triangle" width={12} height={12} />
          <span>{state.error}</span>
        </div>
      )}
      {result && (
        <div className="xjt-sql-result">
          <div className="xjt-sql-result-meta mono">
            {result.rows.length === 1
              ? t('1 row', '1 fila')
              : t('{count} rows', '{count} filas', {
                  count: result.rows.length,
                })}
            {' · '}
            {result.elapsedMs}ms
            {result.truncated ? ` · ${t('truncated', 'truncado')}` : ''}
          </div>
          {result.rows.length === 0 ? (
            <p className="xjt-sql-empty">
              {t(
                'The query returned no rows.',
                'La consulta no devolvió filas.',
              )}
            </p>
          ) : (
            <div className="xjt-sql-result-scroll">
              <table className="xjt-sql-table">
                <thead>
                  <tr>
                    {result.columns.map((column) => (
                      <th key={column}>{column}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row, index) => (
                    <tr key={index}>
                      {result.columns.map((column) => {
                        const cell = sqlCellText(row[column]);
                        return (
                          <td
                            key={column}
                            className={cell.muted ? 'is-muted' : undefined}
                            title={cell.text}
                          >
                            {cell.text}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function buildSqlRows(
  queries: SavedSqlQuery[],
  folders: SqlQueryFolder[],
  connections: DbConnection[],
  t: I18nContextValue['t'],
): TableRow[] {
  const folderById = new Map(folders.map((folder) => [folder.id, folder.name]));
  const connectionLabel = (key: string) => {
    if (key === 'config') return t('Local configuration', 'Configuración local');
    return (
      connections.find((connection) => String(connection.id) === key)?.name ??
      t('Deleted connection', 'Conexión eliminada')
    );
  };
  return queries.map((query) => {
    const updatedAt = timestampOf(query.updatedAt);
    const folder =
      query.folderId !== null ? folderById.get(query.folderId) ?? null : null;
    const connection = connectionLabel(query.connectionKey);
    const preview = query.query.replace(/\s+/g, ' ').trim();
    const tokens: DetailToken[] = [
      {
        text: preview || t('(empty query)', '(consulta vacía)'),
        icon: 'code',
        title: query.query || preview,
      },
    ];
    return {
      id: `sql:${query.id}`,
      kind: 'sql',
      kindLabel: t('Query', 'Consulta'),
      source: 'sql',
      sourceLabel: t('Saved query', 'Consulta guardada'),
      displayId: '',
      identifier: query.name,
      title: query.name,
      subtitle: folder ?? '',
      subtitleIcon: folder ? 'folder' : undefined,
      status: '',
      statusTone: 'neutral',
      context: connection,
      details: `${query.name} ${connection} ${folder ?? ''} ${query.query}`,
      detailTokens: tokens,
      owner: '—',
      ownerTitle: '',
      updatedAt,
      updatedLabel: ageFromTimestamp(updatedAt),
      updatedFull: updatedAt ? new Date(updatedAt).toLocaleString() : '—',
      url: `/sql?query=${query.id}`,
      sqlQuery: query,
    };
  });
}

function ServiceActions({ service }: { service: ServiceCatalogItem }) {
  const { t } = useI18n();
  const actions: {
    key: string;
    label: string;
    href: string;
    icon: IconName;
    external?: boolean;
  }[] = [];
  if (service.prodUrl) {
    actions.push({
      key: 'prod',
      label: t('Open Prod', 'Abrir Prod'),
      href: service.prodUrl,
      icon: 'radio',
      external: true,
    });
  }
  if (service.stagingUrl) {
    actions.push({
      key: 'staging',
      label: t('Open Staging', 'Abrir Staging'),
      href: service.stagingUrl,
      icon: 'server',
      external: true,
    });
  }
  if (service.repoUrl) {
    actions.push({
      key: 'github',
      label: t('Open in GitHub', 'Abrir en GitHub'),
      href: service.repoUrl,
      icon: 'github',
      external: true,
    });
  }
  if (service.docsUrl) {
    actions.push({
      key: 'docs',
      label: t('Open Docs', 'Abrir Docs'),
      href: service.docsUrl,
      icon: 'file',
      external: true,
    });
  }
  if (service.logsUrl) {
    actions.push({
      key: 'logs',
      label: t('Open Logs', 'Abrir Logs'),
      href: service.logsUrl,
      icon: 'terminal',
      external: true,
    });
  }
  if (service.metricsUrl) {
    actions.push({
      key: 'metrics',
      label: t('Open Metrics', 'Abrir Métricas'),
      href: service.metricsUrl,
      icon: 'layers',
      external: true,
    });
  }
  if (service.alertsUrl) {
    actions.push({
      key: 'alerts',
      label: t('Open Alerts', 'Abrir Alertas'),
      href: service.alertsUrl,
      icon: 'bell',
      external: true,
    });
  }
  const vscode = vscodeHref(service.localPath);
  if (vscode) {
    actions.push({
      key: 'vscode',
      label: t('Open in VS Code', 'Abrir en VS Code'),
      href: vscode,
      icon: 'vscode',
    });
  }
  if (actions.length === 0) return null;
  return (
    <span className="xjt-service-actions" onClick={(event) => event.stopPropagation()}>
      {actions.map((action) => (
        <a
          key={action.key}
          className={`xjt-service-btn is-${action.key}`}
          href={action.href}
          {...(action.external ? { target: '_blank', rel: 'noreferrer' } : {})}
          title={action.label}
          aria-label={action.label}
        >
          <Icon name={action.icon} width={13} height={13} />
        </a>
      ))}
    </span>
  );
}

function buildServiceRows(
  services: ServiceCatalogItem[],
  t: I18nContextValue['t'],
): TableRow[] {
  return services.map((service) => {
    const updatedAt = timestampOf(service.updatedAt);
    const tags = service.tags ?? [];
    const tokens: DetailToken[] = tags.map((tag) => ({
      text: `#${tag}`,
      title: tag,
    }));
    return {
      id: `service:${service.id}`,
      kind: 'service',
      kindLabel: t('Service', 'Servicio'),
      source: 'service',
      sourceLabel: t('Service catalog', 'Catálogo de servicios'),
      displayId: service.name,
      identifier: service.name,
      title: service.description || '',
      subtitle: service.environment || '',
      subtitleIcon: service.environment ? 'server' : undefined,
      status: '',
      statusTone: 'neutral',
      context: '',
      details: [
        service.name,
        service.description,
        service.environment,
        service.owner,
        service.repoUrl,
        service.localPath,
        ...tags,
      ]
        .filter(Boolean)
        .join(' '),
      detailTokens: tokens,
      owner: service.owner || '—',
      ownerTitle: service.owner
        ? t('Owner: {name}', 'Owner: {name}', { name: service.owner })
        : '',
      updatedAt,
      updatedLabel: ageFromTimestamp(updatedAt),
      updatedFull: updatedAt ? new Date(updatedAt).toLocaleString() : '—',
      url: `/services?id=${service.id}`,
      service,
    };
  });
}

function RowDetails({ row }: { row: TableRow }) {
  return (
    <span className="xjt-details" title={row.details}>
      {row.detailTokens.map((token, index) => {
        const className = `xjt-detail-token${token.tone ? ` tone-${token.tone}` : ''}${
          token.href && !token.tone ? ' is-plain-link' : ''
        }`;
        const content = (
          <>
            {token.tone && token.tone !== 'neutral' && (
              <span className="xjt-detail-dot" aria-hidden="true" />
            )}
            {token.icon && <Icon name={token.icon} width={10} height={10} />}
            <span>{token.text}</span>
          </>
        );
        return token.href ? (
          <a
            key={`${token.href}-${index}`}
            className={`${className} is-link`}
            href={token.href}
            target="_blank"
            rel="noreferrer"
            title={token.title ?? token.text}
            onClick={(event) => event.stopPropagation()}
          >
            {content}
          </a>
        ) : (
          <span
            key={`${token.text}-${index}`}
            className={className}
            title={token.title ?? token.text}
          >
            {content}
          </span>
        );
      })}
    </span>
  );
}

function uniqueMessages(messages: (string | undefined | null)[]): string[] {
  return [...new Set(messages.filter((message): message is string => Boolean(message?.trim())))];
}

export default function Table() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { accountId: jiraAccountId } = useIntegrationAccounts('jira', 'xj-jira-account');
  const { accountId: githubAccountId } = useIntegrationAccounts(
    'github',
    'xj-github-account',
  );
  const [jiraOverview, setJiraOverview] = useState<JiraOverview | null>(null);
  const [githubOverview, setGithubOverview] = useState<GithubOverview | null>(null);
  const [authKeys, setAuthKeys] = useState<AuthenticatorKey[]>([]);
  const [sqlQueries, setSqlQueries] = useState<SavedSqlQuery[]>([]);
  const [sqlFolders, setSqlFolders] = useState<SqlQueryFolder[]>([]);
  const [dbConnections, setDbConnections] = useState<DbConnection[]>([]);
  const [services, setServices] = useState<ServiceCatalogItem[]>([]);
  const [expandedSqlIds, setExpandedSqlIds] = useState<Set<number>>(new Set());
  const [sqlRuns, setSqlRuns] = useState<Record<number, SqlRunState>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [totpCodes, setTotpCodes] = useState<Record<number, string>>({});
  const [totpErrors, setTotpErrors] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [selectedKinds, setSelectedKinds] = useState<Set<RowKind>>(
    readSelectedKinds,
  );
  const [pinnedRowIds, setPinnedRowIds] = useState<string[]>(readPinnedRowIds);
  const [draggedPinnedId, setDraggedPinnedId] = useState<string | null>(null);
  const [pinnedDragOverId, setPinnedDragOverId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const allKindsRef = useRef<HTMLInputElement>(null);

  const load = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const [
          jiraResult,
          githubResult,
          authResult,
          queriesResult,
          foldersResult,
          connectionsResult,
          servicesResult,
        ] = await Promise.allSettled([
          api.jira.overview(jiraAccountId ?? undefined),
          api.github.overview(githubAccountId ?? undefined),
          api.authenticator.keys.list(),
          api.sql.queries.list(),
          api.sql.folders.list(),
          api.settings.connections.list(),
          api.services.list(),
        ]);
        if (jiraResult.status === 'fulfilled') {
          setJiraOverview(jiraResult.value);
        }
        if (githubResult.status === 'fulfilled') {
          setGithubOverview(githubResult.value);
        }
        if (authResult.status === 'fulfilled') {
          setAuthKeys(authResult.value);
        }
        if (foldersResult.status === 'fulfilled') {
          setSqlFolders(foldersResult.value);
        }
        if (connectionsResult.status === 'fulfilled') {
          setDbConnections(connectionsResult.value);
        }
        if (servicesResult.status === 'fulfilled') {
          setServices(servicesResult.value);
        }
        if (queriesResult.status === 'fulfilled') {
          const details = await Promise.allSettled(
            queriesResult.value.map((query) => api.sql.queries.get(query.id)),
          );
          setSqlQueries(
            queriesResult.value.map((summary, index) => {
              const detail = details[index];
              return detail?.status === 'fulfilled'
                ? detail.value
                : { ...summary, query: '', createdAt: '' };
            }),
          );
        }
        const nextWarnings: string[] = [];
        if (jiraResult.status === 'fulfilled') {
          nextWarnings.push(
            ...uniqueMessages([
              jiraResult.value.errors.assigned,
              jiraResult.value.errors.reported,
            ]),
          );
        }
        if (githubResult.status === 'fulfilled') {
          nextWarnings.push(
            ...uniqueMessages([githubResult.value.errors.pullRequests]),
          );
        }
        const nextError = [
          jiraResult.status === 'rejected'
            ? `Jira: ${
                jiraResult.reason instanceof Error
                  ? jiraResult.reason.message
                  : String(jiraResult.reason)
              }`
            : '',
          githubResult.status === 'rejected'
            ? `GitHub: ${
                githubResult.reason instanceof Error
                  ? githubResult.reason.message
                  : String(githubResult.reason)
              }`
            : '',
          authResult.status === 'rejected'
            ? `Auth: ${
                authResult.reason instanceof Error
                  ? authResult.reason.message
                  : String(authResult.reason)
              }`
            : '',
          queriesResult.status === 'rejected'
            ? `SQL: ${
                queriesResult.reason instanceof Error
                  ? queriesResult.reason.message
                  : String(queriesResult.reason)
              }`
            : '',
          servicesResult.status === 'rejected'
            ? `Services: ${
                servicesResult.reason instanceof Error
                  ? servicesResult.reason.message
                  : String(servicesResult.reason)
              }`
            : '',
        ]
          .filter(Boolean)
          .join(' · ');
        setError(nextError || null);
        setWarnings(uniqueMessages(nextWarnings));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [jiraAccountId, githubAccountId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) void load(true);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let alive = true;
    if (authKeys.length === 0) {
      setTotpCodes({});
      setTotpErrors({});
      return;
    }
    const run = async () => {
      const nextCodes: Record<number, string> = {};
      const nextErrors: Record<number, string> = {};
      await Promise.all(
        authKeys.map(async (key) => {
          try {
            nextCodes[key.id] = await generateTotp(key, nowMs);
          } catch (err) {
            nextErrors[key.id] =
              err instanceof Error ? err.message : String(err);
          }
        }),
      );
      if (!alive) return;
      setTotpCodes(nextCodes);
      setTotpErrors(nextErrors);
    };
    void run();
    return () => {
      alive = false;
    };
  }, [authKeys, nowMs]);

  const jiraRows = useMemo(() => buildJiraRows(jiraOverview, t), [jiraOverview, t]);
  const prRows = useMemo(() => buildPrRows(githubOverview, t), [githubOverview, t]);
  const authRows = useMemo(() => buildAuthRows(authKeys, t), [authKeys, t]);
  const sqlRows = useMemo(
    () => buildSqlRows(sqlQueries, sqlFolders, dbConnections, t),
    [sqlQueries, sqlFolders, dbConnections, t],
  );
  const serviceRows = useMemo(
    () => buildServiceRows(services, t),
    [services, t],
  );

  const allRows = useMemo(
    () => [...jiraRows, ...prRows, ...authRows, ...sqlRows, ...serviceRows],
    [jiraRows, prRows, authRows, sqlRows, serviceRows],
  );

  const counts = useMemo(
    () => ({
      all: allRows.length,
      jira: jiraRows.length,
      pr: prRows.length,
      auth: authRows.length,
      sql: sqlRows.length,
      service: serviceRows.length,
    }),
    [
      allRows.length,
      jiraRows.length,
      prRows.length,
      authRows.length,
      sqlRows.length,
      serviceRows.length,
    ],
  );

  const filteredRows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return allRows.filter((row) => {
      if (!selectedKinds.has(row.kind)) return false;
      if (!needle) return true;
      return [
        row.title,
        row.identifier,
        row.displayId,
        row.kindLabel,
        row.sourceLabel,
        row.status,
        row.context,
        row.details,
        row.owner,
        row.subtitle,
      ]
        .join(' ')
        .toLowerCase()
        .includes(needle);
    });
  }, [allRows, selectedKinds, search]);

  const pinnedRowSet = useMemo(() => new Set(pinnedRowIds), [pinnedRowIds]);

  useEffect(() => {
    try {
      localStorage.setItem(TABLE_PINNED_KEY, JSON.stringify(pinnedRowIds));
    } catch {
      // ignore storage failures
    }
  }, [pinnedRowIds]);

  const sortedRows = useMemo(() => {
    const pinIndex = new Map(pinnedRowIds.map((id, index) => [id, index]));
    return [...filteredRows].sort((a, b) => {
      const aPin = pinIndex.get(a.id);
      const bPin = pinIndex.get(b.id);
      if (aPin !== undefined && bPin !== undefined) return aPin - bPin;
      if (aPin !== undefined) return -1;
      if (bPin !== undefined) return 1;
      const diff = b.updatedAt - a.updatedAt;
      return diff !== 0 ? diff : a.title.localeCompare(b.title);
    });
  }, [filteredRows, pinnedRowIds]);

  const togglePin = (rowId: string) => {
    setPinnedRowIds((current) =>
      current.includes(rowId)
        ? current.filter((id) => id !== rowId)
        : [...current, rowId],
    );
  };

  const reorderPinnedRows = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    setPinnedRowIds((current) => {
      if (!current.includes(sourceId) || !current.includes(targetId)) return current;
      const sourceIndex = current.indexOf(sourceId);
      const targetIndexBefore = current.indexOf(targetId);
      const next = current.filter((id) => id !== sourceId);
      const targetIndex = next.indexOf(targetId);
      const insertIndex =
        sourceIndex < targetIndexBefore ? targetIndex + 1 : targetIndex;
      next.splice(insertIndex, 0, sourceId);
      return next;
    });
  };

  useSetViewContext({
    page: 'Table',
    route: '/table',
    summary: 'Experimental',
    details: {
      Jira: String(counts.jira),
      PRs: String(counts.pr),
      Auth: String(counts.auth),
      SQL: String(counts.sql),
      Services: String(counts.service),
      Search: search.trim() || undefined,
    },
  });

  const toggleKind = (kind: RowKind) => {
    setSelectedKinds((current) => {
      const next = new Set(current);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  };

  const toggleAllKinds = () => {
    setSelectedKinds((current) =>
      current.size === ALL_ROW_KINDS.length
        ? new Set()
        : new Set(ALL_ROW_KINDS),
    );
  };

  useEffect(() => {
    if (allKindsRef.current) {
      allKindsRef.current.indeterminate =
        selectedKinds.size > 0 && selectedKinds.size < ALL_ROW_KINDS.length;
    }
    try {
      localStorage.setItem(
        TABLE_SOURCES_KEY,
        JSON.stringify(ALL_ROW_KINDS.filter((kind) => selectedKinds.has(kind))),
      );
    } catch {
      // ignore storage failures
    }
  }, [selectedKinds]);

  const toggleSqlRow = useCallback((query: SavedSqlQuery) => {
    setExpandedSqlIds((current) => {
      const next = new Set(current);
      if (next.has(query.id)) next.delete(query.id);
      else next.add(query.id);
      return next;
    });
  }, []);

  const runSqlQuery = useCallback(
    async (query: SavedSqlQuery) => {
      if (sqlRuns[query.id]?.running) return;
      setSqlRuns((current) => ({
        ...current,
        [query.id]: { ...current[query.id], running: true, error: undefined },
      }));
      try {
        if (
          query.connectionKey !== 'config' &&
          !/^\d+$/.test(query.connectionKey)
        ) {
          throw new Error(
            t('Connection no longer exists', 'La conexión ya no existe'),
          );
        }
        const result =
          query.connectionKey === 'config'
            ? await api.sql.query(query.query, 100)
            : await api.sql.connectionQuery(
                Number(query.connectionKey),
                query.query,
                100,
              );
        setSqlRuns((current) => ({
          ...current,
          [query.id]: { running: false, result },
        }));
      } catch (err) {
        setSqlRuns((current) => ({
          ...current,
          [query.id]: {
            running: false,
            error:
              err instanceof Error
                ? err.message
                : t('Could not run the query', 'No se pudo ejecutar la consulta'),
          },
        }));
      }
    },
    [sqlRuns, t],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          target.isContentEditable
        ) {
          return;
        }
      }
      event.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key !== 'Enter') return;
      const expanded = [...expandedSqlIds];
      let query: SavedSqlQuery | undefined;
      if (focusedId?.startsWith('sql:')) {
        const focusedSqlId = Number(focusedId.slice(4));
        query = sqlQueries.find((item) => item.id === focusedSqlId);
      }
      if (!query && expanded.length > 0) {
        const lastExpandedId = expanded[expanded.length - 1];
        query = sqlQueries.find((item) => item.id === lastExpandedId);
      }
      if (!query) return;
      event.preventDefault();
      event.stopPropagation();
      if (!expandedSqlIds.has(query.id)) {
        setExpandedSqlIds((current) => {
          if (current.has(query.id)) return current;
          const next = new Set(current);
          next.add(query.id);
          return next;
        });
      }
      void runSqlQuery(query);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expandedSqlIds, focusedId, sqlQueries, runSqlQuery]);

  const openRow = useCallback(
    (row: TableRow) => {
      if (row.kind === 'auth') return;
      if (row.kind === 'sql') {
        if (row.sqlQuery) toggleSqlRow(row.sqlQuery);
        return;
      }
      if (row.kind === 'service') {
        navigate(row.url);
        return;
      }
      if (row.kind === 'jira') {
        navigate(`/jira?issue=${encodeURIComponent(row.identifier)}`);
        return;
      }
      if (row.pullRequest) {
        storeReview(row.pullRequest);
        navigate('/github');
      }
    },
    [navigate, toggleSqlRow],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          target.isContentEditable
        ) {
          return;
        }
      }
      if (sortedRows.length === 0) return;
      if (event.key === 'Enter') {
        const row = focusedId
          ? sortedRows.find((item) => item.id === focusedId)
          : undefined;
        if (row) {
          event.preventDefault();
          openRow(row);
        }
        return;
      }
      event.preventDefault();
      const currentIndex = focusedId
        ? sortedRows.findIndex((item) => item.id === focusedId)
        : -1;
      const nextIndex =
        event.key === 'ArrowDown'
          ? currentIndex < 0
            ? 0
            : Math.min(sortedRows.length - 1, currentIndex + 1)
          : currentIndex < 0
            ? sortedRows.length - 1
            : Math.max(0, currentIndex - 1);
      const next = sortedRows[nextIndex];
      if (!next) return;
      setFocusedId(next.id);
      window.requestAnimationFrame(() => {
        const element = document.querySelector<HTMLElement>(
          `[data-row-id="${CSS.escape(next.id)}"]`,
        );
        element?.scrollIntoView({ block: 'nearest' });
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [focusedId, openRow, sortedRows]);

  const allKindsSelected = selectedKinds.size === ALL_ROW_KINDS.length;
  const hasFilters = Boolean(search.trim()) || !allKindsSelected;
  const rowCountLabel =
    sortedRows.length === 1
      ? t('1 row', '1 fila')
      : t('{count} rows', '{count} filas', { count: sortedRows.length });

  return (
    <div className="table-page xjt-page">
      <div className="xjt-card">
        <div className="xjt-toolbar">
          <div
            className="xjt-filters"
            role="group"
            aria-label={t('Table sources', 'Fuentes de la tabla')}
          >
            <label
              className="xjt-filter is-all"
              title={
                allKindsSelected
                  ? t('Deselect all', 'Deseleccionar todos')
                  : t('Select all', 'Seleccionar todos')
              }
            >
              <input
                ref={allKindsRef}
                type="checkbox"
                checked={allKindsSelected}
                onChange={toggleAllKinds}
                aria-label={t(
                  'Select or deselect all',
                  'Seleccionar o deseleccionar todos',
                )}
              />
              <span>{t('All', 'Todas')}</span>
              <span className="xjt-filter-count mono">{counts.all}</span>
            </label>
            <span className="xjt-filter-sep" aria-hidden="true" />
            {(
              [
                ['jira', 'Jira', counts.jira],
                ['pr', t('PRs', 'PRs'), counts.pr],
                ['auth', t('Google Auth', 'Google Auth'), counts.auth],
                ['sql', t('Queries', 'Consultas'), counts.sql],
                ['service', t('Services', 'Servicios'), counts.service],
              ] as const
            ).map(([id, label, count]) => (
              <label
                key={id}
                className={`xjt-filter${selectedKinds.has(id) ? ' is-selected' : ''}`}
              >
                <input
                  type="checkbox"
                  checked={selectedKinds.has(id)}
                  onChange={() => toggleKind(id)}
                />
                <span>{label}</span>
                <span className="xjt-filter-count mono">{count}</span>
              </label>
            ))}
          </div>

          <div className="xjt-toolbar-right">
            <div className="xjt-search">
              <Icon name="search" width={12} height={12} />
              <input
                ref={searchRef}
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t(
                  'Filter by title, key, status, repo, owner…',
                  'Filtrar por título, key, estado, repo, owner…',
                )}
                aria-label={t('Filter table', 'Filtrar tabla')}
                aria-keyshortcuts="/"
                title={t('Press / to search', 'Presioná / para buscar')}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    if (search) setSearch('');
                    else event.currentTarget.blur();
                  }
                }}
              />
              {search && (
                <button
                  type="button"
                  className="xjt-search-clear"
                  onClick={() => setSearch('')}
                  aria-label={t('Clear filter', 'Limpiar filtro')}
                >
                  <Icon name="x" width={10} height={10} />
                </button>
              )}
            </div>
            <span className="xjt-row-count mono">{rowCountLabel}</span>
            <button
              type="button"
              className="xjt-refresh-btn"
              onClick={() => void load(true)}
              disabled={loading || refreshing}
              title={t('Refresh table', 'Actualizar tabla')}
              aria-label={t('Refresh table', 'Actualizar tabla')}
            >
              <Icon
                name="refresh"
                width={13}
                height={13}
                className={refreshing || loading ? 'sql-spin' : undefined}
              />
            </button>
          </div>
        </div>

        {error && (
          <div className="alert alert-tight xjt-alert">
            <Icon name="alert-triangle" width={13} height={13} />
            <span>{error}</span>
          </div>
        )}
        {warnings.length > 0 && (
          <div className="alert alert-tight xjt-alert">
            <Icon name="alert-triangle" width={13} height={13} />
            <span>{warnings.join(' · ')}</span>
          </div>
        )}

        {loading && allRows.length === 0 ? (
          <div className="xjt-loading">
            <Skeleton lines={8} height={28} />
          </div>
        ) : sortedRows.length === 0 ? (
          <div className="xjt-empty">
            <EmptyState
              icon="table"
              title={
                hasFilters
                  ? t('No rows match the current filters', 'Ninguna fila coincide con los filtros')
                  : t('No rows yet', 'Todavía no hay filas')
              }
              description={
                hasFilters
                  ? t(
                      'Try clearing the search or selecting all sources.',
                      'Probá limpiar la búsqueda o seleccionar todas las fuentes.',
                    )
                  : t(
                      'Configure Jira or GitHub accounts, or import authenticator keys, to see them here.',
                      'Configurá cuentas de Jira o GitHub, o importá keys del autenticador, para verlas acá.',
                    )
              }
              action={
                hasFilters ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setSearch('');
                      setSelectedKinds(new Set(ALL_ROW_KINDS));
                    }}
                  >
                    {t('Reset filters', 'Restablecer filtros')}
                  </button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="xjt-list-wrap">
            <div className="xjt-list" role="list">
              {sortedRows.map((row) => {
                const authKey = row.authKey;
                const isAuth = row.kind === 'auth' && Boolean(authKey);
                const period = authKey?.period || 30;
                const remaining = Math.max(
                  1,
                  period - (Math.floor(nowMs / 1000) % period),
                );
                const sqlExpanded =
                  row.kind === 'sql' && row.sqlQuery
                    ? expandedSqlIds.has(row.sqlQuery.id)
                    : false;
                const isPinned = pinnedRowSet.has(row.id);
                const rowClass = `xjt-row is-${row.kind}${isAuth ? ' is-static' : ''}${sqlExpanded ? ' is-expanded' : ''}${isPinned ? ' is-pinned' : ''}${draggedPinnedId === row.id ? ' is-dragging' : ''}${pinnedDragOverId === row.id && draggedPinnedId !== row.id ? ' is-drag-over' : ''}${focusedId === row.id ? ' is-focused' : ''}`;
                const identity =
                  row.kind === 'auth' || row.kind === 'sql'
                    ? row.title
                    : row.displayId;
                const identityTitle =
                  row.kind === 'auth'
                    ? row.identifier
                    : row.kind === 'sql'
                      ? row.title
                      : row.identifier;
                const subject =
                  row.kind === 'sql'
                    ? row.detailTokens[0]?.text ?? row.title
                    : row.title;

                return (
                  <Fragment key={row.id}>
                    <div
                      role="listitem"
                      data-row-id={row.id}
                      className={rowClass}
                      draggable={isPinned}
                      onMouseEnter={() => setFocusedId(row.id)}
                      onMouseLeave={() =>
                        setFocusedId((current) =>
                          current === row.id ? null : current,
                        )
                      }
                      onDragStart={(event) => {
                        if (!isPinned) return;
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData('text/plain', row.id);
                        setDraggedPinnedId(row.id);
                        setPinnedDragOverId(null);
                      }}
                      onDragOver={(event) => {
                        if (!isPinned || !draggedPinnedId || draggedPinnedId === row.id) {
                          return;
                        }
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'move';
                        setPinnedDragOverId(row.id);
                      }}
                      onDragLeave={() => {
                        if (isPinned) {
                          setPinnedDragOverId((current) =>
                            current === row.id ? null : current,
                          );
                        }
                      }}
                      onDrop={(event) => {
                        if (!isPinned) return;
                        event.preventDefault();
                        if (draggedPinnedId && draggedPinnedId !== row.id) {
                          reorderPinnedRows(draggedPinnedId, row.id);
                        }
                        setDraggedPinnedId(null);
                        setPinnedDragOverId(null);
                      }}
                      onDragEnd={() => {
                        setDraggedPinnedId(null);
                        setPinnedDragOverId(null);
                      }}
                      onClick={() => openRow(row)}
                    >
                    <span className="xjt-cell xjt-cell-type">
                      <SourceIcon source={row.source} label={row.sourceLabel} />
                    </span>
                    <span
                      className="xjt-cell xjt-cell-from"
                      title={identityTitle || undefined}
                    >
                      <span className={identity && identity !== '—' ? 'xjt-from-text' : 'xjt-from-empty'}>
                        {identity}
                      </span>
                    </span>
                    <span className="xjt-cell xjt-cell-subject">
                      {isAuth && authKey ? (
                        <>
                          <TotpCodeCell
                            account={authKey}
                            code={totpCodes[authKey.id] ?? ''}
                            error={totpErrors[authKey.id]}
                          />
                          <AuthCountdownSpinner
                            remaining={remaining}
                            period={period}
                          />
                          <button
                            type="button"
                            className={`xjt-pin-btn${isPinned ? ' is-pinned' : ''}`}
                            aria-pressed={isPinned}
                            title={isPinned ? t('Unpin row', 'Desanclar fila') : t('Pin row', 'Anclar fila')}
                            aria-label={isPinned ? t('Unpin row', 'Desanclar fila') : t('Pin row', 'Anclar fila')}
                            onClick={(event) => {
                              event.stopPropagation();
                              togglePin(row.id);
                            }}
                          >
                            <Icon name="pin" width={12} height={12} />
                          </button>
                          <span
                            className="xjt-updated-cell mono"
                            title={row.updatedFull}
                          >
                            {row.updatedLabel}
                          </span>
                        </>
                      ) : (
                        <>
                          {subject && (
                            <button
                              type="button"
                              className="xjt-subject-btn"
                              title={
                                row.kind === 'sql'
                                  ? row.detailTokens[0]?.title ?? row.details
                                  : `${row.identifier} · ${row.title}`
                              }
                              onClick={(event) => {
                                event.stopPropagation();
                                openRow(row);
                              }}
                            >
                              <span
                                className={`xjt-subject-title${
                                  row.kind === 'sql' ? ' is-mono' : ''
                                }`}
                              >
                                {subject}
                              </span>
                            </button>
                          )}
                          {row.kind === 'sql' ? (
                            <button
                              type="button"
                              className="xjt-open-link"
                              onClick={(event) => {
                                event.stopPropagation();
                                openRow(row);
                              }}
                              title={
                                sqlExpanded
                                  ? t('Collapse query', 'Contraer consulta')
                                  : t(
                                      'Expand and run query',
                                      'Expandir y ejecutar consulta',
                                    )
                              }
                              aria-label={
                                sqlExpanded
                                  ? t('Collapse query', 'Contraer consulta')
                                  : t(
                                      'Expand and run query',
                                      'Expandir y ejecutar consulta',
                                    )
                              }
                            >
                              <Icon name="chevron-right" width={12} height={12} />
                            </button>
                          ) : row.kind === 'service' && row.service ? (
                            <>
                              <ServiceActions service={row.service} />
                              <button
                                type="button"
                                className="xjt-open-link"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  openRow(row);
                                }}
                                title={t('Open in Services', 'Abrir en Servicios')}
                                aria-label={t('Open in Services', 'Abrir en Servicios')}
                              >
                                <Icon name="chevron-right" width={12} height={12} />
                              </button>
                            </>
                          ) : (
                            row.url &&
                            !isAuth && (
                              <a
                                className="xjt-open-link"
                                href={row.url}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(event) => event.stopPropagation()}
                                title={
                                  row.source === 'jira'
                                    ? t('Open in Jira', 'Abrir en Jira')
                                    : row.source === 'gitlab'
                                      ? t('Open in GitLab', 'Abrir en GitLab')
                                      : t('Open in GitHub', 'Abrir en GitHub')
                                }
                                aria-label={
                                  row.source === 'jira'
                                    ? t('Open in Jira', 'Abrir en Jira')
                                    : row.source === 'gitlab'
                                      ? t('Open in GitLab', 'Abrir en GitLab')
                                      : t('Open in GitHub', 'Abrir en GitHub')
                                }
                              >
                                <Icon name="external" width={12} height={12} />
                              </a>
                            )
                          )}
                          {row.status && (
                            <span className={`xjt-status-pill tone-${row.statusTone}`}>
                              <span className="xjt-status-dot" />
                              <span className="xjt-status-text">{row.status}</span>
                            </span>
                          )}
                          <span className="xjt-snippet">
                            {row.kind === 'sql' ? (
                              <>
                                <span className="xjt-snippet-context" title={row.context}>
                                  {row.context}
                                </span>
                                {row.subtitle && (
                                  <>
                                    <span className="xjt-snippet-sep" aria-hidden="true">·</span>
                                    <span className="xjt-snippet-sub" title={row.subtitle}>
                                      {row.subtitleIcon && (
                                        <Icon name={row.subtitleIcon} width={10} height={10} />
                                      )}
                                      <span>{row.subtitle}</span>
                                    </span>
                                  </>
                                )}
                              </>
                            ) : (
                              <>
                                {row.subtitle && (
                                  <span className="xjt-snippet-sub" title={row.subtitle}>
                                    {row.subtitleIcon && (
                                      <Icon name={row.subtitleIcon} width={10} height={10} />
                                    )}
                                    <span>{row.subtitle}</span>
                                  </span>
                                )}
                                {row.owner !== '—' && (
                                  <>
                                    <span className="xjt-snippet-sep" aria-hidden="true">·</span>
                                    <span className="xjt-snippet-owner" title={row.ownerTitle}>
                                      {row.owner}
                                    </span>
                                  </>
                                )}
                                {row.context && (
                                  <>
                                    <span className="xjt-snippet-sep" aria-hidden="true">·</span>
                                    <span
                                      className="xjt-snippet-context"
                                      title={row.context}
                                    >
                                      {row.context}
                                    </span>
                                  </>
                                )}
                                {row.detailTokens.length > 0 && (
                                  <>
                                    <span className="xjt-snippet-sep" aria-hidden="true">·</span>
                                    <RowDetails row={row} />
                                  </>
                                )}
                              </>
                            )}
                          </span>
                          <button
                            type="button"
                            className={`xjt-pin-btn${isPinned ? ' is-pinned' : ''}`}
                            aria-pressed={isPinned}
                            title={isPinned ? t('Unpin row', 'Desanclar fila') : t('Pin row', 'Anclar fila')}
                            aria-label={isPinned ? t('Unpin row', 'Desanclar fila') : t('Pin row', 'Anclar fila')}
                            onClick={(event) => {
                              event.stopPropagation();
                              togglePin(row.id);
                            }}
                          >
                            <Icon name="pin" width={12} height={12} />
                          </button>
                          <span
                            className="xjt-updated-cell mono"
                            title={row.updatedFull}
                          >
                            {row.updatedLabel}
                          </span>
                        </>
                      )}
                    </span>
                  </div>
                  {sqlExpanded && row.sqlQuery && (
                    <SqlQueryPanel
                      query={row.sqlQuery}
                      state={sqlRuns[row.sqlQuery.id]}
                      onRun={() => void runSqlQuery(row.sqlQuery!)}
                    />
                  )}
                </Fragment>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
