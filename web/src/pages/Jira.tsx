import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from '../components';
import { api, formatAge, type JiraIssue, type JiraOverview, type JiraStatus } from '../lib/api';

type Tab = 'assigned' | 'reported';

const HIGH_PRIORITIES = new Set(['Highest', 'High', 'Blocker', 'Critical']);

function statusTone(issue: JiraIssue): string {
  if (issue.statusCategory === 'done') return 'ok';
  if (issue.statusCategory === 'indeterminate') return 'warn';
  return 'neutral';
}

function priorityTone(priority: string): string {
  if (HIGH_PRIORITIES.has(priority)) return 'bad';
  if (priority === 'Medium') return 'warn';
  return 'neutral';
}

function isOverdue(issue: JiraIssue): boolean {
  if (!issue.due || issue.statusCategory === 'done') return false;
  return new Date(`${issue.due}T23:59:59`).getTime() < Date.now();
}

function SetupHelp({ error }: { error?: string }) {
  return (
    <>
      <section className="settings-block">
        <div className="settings-block-head">
          <h2>Jira is not configured</h2>
          <p>The integration is read-only and credentials stay in the backend.</p>
        </div>
        <pre className="snippet">{`# .env — Jira Cloud
JIRA_BASE_URL=https://yourcompany.atlassian.net
JIRA_EMAIL=you@yourcompany.com
JIRA_API_TOKEN=...

# Jira Server / Data Center (PAT, without JIRA_EMAIL)
# JIRA_API_VERSION=2
# JIRA_API_TOKEN=...

# optional
# JIRA_PROJECTS=ABC,DEF
# JIRA_JQL_FILTER=labels = team-x`}</pre>
        <p className="muted-block">
          Generate the token at Atlassian Account → Security → API tokens. After saving it,
          reload this page.
        </p>
      </section>
      {error && <div className="alert mt">{error}</div>}
    </>
  );
}

export default function Jira() {
  const [status, setStatus] = useState<JiraStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [overview, setOverview] = useState<JiraOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('assigned');
  const [project, setProject] = useState('');
  const [search, setSearch] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const loadStatus = async (silent = false) => {
    if (!silent) setStatusLoading(true);
    try {
      setStatus(await api.jira.status());
    } catch (err) {
      setStatus({
        configured: true,
        reachable: false,
        name: null,
        email: null,
        accountId: null,
        baseUrl: null,
        auth: null,
        projects: [],
        error: err instanceof Error ? err.message : 'Could not query Jira',
      });
    } finally {
      if (!silent) setStatusLoading(false);
    }
  };

  const loadOverview = async () => {
    if (!status?.reachable) return;
    setLoading(true);
    try {
      setOverview(await api.jira.overview());
      setError(null);
      setLastUpdated(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read Jira');
      void loadStatus(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [status?.reachable]);

  useEffect(() => {
    if (!status?.reachable) return;
    const timer = setInterval(() => {
      if (!document.hidden) void loadOverview();
    }, 60_000);
    return () => clearInterval(timer);
  }, [status?.reachable, status?.name]);

  useEffect(() => {
    if (!status?.configured || status.reachable) return;
    const timer = setInterval(() => {
      if (!document.hidden) void loadStatus(true);
    }, 30_000);
    return () => clearInterval(timer);
  }, [status?.configured, status?.reachable]);

  const issues = tab === 'assigned' ? (overview?.assigned ?? []) : (overview?.reported ?? []);
  const allIssues = [...(overview?.assigned ?? []), ...(overview?.reported ?? [])];
  const projects = useMemo(
    () => [...new Set(allIssues.map((issue) => issue.project))].sort(),
    [overview],
  );

  const term = search.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      issues.filter(
        (issue) =>
          (!project || issue.project === project) &&
          (!term ||
            issue.key.toLowerCase().includes(term) ||
            issue.summary.toLowerCase().includes(term) ||
            issue.status.toLowerCase().includes(term) ||
            issue.type.toLowerCase().includes(term) ||
            issue.assignee.toLowerCase().includes(term)),
      ),
    [issues, project, term],
  );

  const highPriority = allIssues.filter((issue) => HIGH_PRIORITIES.has(issue.priority)).length;
  const overdue = allIssues.filter(isOverdue).length;

  if (!statusLoading && status && !status.configured) {
    return (
      <>
        <PageHeader
          icon="jira"
          title="Jira"
          subtitle="Your assigned and reported issues."
          actions={<span className="pill pill-bad">no credentials</span>}
        />
        <SetupHelp error={status.error} />
      </>
    );
  }

  return (
    <>
      <PageHeader
        icon="jira"
        title="Jira"
        subtitle={
          status?.reachable
            ? `${status.name ?? '—'} · ${status.baseUrl ?? ''}`
            : 'Connecting to Jira…'
        }
        actions={
          <>
            {lastUpdated && (
              <span className="meta-info muted mono">
                {loading ? 'updating…' : `updated ${lastUpdated.toLocaleTimeString('en-US')}`}
              </span>
            )}
            <button
              className="btn"
              type="button"
              onClick={() => {
                void loadStatus(true);
                void loadOverview();
              }}
              disabled={loading}
            >
              Refresh
            </button>
            <span className={`pill ${status?.reachable ? 'pill-ok' : 'pill-bad'}`}>
              {statusLoading ? 'connecting' : status?.reachable ? 'connected' : 'disconnected'}
            </span>
          </>
        }
      />

      {status?.configured && !status.reachable && (
        <div className="alert">
          {status.error ?? 'Could not authenticate with Jira.'}
          <span className="alert-hint">
            Check the URL, email, and token. Retrying automatically every 30 seconds.
          </span>
        </div>
      )}

      {error && <div className="alert">{error}</div>}

      <div className="grid grid-4">
        <section className="card">
          <div className="card-head">
            <h2>Assigned</h2>
          </div>
          <span className="big-number">{overview?.errors.assigned ? '—' : (overview?.assigned.length ?? 0)}</span>
          <span className="muted">open issues for you</span>
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Reported</h2>
          </div>
          <span className="big-number">{overview?.errors.reported ? '—' : (overview?.reported.length ?? 0)}</span>
          <span className="muted">opened by you</span>
        </section>
        <section className="card">
          <div className="card-head">
            <h2>High priority</h2>
          </div>
          <span className="big-number">{highPriority}</span>
          <span className="muted">High / Highest / Blocker</span>
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Overdue</h2>
          </div>
          <span className="big-number">{overdue}</span>
          <span className="muted">past due date</span>
        </section>
      </div>

      <div className="toolbar">
        <div className="toolbar-group">
          {projects.length > 0 && (
            <label className="field">
              <span>Project</span>
              <select value={project} onChange={(event) => setProject(event.target.value)}>
                <option value="">all</option>
                {projects.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field grow">
            <span>Search</span>
            <input
              type="search"
              placeholder="key, title, status, assignee…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
      </div>

      <div className="tabs">
        {(['assigned', 'reported'] as Tab[]).map((item) => (
          <button
            key={item}
            className={`tab${tab === item ? ' is-active' : ''}`}
            onClick={() => setTab(item)}
          >
            {item === 'assigned' ? 'Assigned' : 'Reported'}
            <span className="tab-count">
              {item === 'assigned'
                ? (overview?.assigned.length ?? 0)
                : (overview?.reported.length ?? 0)}
            </span>
          </button>
        ))}
      </div>

      <div className="table-wrap">
        {overview?.errors[tab] && <div className="alert alert-tight">{overview.errors[tab]}</div>}
        <table className="table">
          <thead>
            <tr>
              <th>Ticket</th>
              <th>Type</th>
              <th>Status</th>
              <th>Priority</th>
              <th>Project</th>
              {tab === 'reported' && <th>Assignee</th>}
              <th className="num">Updated</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {filtered.map((issue) => (
              <tr key={issue.key}>
                <td>
                  <div className="cell-stack">
                    <span>
                      <a className="row-link mono strong" href={issue.url} target="_blank" rel="noreferrer">
                        {issue.key}
                      </a>
                      {isOverdue(issue) && <span className="badge badge-bad draft-badge">overdue</span>}
                    </span>
                    <span className="sub" title={issue.summary}>
                      {issue.summary}
                    </span>
                  </div>
                </td>
                <td className="dim">{issue.type}</td>
                <td>
                  <span className={`badge badge-${statusTone(issue)}`}>{issue.status}</span>
                </td>
                <td>
                  <span className={`badge badge-${priorityTone(issue.priority)}`}>{issue.priority}</span>
                </td>
                <td className="mono dim">{issue.project}</td>
                {tab === 'reported' && <td className="dim">{issue.assignee}</td>}
                <td className="num mono dim">
                  {formatAge(Math.max(0, (Date.now() - new Date(issue.updated).getTime()) / 1000))}
                </td>
                <td className="actions-cell">
                  <a className="icon-link" href={issue.url} target="_blank" rel="noreferrer" aria-label="Open in Jira">
                    ↗
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {filtered.length === 0 && (
          <p className="table-empty">
            {loading
              ? 'Loading issues…'
              : tab === 'assigned'
                ? 'You have no open assigned issues. 🎉'
                : 'No open reported issues.'}
          </p>
        )}
      </div>

      <p className="terminal-hint">
        Read-only.{status?.projects.length ? ` Configured projects: ${status.projects.join(', ')}.` : ''}
      </p>
    </>
  );
}
