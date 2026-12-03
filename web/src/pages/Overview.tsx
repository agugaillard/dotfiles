import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useIntegrationAccounts } from '../accounts';
import { Card, EmptyState, PageHeader, Skeleton } from '../components';
import { Icon } from '../icons';
import {
  api,
  type HomeAnalysis,
  type HomeTicketState,
  type JiraIssue,
  type JiraIssueDetail,
  type JiraOverview,
} from '../lib/api';
import { storeReview } from './Github';
import { IssueDetailPanel } from './Jira';

const STATE_META: Record<HomeTicketState, { label: string; tone: string }> = {
  in_progress: { label: 'En progreso', tone: 'warn' },
  implementation_done: { label: 'Implementación lista', tone: 'neutral' },
  pr_draft: { label: 'PR en draft', tone: 'warn' },
  pr_ready: { label: 'PR listo', tone: 'neutral' },
  merged: { label: 'Mergeado', tone: 'ok' },
};

function statusTone(issue: JiraIssue): string {
  if (issue.statusCategory === 'done') return 'ok';
  if (issue.statusCategory === 'indeterminate') return 'warn';
  return 'neutral';
}

function isReviewStatus(issue: JiraIssue): boolean {
  return /review|deploy|release|staging|prod|qa|test|verify/i.test(issue.status);
}

/**
 * A rough "what is missing to close this ticket" hint derived from the current
 * workflow status. This is a proof of concept, not a prescriptive workflow.
 */
function nextStep(issue: JiraIssue): string {
  const status = issue.status.toLowerCase();
  if (/review|pr\b/.test(status)) {
    return 'Conseguir aprobación y mergear el PR';
  }
  if (/deploy|release|staging|prod/.test(status)) {
    return 'Validar el deploy en el ambiente y cerrar';
  }
  if (/qa|test|verify/.test(status)) {
    return 'Probar el cambio y moverlo a Done';
  }
  if (issue.statusCategory === 'indeterminate') {
    return 'Terminar el trabajo y pasarlo a review';
  }
  return 'Arrancar el trabajo y moverlo a In Progress';
}

function priorityRank(priority: string): number {
  if (priority === 'Blocker' || priority === 'Highest') return 0;
  if (priority === 'Critical' || priority === 'High') return 1;
  if (priority === 'Medium') return 2;
  if (priority === 'Low') return 3;
  return 4;
}

function stepRank(issue: JiraIssue): number {
  if (isReviewStatus(issue)) return 0;
  if (issue.statusCategory === 'indeterminate') return 1;
  if (issue.statusCategory === 'new') return 2;
  return 3;
}

function compareIssues(a: JiraIssue, b: JiraIssue): number {
  return (
    stepRank(a) - stepRank(b) ||
    priorityRank(a.priority) - priorityRank(b.priority) ||
    b.updated.localeCompare(a.updated)
  );
}

export default function Overview() {
  const { accountId } = useIntegrationAccounts('jira', 'xj-jira-account');
  const navigate = useNavigate();
  const [overview, setOverview] = useState<JiraOverview | null>(null);
  const [analysis, setAnalysis] = useState<HomeAnalysis | null>(null);
  const [jiraIssueKey, setJiraIssueKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const load = useCallback(
    async (force = false) => {
      setLoading(true);
      try {
        const data = await api.jira.overview(accountId ?? undefined);
        setOverview(data);
        setError(data.errors.assigned ?? null);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'No se pudo consultar Jira',
        );
      } finally {
        setLoading(false);
      }

      setAnalyzing(true);
      try {
        const result = await api.home.analyze(
          { force },
          accountId ?? undefined,
        );
        setAnalysis(result);
        if (result.jiraError) setError(result.jiraError);
      } catch {
        // keep the heuristic fallback when the analysis fails
      } finally {
        setAnalyzing(false);
        setLastUpdated(new Date());
      }
    },
    [accountId],
  );

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load]);

  const issues = useMemo(
    () => [...(overview?.assigned ?? [])].sort(compareIssues),
    [overview],
  );
  const analysisByKey = useMemo(
    () =>
      new Map(
        (analysis?.tickets ?? []).map((ticket) => [ticket.key, ticket] as const),
      ),
    [analysis],
  );
  const prAnalyses = analysis?.pullRequests ?? [];

  const openPr = (url: string) => {
    const match = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/i.exec(url);
    if (!match) {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    const repo = `${match[1]}/${match[2]}`;
    const number = Number(match[3]);
    storeReview({
      id: `${repo}#${number}`,
      number,
      title: `${repo}#${number}`,
      url,
      repo,
      author: '—',
      isDraft: false,
      reviewDecision: null,
      approvedBy: [],
      checks: null,
      state: 'OPEN',
      merged: false,
      updatedAt: new Date().toISOString(),
    });
    navigate('/github');
  };

  const handleIssueUpdated = (detail: JiraIssueDetail) => {
    setOverview((current) =>
      current
        ? {
            ...current,
            assigned: current.assigned.map((issue) =>
              issue.key === detail.key ? { ...issue, ...detail } : issue,
            ),
          }
        : current,
    );
    setAnalysis((current) =>
      current
        ? {
            ...current,
            tickets: current.tickets.map((ticket) =>
              ticket.key === detail.key ? { ...ticket, jiraUpdate: null } : ticket,
            ),
          }
        : current,
    );
    void api.home
      .analyze({ force: true, ticket: detail.key }, accountId ?? undefined)
      .then((result) => {
        const ticket = result.tickets.find((item) => item.key === detail.key);
        if (!ticket) return;
        setAnalysis((current) =>
          current
            ? {
                ...current,
                tickets: current.tickets.map((item) =>
                  item.key === detail.key ? ticket : item,
                ),
              }
            : result,
        );
      })
      .catch(() => {
        // keep the current analysis if the refresh fails
      });
  };
  return (
    <>
      <PageHeader
        icon="home"
        title="Home"
        subtitle="Camino a cero: lo que falta para cerrar tus tickets de Jira."
        actions={
          <button
            className="btn"
            type="button"
            onClick={() => void load(true)}
            disabled={analyzing}
          >
            {analyzing ? 'Analizando…' : 'Actualizar'}
          </button>
        }
      />

      {error && (
        <div className="alert">
          {error}{' '}
          <Link className="inline-link" to="/settings">
            Revisar la configuración de Jira
          </Link>
        </div>
      )}

      <Card
        className="home-card"
        title="Para cerrar todo"
        hint={
          issues.length > 0
            ? `${issues.length} pendientes${
                analyzing
                  ? ' · analizando…'
                  : lastUpdated
                    ? ` · actualizado ${lastUpdated.toLocaleTimeString('en-US')}`
                    : ''
              }`
            : undefined
        }
      >
        {loading && !overview ? (
          <Skeleton lines={6} />
        ) : issues.length === 0 ? (
          <EmptyState
            icon="check"
            title="No tenés tickets abiertos"
            description="Todo lo asignado está cerrado. Buen trabajo."
          />
        ) : (
          <ul className="jira-ticket-groups">
            {issues.map((issue) => {
              const ticketAnalysis = analysisByKey.get(issue.key) ?? null;
              const stateMeta = ticketAnalysis
                ? STATE_META[ticketAnalysis.state]
                : null;
              const todos =
                ticketAnalysis && ticketAnalysis.todos.length > 0
                  ? ticketAnalysis.todos
                  : [nextStep(issue)];
              return (
                <li
                  key={issue.key}
                  className={`jira-ticket-group is-${
                    ticketAnalysis?.state ?? 'pending'
                  }`}
                >
                  <div className="jira-ticket-head">
                    <div className="jira-ticket-id">
                      <div className="jira-ticket-titleline">
                        <button
                          className="jira-ticket-key mono"
                          type="button"
                          onClick={() => setJiraIssueKey(issue.key)}
                          title={`Abrir ${issue.key} en Jira`}
                        >
                          {issue.key}
                        </button>
                        <span className="jira-ticket-summary">{issue.summary}</span>
                      </div>
                      <div className="jira-ticket-tags">
                        <span className={`badge badge-${statusTone(issue)}`}>
                          {issue.status}
                        </span>
                        {stateMeta && (
                          <span
                            className={`badge badge-${stateMeta.tone}`}
                            title={ticketAnalysis?.reason || undefined}
                          >
                            {stateMeta.label}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="jira-ticket-body">
                    {ticketAnalysis?.jiraUpdate && (
                      <div className="jira-ticket-warning">
                        <span className="jira-ticket-warning-label">
                          <Icon name="jira" width={12} height={12} />
                          Jira
                        </span>
                        <span>{ticketAnalysis.jiraUpdate}</span>
                      </div>
                    )}
                    <div className="jira-ticket-todos-head">
                      <span>Pendientes</span>
                      <span>{todos.length}</span>
                    </div>
                    <ul className="jira-ticket-todos">
                      {todos.map((todo, index) => (
                        <li
                          key={`${issue.key}-${index}`}
                          className="jira-ticket-todo"
                        >
                          {todo}
                        </li>
                      ))}
                    </ul>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {prAnalyses.length > 0 && (
        <Card
          className="home-card home-card-prs"
          title="PRs sin ticket"
          hint={`${prAnalyses.length} abiertos`}
        >
          <ul className="jira-ticket-groups">
            {prAnalyses.map((pr) => {
              const stateMeta = STATE_META[pr.state];
              return (
                <li
                  key={pr.url}
                  className={`jira-ticket-group is-${pr.state}`}
                >
                  <div className="jira-ticket-head">
                    <div className="jira-ticket-id">
                      <div className="jira-ticket-titleline">
                        <button
                          className="jira-ticket-key mono"
                          type="button"
                          onClick={() => openPr(pr.url)}
                          title={`Abrir ${pr.repo}#${pr.number} en la review`}
                        >
                          {pr.repo}#{pr.number}
                        </button>
                        <span className="jira-ticket-summary">{pr.title}</span>
                      </div>
                      <div className="jira-ticket-tags">
                        <span className={`badge badge-${stateMeta.tone}`}>
                          {stateMeta.label}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="jira-ticket-body">
                    {pr.jiraUpdate && (
                      <div className="jira-ticket-warning">
                        <span className="jira-ticket-warning-label">
                          <Icon name="jira" width={12} height={12} />
                          Jira
                        </span>
                        <span>{pr.jiraUpdate}</span>
                      </div>
                    )}
                    <div className="jira-ticket-todos-head">
                      <span>Pendientes</span>
                      <span>{pr.todos.length}</span>
                    </div>
                    <ul className="jira-ticket-todos">
                      {pr.todos.map((todo, index) => (
                        <li
                          key={`${pr.url}-${index}`}
                          className="jira-ticket-todo"
                        >
                          {todo}
                        </li>
                      ))}
                    </ul>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {jiraIssueKey && (
        <IssueDetailPanel
          key={jiraIssueKey}
          issueKey={jiraIssueKey}
          accountId={accountId}
          onClose={() => setJiraIssueKey(null)}
          onUpdated={handleIssueUpdated}
        />
      )}
    </>
  );
}
