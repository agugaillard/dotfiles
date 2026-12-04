import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useIntegrationAccounts } from '../accounts';
import { EmptyState, PageHeader, Skeleton } from '../components';
import { Icon, type IconName } from '../icons';
import {
  api,
  pullRequestLabel,
  type HomeAnalysis,
  type HomeTicketState,
  type JiraIssue,
  type JiraIssueDetail,
  type JiraOverview,
} from '../lib/api';
import { profileStorageKey } from '../lib/profile';
import { storeReview } from './Github';
import { IssueDetailPanel } from './Jira';

const HOME_SNAPSHOT_KEY = profileStorageKey('xj-home-snapshot-v2');

type HomeSnapshot = {
  overview: JiraOverview;
  analysis: HomeAnalysis;
  savedAt: string;
};

function readHomeSnapshot(): HomeSnapshot | null {
  try {
    const raw = localStorage.getItem(HOME_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as HomeSnapshot;
    if (!parsed || typeof parsed !== 'object') return null;
    if (!parsed.overview || !Array.isArray(parsed.overview.assigned)) return null;
    if (
      !parsed.analysis ||
      !Array.isArray(parsed.analysis.tickets) ||
      !Array.isArray(parsed.analysis.pullRequests)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeHomeSnapshot(snapshot: HomeSnapshot): void {
  try {
    localStorage.setItem(HOME_SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore storage failures
  }
}

const STATE_META: Record<HomeTicketState, { label: string; tone: string }> = {
  in_progress: { label: 'En progreso', tone: 'warn' },
  implementation_done: { label: 'Implementación lista', tone: 'neutral' },
  pr_draft: { label: 'PR en draft', tone: 'warn' },
  pr_ready: { label: 'PR listo', tone: 'neutral' },
  merged: { label: 'Mergeado', tone: 'ok' },
};

function normalizeHomeTodo(text: string): string {
  return text.replace(
    /^Revisar (?:el )?PR(?: de .*?)? y mergearlo$/i,
    'Pedir review y mergear el PR',
  );
}

function todoKind(text: string): {
  label: string;
  icon: IconName;
  tone: 'warn' | 'ok' | 'neutral';
} {
  const value = text.toLowerCase();
  if (/^hacer deploy|^desplegar/.test(value)) {
    return { label: 'Deploy', icon: 'terminal', tone: 'ok' };
  }
  if (/comentarios/.test(value)) {
    return { label: 'Comments', icon: 'eye', tone: 'neutral' };
  }
  if (/^implementar/.test(value)) {
    return { label: 'Implement', icon: 'code', tone: 'neutral' };
  }
  if (/^validar/.test(value)) {
    return { label: 'Validate', icon: 'check', tone: 'neutral' };
  }
  if (/^pedir review|^revisar/.test(value)) {
    return { label: 'Review', icon: 'eye', tone: 'neutral' };
  }
  if (/^testear/.test(value)) {
    return { label: 'Test', icon: 'check', tone: 'neutral' };
  }
  if (/^investigar/.test(value)) {
    return { label: 'Investigate', icon: 'search', tone: 'warn' };
  }
  if (/ticket/.test(value)) {
    return { label: 'Ticket', icon: 'jira', tone: 'warn' };
  }
  return { label: 'Task', icon: 'check', tone: 'neutral' };
}

const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const MONTHS = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
}

type HomeItem = {
  id: string;
  kind: 'ticket' | 'pr';
  key: string;
  title: string;
  state: HomeTicketState | null;
  status: string | null;
  tone: string | null;
  todos: string[];
  reason: string | null;
  issueKey: string | null;
  url: string | null;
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
  const { accountId: jiraAccountId } = useIntegrationAccounts(
    'jira',
    'xj-jira-account',
  );
  const { accountId: githubAccountId } = useIntegrationAccounts(
    'github',
    'xj-github-account',
  );
  const navigate = useNavigate();
  const [initialSnapshot] = useState(() => readHomeSnapshot());
  const [overview, setOverview] = useState<JiraOverview | null>(
    () => initialSnapshot?.overview ?? null,
  );
  const [analysis, setAnalysis] = useState<HomeAnalysis | null>(
    () => initialSnapshot?.analysis ?? null,
  );
  const [jiraIssueKey, setJiraIssueKey] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => initialSnapshot === null);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async () => {
      // Fetch Jira and the analysis together so cards and checklist items are
      // applied in one pass instead of appearing in two phases.
      setAnalyzing(true);
      const [jiraResult, analysisResult] = await Promise.allSettled([
        api.jira.overview(jiraAccountId ?? undefined),
        api.home.analyze(
          {},
          { jira: jiraAccountId ?? undefined, github: githubAccountId ?? undefined },
        ),
      ]);
      if (jiraResult.status === 'fulfilled') {
        setOverview(jiraResult.value);
        setError(jiraResult.value.errors.assigned ?? null);
      } else {
        setError(
          jiraResult.reason instanceof Error
            ? jiraResult.reason.message
            : 'No se pudo consultar Jira',
        );
      }
      if (analysisResult.status === 'fulfilled') {
        setAnalysis(analysisResult.value);
        if (
          analysisResult.value.jiraError &&
          jiraResult.status === 'fulfilled' &&
          !jiraResult.value.errors.assigned
        ) {
          setError(analysisResult.value.jiraError);
        }
      }
      setLoading(false);
      setAnalyzing(false);
    },
    [jiraAccountId, githubAccountId],
  );

  const lastAccountsRef = useRef<string | null>(null);
  const accountsKey = `${jiraAccountId ?? ''}:${githubAccountId ?? ''}`;
  useEffect(() => {
    if (initialSnapshot) return;
    if (lastAccountsRef.current === accountsKey) return;
    lastAccountsRef.current = accountsKey;
    void load();
  }, [accountsKey, load, initialSnapshot]);

  useEffect(() => {
    if (!overview || !analysis) return;
    writeHomeSnapshot({
      overview,
      analysis,
      savedAt: new Date().toISOString(),
    });
  }, [overview, analysis]);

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
  const prAnalyses = useMemo(
    () => analysis?.pullRequests ?? [],
    [analysis],
  );
  const items = useMemo<HomeItem[]>(() => {
    const ticketItems: HomeItem[] = issues.map((issue) => {
      const ticketAnalysis = analysisByKey.get(issue.key) ?? null;
      const baseTodos =
        ticketAnalysis && ticketAnalysis.todos.length > 0
          ? ticketAnalysis.todos
          : [nextStep(issue)];
      const todos = (
        ticketAnalysis?.jiraUpdate
          ? [
              ticketAnalysis.jiraUpdate,
              ...baseTodos.filter((todo) => todo !== ticketAnalysis.jiraUpdate),
            ]
          : baseTodos
      ).map(normalizeHomeTodo);
      return {
        id: issue.key,
        kind: 'ticket',
        key: issue.key,
        title: issue.summary,
        state: ticketAnalysis?.state ?? null,
        status: issue.status,
        tone: statusTone(issue),
        todos,
        reason: ticketAnalysis?.reason ?? null,
        issueKey: issue.key,
        url: null,
      };
    });
    const prItems: HomeItem[] = prAnalyses.map((pr) => ({
      id: pr.url,
      kind: 'pr',
      key: pullRequestLabel(pr.repo, pr.number),
      title: pr.title,
      state: pr.state,
      status: null,
      tone: null,
      todos: (
        pr.jiraUpdate
          ? [
              pr.jiraUpdate,
              ...pr.todos.filter((todo) => todo !== pr.jiraUpdate),
            ]
          : pr.todos
      ).map(normalizeHomeTodo),
      reason: pr.reason,
      issueKey: null,
      url: pr.url,
    }));
    return [...ticketItems, ...prItems];
  }, [issues, analysisByKey, prAnalyses]);

  useEffect(() => {
    setSelectedId((current) =>
      current && items.some((item) => item.id === current)
        ? current
        : (items[0]?.id ?? null),
    );
  }, [items]);

  const selected =
    items.find((item) => item.id === selectedId) ?? items[0] ?? null;

  const [calendarMonth, setCalendarMonth] = useState(
    () => new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  );
  const dueByDate = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const issue of issues) {
      if (!issue.due) continue;
      const key = issue.due.slice(0, 10);
      map.set(key, [...(map.get(key) ?? []), issue.key]);
    }
    return map;
  }, [issues]);
  const calendarDays = useMemo(() => {
    const first = new Date(
      calendarMonth.getFullYear(),
      calendarMonth.getMonth(),
      1,
    );
    const offset = (first.getDay() + 6) % 7;
    const start = new Date(first);
    start.setDate(first.getDate() - offset);
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      return date;
    });
  }, [calendarMonth]);
  const yearOptions = useMemo(() => {
    const current = new Date().getFullYear();
    const selected = calendarMonth.getFullYear();
    const start = Math.min(current - 5, selected);
    const end = Math.max(current + 5, selected);
    return Array.from({ length: end - start + 1 }, (_, index) => start + index);
  }, [calendarMonth]);
  const todayKey = dateKey(new Date());
  const upcomingEvents = useMemo(
    () =>
      issues
        .filter((issue) => {
          const due = issue.due?.slice(0, 10);
          return Boolean(due && due >= todayKey);
        })
        .sort((a, b) => (a.due ?? '').localeCompare(b.due ?? ''))
        .slice(0, 6),
    [issues, todayKey],
  );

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
      title: pullRequestLabel(repo, number),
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
      .analyze(
        { ticket: detail.key },
        {
          jira: jiraAccountId ?? undefined,
          github: githubAccountId ?? undefined,
        },
      )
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
        actions={
          <button
            className="btn"
            type="button"
            onClick={() => void load()}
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

      <div className="home-board">
        {loading && !overview ? (
          <Skeleton lines={8} />
        ) : items.length === 0 ? (
          <EmptyState
            icon="check"
            title="No hay nada pendiente"
            description="No tenés tickets abiertos ni PRs pendientes."
          />
        ) : (
          <div className="home-focus">
            <aside className="home-focus-list">
              {items.map((item) => {
                const stateMeta = item.state ? STATE_META[item.state] : null;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`home-focus-item${
                      selected?.id === item.id ? ' is-active' : ''
                    }`}
                    onClick={() => setSelectedId(item.id)}
                  >
                    <span className="home-focus-item-top">
                      <span className="home-focus-key mono">{item.key}</span>
                      {stateMeta && (
                        <span className={`badge badge-${stateMeta.tone}`}>
                          {stateMeta.label}
                        </span>
                      )}
                    </span>
                    <span className="home-focus-summary" title={item.title}>
                      {item.title}
                    </span>
                    <span className="home-focus-meta">
                      {item.kind === 'ticket' && item.status && item.tone && (
                        <span className={`badge badge-${item.tone}`}>
                          {item.status}
                        </span>
                      )}
                      {item.kind === 'pr' && (
                        <span className="badge badge-neutral">PR</span>
                      )}
                      <span className="muted">
                        {item.todos.length} pendiente
                        {item.todos.length === 1 ? '' : 's'}
                      </span>
                    </span>
                  </button>
                );
              })}
            </aside>
            <section className="home-focus-detail">
              {selected && (
                <>
                  <div className="home-focus-detail-head">
                    <div>
                      <button
                        className="home-focus-detail-key"
                        type="button"
                        onClick={() => {
                          if (selected.kind === 'ticket' && selected.issueKey) {
                            setJiraIssueKey(selected.issueKey);
                          } else if (selected.url) {
                            openPr(selected.url);
                          }
                        }}
                        title={
                          selected.kind === 'ticket'
                            ? 'Abrir en Jira'
                            : 'Abrir la review'
                        }
                      >
                        <Icon
                          name={selected.kind === 'ticket' ? 'jira' : 'git'}
                          width={13}
                          height={13}
                        />
                        {selected.key}
                      </button>
                      <h2>{selected.title}</h2>
                    </div>
                    <div className="home-focus-detail-tags">
                      {selected.kind === 'ticket' &&
                        selected.status &&
                        selected.tone && (
                          <span className={`badge badge-${selected.tone}`}>
                            {selected.status}
                          </span>
                        )}
                      {selected.state && (
                        <span
                          className={`badge badge-${STATE_META[selected.state].tone}`}
                          title={selected.reason ?? undefined}
                        >
                          {STATE_META[selected.state].label}
                        </span>
                      )}
                    </div>
                  </div>
                  {selected.todos.length > 0 ? (
                    <ol className="home-todo-grid">
                      {selected.todos.map((todo, index) => {
                        const kind = todoKind(todo);
                        return (
                          <li
                            key={`${selected.id}-${index}`}
                            className="home-todo-card"
                          >
                            <div className="home-todo-card-head">
                              <span className={`home-todo-icon is-${kind.tone}`}>
                                <Icon name={kind.icon} width={14} height={14} />
                              </span>
                              <span className="home-todo-kind">{kind.label}</span>
                              <span className="home-todo-step">
                                {String(index + 1).padStart(2, '0')}
                              </span>
                            </div>
                            <p className="home-todo-card-text">{todo}</p>
                          </li>
                        );
                      })}
                    </ol>
                  ) : (
                    <p className="home-focus-empty muted">No hay pendientes.</p>
                  )}
                </>
              )}
              </section>
              <div className="home-focus-right">
                <section className="home-calendar">
                <header className="home-calendar-head">
                  <div className="home-calendar-controls">
                    <span className="home-calendar-field">
                      <select
                        className="home-calendar-select is-month"
                        value={calendarMonth.getMonth()}
                        onChange={(event) =>
                          setCalendarMonth(
                            new Date(
                              calendarMonth.getFullYear(),
                              Number(event.target.value),
                              1,
                            ),
                          )
                        }
                        aria-label="Mes"
                      >
                        {MONTHS.map((month, index) => (
                          <option key={month} value={index}>
                            {month}
                          </option>
                        ))}
                      </select>
                      <Icon name="chevron-down" width={11} height={11} />
                    </span>
                    <span className="home-calendar-field">
                      <select
                        className="home-calendar-select is-year"
                        value={calendarMonth.getFullYear()}
                        onChange={(event) =>
                          setCalendarMonth(
                            new Date(
                              Number(event.target.value),
                              calendarMonth.getMonth(),
                              1,
                            ),
                          )
                        }
                        aria-label="Año"
                      >
                        {yearOptions.map((year) => (
                          <option key={year} value={year}>
                            {year}
                          </option>
                        ))}
                      </select>
                      <Icon name="chevron-down" width={11} height={11} />
                    </span>
                  </div>
                  <div className="home-calendar-nav">
                    <button
                      className="icon-btn"
                      type="button"
                      onClick={() =>
                        setCalendarMonth(
                          new Date(
                            calendarMonth.getFullYear(),
                            calendarMonth.getMonth() - 1,
                            1,
                          ),
                        )
                      }
                      aria-label="Mes anterior"
                    >
                      ‹
                    </button>
                    <button
                      className="icon-btn"
                      type="button"
                      onClick={() =>
                        setCalendarMonth(
                          new Date(
                            calendarMonth.getFullYear(),
                            calendarMonth.getMonth() + 1,
                            1,
                          ),
                        )
                      }
                      aria-label="Mes siguiente"
                    >
                      ›
                    </button>
                  </div>
                </header>
                <div className="home-calendar-grid">
                  {WEEKDAYS.map((day) => (
                    <span key={day} className="home-calendar-weekday">
                      {day}
                    </span>
                  ))}
                  {calendarDays.map((date) => {
                    const key = dateKey(date);
                    const due = dueByDate.get(key);
                    const outside = date.getMonth() !== calendarMonth.getMonth();
                    return (
                      <span
                        key={key}
                        className={`home-calendar-day${
                          outside ? ' is-outside' : ''
                        }${key === todayKey ? ' is-today' : ''}${
                          due ? ' is-due' : ''
                        }`}
                        title={due ? `${due.join(', ')} vence` : undefined}
                      >
                        {date.getDate()}
                      </span>
                    );
                  })}
                </div>
                </section>
                <section className="home-events">
                  <h3>Upcoming events</h3>
                  {upcomingEvents.length > 0 ? (
                    <ul className="home-events-list">
                      {upcomingEvents.map((event) => {
                        const due = event.due?.slice(0, 10) ?? '';
                        const date = due ? new Date(`${due}T00:00:00`) : null;
                        return (
                          <li key={event.key} className="home-event">
                            <span className="home-event-date">
                              {due === todayKey
                                ? 'Hoy'
                                : date
                                  ? date.toLocaleDateString('es', {
                                      day: '2-digit',
                                      month: 'short',
                                    })
                                  : '—'}
                            </span>
                            <span className="home-event-body">
                              <button
                                className="home-event-key"
                                type="button"
                                onClick={() => setJiraIssueKey(event.key)}
                              >
                                {event.key}
                              </button>
                              <span className="home-event-summary">
                                {event.summary}
                              </span>
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="home-events-empty">No upcoming events.</p>
                  )}
                </section>
              </div>
          </div>
        )}
      </div>

      {jiraIssueKey && (
        <IssueDetailPanel
          key={jiraIssueKey}
          issueKey={jiraIssueKey}
          accountId={jiraAccountId}
          onClose={() => setJiraIssueKey(null)}
          onUpdated={handleIssueUpdated}
        />
      )}
    </>
  );
}
