import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useIntegrationAccounts } from '../accounts';
import { CopyLinkButton, EmptyState, Skeleton } from '../components';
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
import { useI18n, type I18nContextValue } from '../lib/i18n';
import { profileStorageKey } from '../lib/profile';
import { storeReview } from './Github';
import { IssueDetailPanel } from './Jira';

const HOME_SNAPSHOT_KEY = profileStorageKey('xj-home-snapshot-v2');
const HOME_DONE_TODOS_KEY = profileStorageKey('xj-home-done-todos');

type HomeFilter = 'all' | 'ticket' | 'pr' | 'ready';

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

function readDoneTodos(): Set<string> {
  try {
    const raw = localStorage.getItem(HOME_DONE_TODOS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? new Set(parsed.filter((item): item is string => typeof item === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

function writeDoneTodos(done: Set<string>): void {
  try {
    localStorage.setItem(HOME_DONE_TODOS_KEY, JSON.stringify([...done].slice(-400)));
  } catch {
    // ignore storage failures
  }
}

function todoStorageId(itemId: string, todoText: string): string {
  return `${itemId}::${todoText}`;
}

const STATE_META: Record<HomeTicketState, { label: [string, string]; tone: string }> = {
  in_progress: { label: ['In progress', 'En progreso'], tone: 'warn' },
  implementation_done: {
    label: ['Implementation ready', 'Implementación lista'],
    tone: 'neutral',
  },
  pr_draft: { label: ['PR in draft', 'PR en draft'], tone: 'warn' },
  pr_ready: { label: ['PR ready', 'PR listo'], tone: 'neutral' },
  merged: { label: ['Merged', 'Mergeado'], tone: 'ok' },
};

function normalizeHomeTodo(text: string): string {
  return text.replace(
    /^Revisar (?:el )?PR(?: de .*?)? y mergearlo$/i,
    'Pedir review y mergear el PR',
  );
}

function todoKind(
  text: string,
  t: I18nContextValue['t'],
): {
  label: string;
  icon: IconName;
  tone: 'warn' | 'ok' | 'info' | 'neutral';
} {
  const value = text.toLowerCase();
  if (/^hacer deploy|^desplegar|^deploy/.test(value)) {
    return { label: t('Deploy', 'Deploy'), icon: 'terminal', tone: 'ok' };
  }
  if (/comentarios|comments/.test(value)) {
    return { label: t('Comments', 'Comentarios'), icon: 'eye', tone: 'neutral' };
  }
  if (/^implementar|^implement/.test(value)) {
    return { label: t('Implement', 'Implementar'), icon: 'code', tone: 'neutral' };
  }
  if (/^validar|^validate/.test(value)) {
    return { label: t('Validate', 'Validar'), icon: 'check', tone: 'ok' };
  }
  if (/^pedir review|^revisar|^ask for review|^review/.test(value)) {
    return { label: t('Review', 'Revisar'), icon: 'eye', tone: 'neutral' };
  }
  if (/^testear|^test/.test(value)) {
    return { label: t('Test', 'Testear'), icon: 'check', tone: 'neutral' };
  }
  if (/^investigar|^investigate/.test(value)) {
    return { label: t('Investigate', 'Investigar'), icon: 'search', tone: 'warn' };
  }
  if (/ticket/.test(value)) {
    return { label: t('Ticket', 'Ticket'), icon: 'jira', tone: 'warn' };
  }
  return { label: t('Task', 'Tarea'), icon: 'check', tone: 'neutral' };
}

const WEEKDAYS: [string, string][] = [
  ['Mon', 'Lun'],
  ['Tue', 'Mar'],
  ['Wed', 'Mié'],
  ['Thu', 'Jue'],
  ['Fri', 'Vie'],
  ['Sat', 'Sáb'],
  ['Sun', 'Dom'],
];
const MONTHS: [string, string][] = [
  ['January', 'Enero'],
  ['February', 'Febrero'],
  ['March', 'Marzo'],
  ['April', 'Abril'],
  ['May', 'Mayo'],
  ['June', 'Junio'],
  ['July', 'Julio'],
  ['August', 'Agosto'],
  ['September', 'Septiembre'],
  ['October', 'Octubre'],
  ['November', 'Noviembre'],
  ['December', 'Diciembre'],
];

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
}

function daysBetween(fromKey: string, toKey: string): number {
  const a = new Date(`${fromKey}T00:00:00`).getTime();
  const b = new Date(`${toKey}T00:00:00`).getTime();
  return Math.round((b - a) / 86_400_000);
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

function nextStep(issue: JiraIssue, t: I18nContextValue['t']): string {
  const status = issue.status.toLowerCase();
  if (/review|pr\b/.test(status)) {
    return t('Ask for review and merge the PR', 'Pedir review y mergear el PR');
  }
  if (/deploy|release|staging|prod/.test(status)) {
    return t(
      'Validate the deploy in the environment and close it',
      'Validar el deploy en el ambiente y cerrar',
    );
  }
  if (/qa|test|verify/.test(status)) {
    return t('Test the change and move it to Done', 'Probar el cambio y moverlo a Done');
  }
  if (issue.statusCategory === 'indeterminate') {
    return t('Finish the work and move it to review', 'Terminar el trabajo y pasarlo a review');
  }
  return t(
    'Start the work and move it to In Progress',
    'Arrancar el trabajo y moverlo a In Progress',
  );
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

function isReadyItem(item: HomeItem): boolean {
  return (
    item.state === 'pr_ready' ||
    item.state === 'merged' ||
    item.state === 'implementation_done'
  );
}

export default function Overview() {
  const { t, locale } = useI18n();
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
  const [savedAt, setSavedAt] = useState<string | null>(
    () => initialSnapshot?.savedAt ?? null,
  );
  const [doneTodos, setDoneTodos] = useState<Set<string>>(() => readDoneTodos());
  const [filter, setFilter] = useState<HomeFilter>('all');
  const [queueQuery, setQueueQuery] = useState('');
  const [jiraIssueKey, setJiraIssueKey] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => initialSnapshot === null);
  const [, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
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
          : t('Could not query Jira', 'No se pudo consultar Jira'),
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
    if (jiraResult.status === 'fulfilled' && analysisResult.status === 'fulfilled') {
      const now = new Date().toISOString();
      setSavedAt(now);
      writeHomeSnapshot({
        overview: jiraResult.value,
        analysis: analysisResult.value,
        savedAt: now,
      });
    }
    setLoading(false);
    setAnalyzing(false);
  }, [jiraAccountId, githubAccountId, t]);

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
    const stamp = savedAt ?? new Date().toISOString();
    writeHomeSnapshot({
      overview,
      analysis,
      savedAt: stamp,
    });
  }, [overview, analysis, savedAt]);

  const toggleTodoDone = (itemId: string, todo: string) => {
    const key = todoStorageId(itemId, todo);
    setDoneTodos((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      writeDoneTodos(next);
      return next;
    });
  };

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
          : [nextStep(issue, t)];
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
        url: issue.url ?? null,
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
  }, [issues, analysisByKey, prAnalyses, t]);

  const counts = useMemo(() => {
    let tickets = 0;
    let prs = 0;
    let ready = 0;
    for (const item of items) {
      if (item.kind === 'ticket') tickets += 1;
      else prs += 1;
      if (isReadyItem(item)) ready += 1;
    }
    return { all: items.length, tickets, prs, ready };
  }, [items]);

  const visibleItems = useMemo(() => {
    const q = queueQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (filter === 'ticket' && item.kind !== 'ticket') return false;
      if (filter === 'pr' && item.kind !== 'pr') return false;
      if (filter === 'ready' && !isReadyItem(item)) return false;
      if (!q) return true;
      return `${item.key} ${item.title} ${item.status ?? ''}`.toLowerCase().includes(q);
    });
  }, [items, filter, queueQuery]);

  useEffect(() => {
    setSelectedId((current) =>
      current && visibleItems.some((item) => item.id === current)
        ? current
        : (visibleItems[0]?.id ?? items[0]?.id ?? null),
    );
  }, [visibleItems, items]);

  const selected =
    visibleItems.find((item) => item.id === selectedId) ??
    items.find((item) => item.id === selectedId) ??
    visibleItems[0] ??
    items[0] ??
    null;

  const openPr = useCallback(
    (url: string) => {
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
    },
    [navigate],
  );

  const openSelectedTarget = useCallback(
    (target: HomeItem | null) => {
      if (!target) return;
      if (target.kind === 'ticket' && target.issueKey) {
        setJiraIssueKey(target.issueKey);
      } else if (target.url) {
        openPr(target.url);
      }
    },
    [openPr],
  );

  // J/K + Enter keyboard navigation for Home focus queue
  useEffect(() => {
    if (jiraIssueKey || visibleItems.length === 0) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (
        document.querySelector('.palette-backdrop') ||
        document.querySelector('.modal-backdrop')
      ) {
        return;
      }
      const el = event.target;
      if (
        el instanceof HTMLElement &&
        (el.isContentEditable ||
          el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT')
      ) {
        return;
      }

      const key = event.key.toLowerCase();
      if (key === 'j' || key === 'k') {
        event.preventDefault();
        const delta = key === 'j' ? 1 : -1;
        const currentIndex = visibleItems.findIndex((item) => item.id === selected?.id);
        const nextIndex =
          currentIndex < 0
            ? 0
            : (currentIndex + delta + visibleItems.length) % visibleItems.length;
        const nextItem = visibleItems[nextIndex];
        if (nextItem) setSelectedId(nextItem.id);
      } else if (event.key === 'Enter' && selected && !(el instanceof HTMLButtonElement)) {
        event.preventDefault();
        openSelectedTarget(selected);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [jiraIssueKey, visibleItems, selected, openSelectedTarget]);

  const now = new Date();
  const [calendarMonth, setCalendarMonth] = useState(
    () => new Date(now.getFullYear(), now.getMonth(), 1),
  );
  const isCurrentMonth =
    calendarMonth.getFullYear() === now.getFullYear() &&
    calendarMonth.getMonth() === now.getMonth();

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
    const selYear = calendarMonth.getFullYear();
    const start = Math.min(current - 5, selYear);
    const end = Math.max(current + 5, selYear);
    return Array.from({ length: end - start + 1 }, (_, index) => start + index);
  }, [calendarMonth]);

  const todayKey = dateKey(now);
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

  const selectedDoneCount = selected
    ? selected.todos.filter((todo) => doneTodos.has(todoStorageId(selected.id, todo))).length
    : 0;

  return (
    <>

      {error && (
        <div className="alert">
          {error}{' '}
          <Link className="inline-link" to="/settings">
            {t('Review the Jira settings', 'Revisar la configuración de Jira')}
          </Link>
        </div>
      )}

      <div className="home-board">
        {loading && !overview ? (
          <div className="home-skeleton" aria-busy="true" aria-label={t('Loading', 'Cargando')}>
            <div className="home-skeleton-col">
              <div className="home-skeleton-pills">
                <span className="skeleton-bar" style={{ height: 26, width: 54, borderRadius: 999 }} />
                <span className="skeleton-bar" style={{ height: 26, width: 68, borderRadius: 999 }} />
                <span className="skeleton-bar" style={{ height: 26, width: 52, borderRadius: 999 }} />
              </div>
              <span className="skeleton-bar" style={{ height: 32, width: '100%', borderRadius: 6 }} />
              <div className="home-skeleton-card"><Skeleton lines={2} height={12} /></div>
              <div className="home-skeleton-card"><Skeleton lines={2} height={12} /></div>
              <div className="home-skeleton-card"><Skeleton lines={2} height={12} /></div>
            </div>
            <div className="home-skeleton-detail">
              <Skeleton lines={2} height={18} />
              <div style={{ marginTop: 18 }}>
                <Skeleton lines={4} height={12} />
              </div>
              <div className="home-skeleton-grid">
                <div className="home-skeleton-card"><Skeleton lines={2} height={11} /></div>
                <div className="home-skeleton-card"><Skeleton lines={2} height={11} /></div>
              </div>
            </div>
            <div className="home-skeleton-detail home-skeleton-side">
              <Skeleton lines={6} height={14} />
            </div>
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon="check"
            title={t('Clear path', 'Camino en cero')}
            description={t(
              'You have no open assigned tickets or pending PRs in this profile.',
              'No tenés tickets asignados abiertos ni PRs pendientes en este perfil.',
            )}
          />
        ) : (
          <div className="home-focus">
            <aside className="home-queue-panel">
              <div className="home-queue-controls">
                <div
                  className="home-filter-pills"
                  role="tablist"
                  aria-label={t('Filter pending items', 'Filtrar pendientes')}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={filter === 'all'}
                    className={`home-filter-pill${filter === 'all' ? ' is-active' : ''}`}
                    onClick={() => setFilter('all')}
                  >
                    {t('All', 'Todos')} <span>{counts.all}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={filter === 'ticket'}
                    className={`home-filter-pill${filter === 'ticket' ? ' is-active' : ''}`}
                    onClick={() => setFilter('ticket')}
                  >
                    {t('Tickets', 'Tickets')} <span>{counts.tickets}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={filter === 'pr'}
                    className={`home-filter-pill${filter === 'pr' ? ' is-active' : ''}`}
                    onClick={() => setFilter('pr')}
                  >
                    PRs <span>{counts.prs}</span>
                  </button>
                  {counts.ready > 0 && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={filter === 'ready'}
                      className={`home-filter-pill${filter === 'ready' ? ' is-active' : ''}`}
                      onClick={() => setFilter('ready')}
                    >
                      {t('Ready', 'Listos')} <span>{counts.ready}</span>
                    </button>
                  )}
                </div>

                {items.length > 3 && (
                  <div className="home-queue-search">
                    <Icon name="search" width={13} height={13} />
                    <input
                      value={queueQuery}
                      onChange={(event) => setQueueQuery(event.target.value)}
                      placeholder={t(
                        'Filter by key or title…',
                        'Filtrar por key o título…',
                      )}
                      aria-label={t('Filter Home items', 'Filtrar ítems de Inicio')}
                    />
                    {queueQuery && (
                      <button
                        type="button"
                        className="home-queue-clear"
                        onClick={() => setQueueQuery('')}
                        aria-label={t('Clear filter', 'Limpiar filtro')}
                      >
                        <Icon name="x" width={11} height={11} />
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="home-focus-list">
                {visibleItems.map((item) => {
                  const stateMeta = item.state ? STATE_META[item.state] : null;
                  const itemDone = item.todos.filter((todo) =>
                    doneTodos.has(todoStorageId(item.id, todo)),
                  ).length;
                  const remaining = Math.max(0, item.todos.length - itemDone);
                  const allDone = item.todos.length > 0 && remaining === 0;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`home-focus-item${
                        selected?.id === item.id ? ' is-active' : ''
                      }${allDone ? ' is-complete' : ''}`}
                      onClick={() => setSelectedId(item.id)}
                    >
                      <span className="home-focus-item-top">
                        <span className="home-focus-key mono">
                          <Icon
                            name={item.kind === 'ticket' ? 'jira' : 'git'}
                            width={11}
                            height={11}
                          />
                          {item.key}
                        </span>
                        {stateMeta && (
                          <span className={`badge badge-${stateMeta.tone}`}>
                            {t(stateMeta.label[0], stateMeta.label[1])}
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
                        <span className={`home-focus-count${allDone ? ' is-done' : ''}`}>
                          {allDone
                            ? t('✓ Up to date', '✓ Al día')
                            : remaining === 1
                              ? t('{count} pending', '{count} pendiente', { count: remaining })
                              : t('{count} pending', '{count} pendientes', { count: remaining })}
                        </span>
                      </span>
                    </button>
                  );
                })}
                {visibleItems.length === 0 && (
                  <p className="home-queue-empty">
                    {t('No items for this filter.', 'Sin ítems para este filtro.')}
                  </p>
                )}
              </div>
            </aside>

            <section className="home-focus-detail">
              {selected && (
                <>
                  <div className="home-focus-detail-head">
                    <div className="home-focus-detail-title-group">
                      <div className="home-focus-detail-key-row">
                        <button
                          className="home-focus-detail-key"
                          type="button"
                          onClick={() => openSelectedTarget(selected)}
                          title={
                            selected.kind === 'ticket'
                              ? t('Open Jira issue detail', 'Abrir detalle de Jira')
                              : t('Open PR review', 'Abrir PR review')
                          }
                        >
                          <Icon
                            name={selected.kind === 'ticket' ? 'jira' : 'git'}
                            width={13}
                            height={13}
                          />
                          {selected.key}
                        </button>
                        {selected.url && (
                          <CopyLinkButton
                            url={selected.url}
                            label={t('Copy link to {key}', 'Copiar link de {key}', {
                              key: selected.key,
                            })}
                          />
                        )}
                      </div>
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
                        >
                          {t(
                            STATE_META[selected.state].label[0],
                            STATE_META[selected.state].label[1],
                          )}
                        </span>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => openSelectedTarget(selected)}
                      >
                        {selected.kind === 'ticket'
                          ? t('View ticket', 'Ver ticket')
                          : t('Open review', 'Abrir review')}
                        <Icon name="external" width={12} height={12} />
                      </button>
                    </div>
                  </div>

                  {selected.reason && (
                    <div className="home-focus-reason">
                      <Icon name="sparkles" width={13} height={13} />
                      <span>{selected.reason}</span>
                    </div>
                  )}

                  {selected.todos.length > 0 && (
                    <div className="home-progress-row">
                      <div className="home-progress-track">
                        <div
                          className="home-progress-fill"
                          style={{
                            width: `${Math.round(
                              (selectedDoneCount / selected.todos.length) * 100,
                            )}%`,
                          }}
                        />
                      </div>
                      <span className="home-progress-label">
                        {t('{done}/{total} completed', '{done}/{total} completados', {
                          done: selectedDoneCount,
                          total: selected.todos.length,
                        })}
                      </span>
                    </div>
                  )}

                  {selected.todos.length > 0 ? (
                    <ol className="home-todo-grid">
                      {selected.todos.map((todo, index) => {
                        const kind = todoKind(todo, t);
                        const isDone = doneTodos.has(todoStorageId(selected.id, todo));
                        return (
                          <li
                            key={`${selected.id}-${index}`}
                            className={`home-todo-card${isDone ? ' is-done' : ''}`}
                            onClick={() => toggleTodoDone(selected.id, todo)}
                          >
                            <div className="home-todo-card-head">
                              <span className={`home-todo-icon is-${kind.tone}`}>
                                <Icon name={kind.icon} width={14} height={14} />
                              </span>
                              <span className="home-todo-kind">{kind.label}</span>
                              <span className="home-todo-step">
                                {String(index + 1).padStart(2, '0')}
                              </span>
                              <button
                                type="button"
                                className={`home-todo-check${isDone ? ' is-checked' : ''}`}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  toggleTodoDone(selected.id, todo);
                                }}
                                aria-label={
                                  isDone
                                    ? t('Mark as pending', 'Desmarcar pendiente')
                                    : t('Mark as completed', 'Marcar como completado')
                                }
                                title={
                                  isDone
                                    ? t('Mark as pending', 'Desmarcar pendiente')
                                    : t('Mark as completed', 'Marcar como completado')
                                }
                              >
                                {isDone ? '✓' : ''}
                              </button>
                            </div>
                            <p className="home-todo-card-text">{todo}</p>
                          </li>
                        );
                      })}
                    </ol>
                  ) : (
                    <p className="home-focus-empty muted">
                      {t('Nothing pending.', 'No hay pendientes.')}
                    </p>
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
                        aria-label={t('Month', 'Mes')}
                      >
                        {MONTHS.map((month, index) => (
                          <option key={month[0]} value={index}>
                            {t(month[0], month[1])}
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
                        aria-label={t('Year', 'Año')}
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
                    {!isCurrentMonth && (
                      <button
                        type="button"
                        className="home-calendar-today-btn"
                        onClick={() =>
                          setCalendarMonth(new Date(now.getFullYear(), now.getMonth(), 1))
                        }
                      >
                        {t('Today', 'Hoy')}
                      </button>
                    )}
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
                      aria-label={t('Previous month', 'Mes anterior')}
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
                      aria-label={t('Next month', 'Mes siguiente')}
                    >
                      ›
                    </button>
                  </div>
                </header>
                <div className="home-calendar-grid">
                  {WEEKDAYS.map((day) => (
                    <span key={day[0]} className="home-calendar-weekday">
                      {t(day[0], day[1])}
                    </span>
                  ))}
                  {calendarDays.map((date) => {
                    const key = dateKey(date);
                    const due = dueByDate.get(key);
                    const outside = date.getMonth() !== calendarMonth.getMonth();
                    const firstDueKey = due?.[0];
                    if (firstDueKey) {
                      return (
                        <button
                          key={key}
                          type="button"
                          className={`home-calendar-day is-due${
                            outside ? ' is-outside' : ''
                          }${key === todayKey ? ' is-today' : ''}`}
                          title={t('{keys} due', '{keys} vence', { keys: due.join(', ') })}
                          onClick={() => {
                            if (selected?.id === firstDueKey) {
                              setJiraIssueKey(firstDueKey);
                            } else {
                              setFilter('all');
                              setSelectedId(firstDueKey);
                            }
                          }}
                        >
                          {date.getDate()}
                        </button>
                      );
                    }
                    return (
                      <span
                        key={key}
                        className={`home-calendar-day${
                          outside ? ' is-outside' : ''
                        }${key === todayKey ? ' is-today' : ''}`}
                      >
                        {date.getDate()}
                      </span>
                    );
                  })}
                </div>
                <section className="home-events">
                  <div className="home-events-head">
                    <h3>{t('Upcoming events', 'Próximos eventos')}</h3>
                    {upcomingEvents.length > 0 && (
                      <span className="tab-count">{upcomingEvents.length}</span>
                    )}
                  </div>
                  {upcomingEvents.length > 0 ? (
                    <ul className="home-events-list">
                      {upcomingEvents.map((event) => {
                        const due = event.due?.slice(0, 10) ?? '';
                        const date = due ? new Date(`${due}T00:00:00`) : null;
                        const deltaDays = due ? daysBetween(todayKey, due) : null;
                        const dateBadge =
                          deltaDays === 0
                            ? t('Today', 'Hoy')
                            : deltaDays === 1
                              ? t('Tomorrow', 'Mañana')
                              : date
                                ? date.toLocaleDateString(locale, {
                                    day: '2-digit',
                                    month: 'short',
                                  })
                                : '—';
                        return (
                          <li key={event.key} className="home-event">
                            <span
                              className={`home-event-date${
                                deltaDays !== null && deltaDays <= 2 ? ' is-soon' : ''
                              }`}
                            >
                              {dateBadge}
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
                    <p className="home-events-empty">
                      {t('No upcoming events.', 'No hay próximos eventos.')}
                    </p>
                  )}
                </section>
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
