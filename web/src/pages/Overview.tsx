import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useIntegrationAccounts } from '../accounts';
import { Card, EmptyState, PageHeader, Skeleton } from '../components';
import {
  api,
  formatAge,
  type JiraIssue,
  type JiraOverview,
} from '../lib/api';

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
  const [overview, setOverview] = useState<JiraOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.jira.overview(accountId ?? undefined);
      setOverview(data);
      setError(data.errors.assigned ?? null);
      setLastUpdated(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo consultar Jira');
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load]);

  const issues = useMemo(
    () => [...(overview?.assigned ?? [])].sort(compareIssues),
    [overview],
  );
  return (
    <>
      <PageHeader
        icon="home"
        title="Home"
        subtitle="Camino a cero: lo que falta para cerrar tus tickets de Jira."
        actions={
          <>
            <Link className="btn" to="/jira">
              Ver Jira
            </Link>
            <button
              className="btn"
              type="button"
              onClick={() => void load()}
              disabled={loading}
            >
              {loading ? 'Actualizando…' : 'Actualizar'}
            </button>
          </>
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
        title="Para cerrar todo"
        hint={
          issues.length > 0
            ? `${issues.length} pendientes${
                lastUpdated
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
          <ul className="jira-todo-list">
            {issues.map((issue) => (
              <li key={issue.key} className="jira-todo-row">
                <span
                  className={`badge badge-${statusTone(issue)} jira-todo-status`}
                >
                  {issue.status}
                </span>
                <div className="jira-todo-main">
                  <div className="jira-todo-title">
                    <a
                      className="jira-todo-key mono"
                      href={issue.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {issue.key}
                    </a>
                    <span className="jira-todo-summary">{issue.summary}</span>
                  </div>
                  <span className="jira-todo-next">{nextStep(issue)}</span>
                </div>
                <div className="jira-todo-side">
                  <span className={`badge badge-${priorityTone(issue.priority)}`}>
                    {issue.priority}
                  </span>
                  <span className="muted mono" title={`Actualizado ${issue.updated}`}>
                    {formatAge(
                      Math.max(
                        0,
                        (Date.now() - new Date(issue.updated).getTime()) / 1000,
                      ),
                    )}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
    </Card>
    </>
  );
}
