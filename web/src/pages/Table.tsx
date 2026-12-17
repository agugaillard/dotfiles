import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useIntegrationAccounts } from '../accounts';
import { EmptyState, Skeleton } from '../components';
import { Icon, type IconName } from '../icons';
import {
  api,
  formatAge,
  type GithubOverview,
  type GithubPullRequest,
  type JiraIssue,
  type JiraOverview,
} from '../lib/api';
import { useI18n, type I18nContextValue } from '../lib/i18n';
import { useSetViewContext } from '../lib/viewContext';
import { storeReview } from './Github';

type RowKind = 'jira' | 'pr';
type KindFilter = 'all' | RowKind;
type Tone = 'accent' | 'ok' | 'warn' | 'bad' | 'neutral';
type SortKey = 'type' | 'item' | 'status' | 'context' | 'details' | 'owner' | 'updated';

type TableRow = {
  id: string;
  kind: RowKind;
  kindLabel: string;
  kindIcon: IconName;
  identifier: string;
  title: string;
  subtitle: string;
  status: string;
  statusTone: Tone;
  context: string;
  details: string;
  owner: string;
  updatedAt: number;
  updatedLabel: string;
  updatedFull: string;
  url: string;
  issue?: JiraIssue;
  pullRequest?: GithubPullRequest;
};

const SORT_DEFAULT_DIR: Record<SortKey, 'asc' | 'desc'> = {
  type: 'asc',
  item: 'asc',
  status: 'asc',
  context: 'asc',
  details: 'asc',
  owner: 'asc',
  updated: 'desc',
};

function ageFromTimestamp(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '—';
  return formatAge(Math.max(0, Math.round((Date.now() - timestamp) / 1000)));
}

function timestampOf(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function jiraStatusTone(issue: JiraIssue): Tone {
  const category = issue.statusCategory.toLowerCase();
  if (category === 'done') return 'ok';
  if (category === 'indeterminate') return 'accent';
  return 'neutral';
}

function isHighPriority(priority: string): boolean {
  const value = priority.trim().toLowerCase();
  return ['highest', 'high', 'critical', 'blocker', 'urgent'].includes(value);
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

function prChecksLabel(checks: string | null, t: I18nContextValue['t']): string {
  if (!checks) return t('No checks', 'Sin checks');
  const value = checks.toUpperCase();
  if (value === 'SUCCESS') return t('Checks passed', 'Checks OK');
  if (value === 'FAILURE' || value === 'ERROR') return t('Checks failed', 'Checks fallaron');
  if (value === 'PENDING' || value === 'EXPECTED') return t('Checks pending', 'Checks pendientes');
  return checks;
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
  for (const { issue, assigned, reported } of byKey.values()) {
    const updatedAt = timestampOf(issue.updated);
    const role =
      assigned && reported
        ? t('Assigned + reported', 'Asignado + reportado')
        : assigned
          ? t('Assigned', 'Asignado')
          : t('Reported', 'Reportado');
    const owner = assigned
      ? issue.assignee && issue.assignee !== '—'
        ? issue.assignee
        : t('Unassigned', 'Sin asignar')
      : issue.reporter && issue.reporter !== '—'
        ? issue.reporter
        : '—';
    rows.push({
      id: `jira:${issue.key}`,
      kind: 'jira',
      kindLabel: 'Jira',
      kindIcon: 'jira',
      identifier: issue.key,
      title: issue.summary,
      subtitle: role,
      status: issue.status,
      statusTone: jiraStatusTone(issue),
      context: issue.project,
      details: isHighPriority(issue.priority)
        ? `${issue.type} · ${issue.priority}`
        : `${issue.type} · ${issue.priority}`,
      owner,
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
    const details = [
      prReviewLabel(pr.reviewDecision, t),
      prChecksLabel(pr.checks, t),
    ].join(' · ');
    return {
      id: `pr:${pr.repo}#${pr.number}`,
      kind: 'pr',
      kindLabel: 'PR',
      kindIcon: 'git',
      identifier: `${pr.repo}#${pr.number}`,
      title: pr.title,
      subtitle: pr.headRefName ? pr.headRefName : pr.isDraft ? t('Draft', 'Draft') : '',
      status: status.label,
      statusTone: status.tone,
      context: pr.repo,
      details,
      owner: pr.author || '—',
      updatedAt,
      updatedLabel: ageFromTimestamp(updatedAt),
      updatedFull: updatedAt ? new Date(updatedAt).toLocaleString() : '—',
      url: pr.url,
      pullRequest: pr,
    };
  });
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
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('updated');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const load = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const [jiraResult, githubResult] = await Promise.allSettled([
          api.jira.overview(jiraAccountId ?? undefined),
          api.github.overview(githubAccountId ?? undefined),
        ]);
        if (jiraResult.status === 'fulfilled') {
          setJiraOverview(jiraResult.value);
        }
        if (githubResult.status === 'fulfilled') {
          setGithubOverview(githubResult.value);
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
        ]
          .filter(Boolean)
          .join(' · ');
        setError(nextError || null);
        setWarnings(uniqueMessages(nextWarnings));
        setLastUpdated(new Date());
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

  const jiraRows = useMemo(() => buildJiraRows(jiraOverview, t), [jiraOverview, t]);
  const prRows = useMemo(() => buildPrRows(githubOverview, t), [githubOverview, t]);

  const allRows = useMemo(() => [...jiraRows, ...prRows], [jiraRows, prRows]);

  const counts = useMemo(
    () => ({
      all: allRows.length,
      jira: jiraRows.length,
      pr: prRows.length,
    }),
    [allRows.length, jiraRows.length, prRows.length],
  );

  const filteredRows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return allRows.filter((row) => {
      if (kindFilter !== 'all' && row.kind !== kindFilter) return false;
      if (!needle) return true;
      return `${row.title} ${row.identifier} ${row.kindLabel} ${row.status} ${row.context} ${row.details} ${row.owner} ${row.subtitle}`
        .toLowerCase()
        .includes(needle);
    });
  }, [allRows, kindFilter, search]);

  const sortedRows = useMemo(() => {
    const factor = sortDir === 'asc' ? 1 : -1;
    return [...filteredRows].sort((a, b) => {
      if (sortKey === 'updated') {
        const diff = (a.updatedAt - b.updatedAt) * factor;
        return diff !== 0 ? diff : a.title.localeCompare(b.title);
      }
      const valueOf = (row: TableRow) => {
        if (sortKey === 'type') return row.kindLabel;
        if (sortKey === 'item') return `${row.title} ${row.identifier}`;
        return String(row[sortKey]);
      };
      const left = valueOf(a).toLowerCase();
      const right = valueOf(b).toLowerCase();
      const diff = left.localeCompare(right, undefined, {
        numeric: true,
        sensitivity: 'base',
      });
      return diff !== 0 ? diff * factor : b.updatedAt - a.updatedAt;
    });
  }, [filteredRows, sortDir, sortKey]);

  useSetViewContext({
    page: 'Table',
    route: '/table',
    summary: 'Experimental',
    details: {
      Jira: String(counts.jira),
      PRs: String(counts.pr),
      Search: search.trim() || undefined,
      Sort: `${sortKey} ${sortDir}`,
    },
  });

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((current) => (current === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSortKey(key);
    setSortDir(SORT_DEFAULT_DIR[key]);
  };

  const openRow = useCallback(
    (row: TableRow) => {
      if (row.kind === 'jira') {
        navigate(`/jira?issue=${encodeURIComponent(row.identifier)}`);
        return;
      }
      if (row.pullRequest) {
        storeReview(row.pullRequest);
        navigate('/github');
      }
    },
    [navigate],
  );

  const sortHeader = (key: SortKey, label: string) => {
    const active = sortKey === key;
    return (
      <button
        type="button"
        className={`xjt-th-btn${active ? ' is-active' : ''}`}
        onClick={() => toggleSort(key)}
        title={t('Sort by {column}', 'Ordenar por {column}', { column: label })}
      >
        <span>{label}</span>
        <Icon
          name={active && sortDir === 'asc' ? 'chevron-up' : 'chevron-down'}
          width={11}
          height={11}
          className={active ? 'xjt-sort-icon is-active' : 'xjt-sort-icon'}
        />
      </button>
    );
  };

  return (
    <div className="table-page xjt-page">
      <header className="xjt-header">
        <div className="xjt-heading">
          <div className="xjt-title-row">
            <h1>{t('Table', 'Table')}</h1>
            <span className="sv-pill is-warn">{t('Experimental', 'Experimental')}</span>
          </div>
          <p>
            {t(
              'Everything in xj in one table. Starting with Jira issues and GitHub pull requests.',
              'Todo xj en una sola tabla. Empezando por issues de Jira y pull requests de GitHub.',
            )}
          </p>
        </div>
        <div className="xjt-header-meta">
          {lastUpdated && (
            <span className="xjt-updated mono">
              {t('Updated', 'Actualizado')} {ageFromTimestamp(lastUpdated.getTime())}
            </span>
          )}
          <button
            type="button"
            className="btn btn-sm sql-tool-btn"
            onClick={() => void load(true)}
            disabled={loading || refreshing}
            title={t('Refresh table', 'Actualizar tabla')}
          >
            <Icon
              name="refresh"
              width={13}
              height={13}
              className={refreshing || loading ? 'sql-spin' : undefined}
            />
            <span>{t('Refresh', 'Actualizar')}</span>
          </button>
        </div>
      </header>

      <div className="xjt-toolbar">
        <div className="xjt-tabs" role="tablist" aria-label={t('Table sources', 'Fuentes de la tabla')}>
          {(
            [
              ['all', t('All', 'Todas'), counts.all],
              ['jira', 'Jira', counts.jira],
              ['pr', t('PRs', 'PRs'), counts.pr],
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={kindFilter === id}
              className={`xjt-tab${kindFilter === id ? ' is-active' : ''}`}
              onClick={() => setKindFilter(id)}
            >
              <span>{label}</span>
              <span className="auto-pill-count mono">{count}</span>
            </button>
          ))}
        </div>

        <div className="xjt-toolbar-right">
          <div className="xjt-search">
            <Icon name="search" width={13} height={13} />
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
            />
            {search && (
              <button
                type="button"
                className="xjt-search-clear"
                onClick={() => setSearch('')}
                aria-label={t('Clear filter', 'Limpiar filtro')}
              >
                <Icon name="x" width={11} height={11} />
              </button>
            )}
          </div>
          <span className="xjt-row-count mono">
            {sortedRows.length === 1
              ? t('1 row', '1 fila')
              : t('{count} rows', '{count} filas', { count: sortedRows.length })}
          </span>
        </div>
      </div>

      {error && (
        <div className="alert alert-tight">
          <Icon name="alert-triangle" width={13} height={13} />
          <span>{error}</span>
        </div>
      )}
      {warnings.length > 0 && (
        <div className="alert alert-tight">
          <Icon name="alert-triangle" width={13} height={13} />
          <span>{warnings.join(' · ')}</span>
        </div>
      )}

      <div className="xjt-card">
        {loading && allRows.length === 0 ? (
          <div className="xjt-loading">
            <Skeleton lines={8} height={28} />
          </div>
        ) : sortedRows.length === 0 ? (
          <div className="xjt-empty">
            <EmptyState
              icon="table"
              title={
                search.trim() || kindFilter !== 'all'
                  ? t('No rows match the current filters', 'Ninguna fila coincide con los filtros')
                  : t('No Jira or PR rows yet', 'Todavía no hay filas de Jira ni PR')
              }
              description={
                search.trim() || kindFilter !== 'all'
                  ? t(
                      'Try clearing the search or switching to all sources.',
                      'Probá limpiar la búsqueda o volver a todas las fuentes.',
                    )
                  : t(
                      'Configure Jira or GitHub accounts in Settings to see issues and pull requests here.',
                      'Configurá cuentas de Jira o GitHub en Configuración para ver issues y pull requests acá.',
                    )
              }
              action={
                search.trim() || kindFilter !== 'all' ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setSearch('');
                      setKindFilter('all');
                    }}
                  >
                    {t('Reset filters', 'Restablecer filtros')}
                  </button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="xjt-table-wrap">
            <table className="xjt-table">
              <thead>
                <tr>
                  <th className="xjt-col-type">{sortHeader('type', t('Type', 'Tipo'))}</th>
                  <th className="xjt-col-item">{sortHeader('item', t('Item', 'Ítem'))}</th>
                  <th className="xjt-col-status">{sortHeader('status', t('Status', 'Estado'))}</th>
                  <th className="xjt-col-context">{sortHeader('context', t('Project / Repo', 'Proyecto / Repo'))}</th>
                  <th className="xjt-col-details">{sortHeader('details', t('Details', 'Detalles'))}</th>
                  <th className="xjt-col-owner">{sortHeader('owner', t('Owner', 'Owner'))}</th>
                  <th className="xjt-col-updated">{sortHeader('updated', t('Updated', 'Actualizado'))}</th>
                  <th className="xjt-col-open" aria-label={t('Open', 'Abrir')} />
                </tr>
              </thead>
              <tbody>
                {sortedRows.map((row) => (
                  <tr
                    key={row.id}
                    className={`xjt-row${focusedId === row.id ? ' is-focused' : ''}`}
                    onMouseEnter={() => setFocusedId(row.id)}
                    onMouseLeave={() => setFocusedId((current) => (current === row.id ? null : current))}
                    onClick={() => openRow(row)}
                  >
                    <td className="xjt-col-type">
                      <span className={`xjt-kind-badge is-${row.kind}`}>
                        <Icon name={row.kindIcon} width={12} height={12} />
                        <span>{row.kindLabel}</span>
                      </span>
                    </td>
                    <td className="xjt-col-item">
                      <button
                        type="button"
                        className="xjt-item-btn"
                        title={`${row.identifier} · ${row.title}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          openRow(row);
                        }}
                      >
                        <span className="xjt-item-title">{row.title}</span>
                        <span className="xjt-item-meta">
                          <span className="mono">{row.identifier}</span>
                          {row.subtitle && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{row.subtitle}</span>
                            </>
                          )}
                        </span>
                      </button>
                    </td>
                    <td className="xjt-col-status">
                      <span className={`xjt-status-pill tone-${row.statusTone}`}>
                        <span className="xjt-status-dot" />
                        <span>{row.status}</span>
                      </span>
                    </td>
                    <td className="xjt-col-context">
                      <span className="xjt-cell-mono" title={row.context}>
                        {row.context}
                      </span>
                    </td>
                    <td className="xjt-col-details">
                      <span className="xjt-cell-details" title={row.details}>
                        {row.details}
                      </span>
                    </td>
                    <td className="xjt-col-owner">
                      <span className="xjt-owner" title={row.owner}>
                        <span className="xjt-owner-dot" aria-hidden="true">
                          {row.owner.slice(0, 1).toUpperCase()}
                        </span>
                        <span>{row.owner}</span>
                      </span>
                    </td>
                    <td className="xjt-col-updated" title={row.updatedFull}>
                      <span className="xjt-updated-cell mono">{row.updatedLabel}</span>
                    </td>
                    <td className="xjt-col-open">
                      <a
                        className="xjt-open-link"
                        href={row.url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(event) => event.stopPropagation()}
                        title={
                          row.kind === 'jira'
                            ? t('Open in Jira', 'Abrir en Jira')
                            : t('Open in GitHub', 'Abrir en GitHub')
                        }
                        aria-label={
                          row.kind === 'jira'
                            ? t('Open in Jira', 'Abrir en Jira')
                            : t('Open in GitHub', 'Abrir en GitHub')
                        }
                      >
                        <Icon name="external" width={13} height={13} />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
