import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useIntegrationAccounts } from '../accounts';
import { CopyLinkButton, Skeleton } from '../components';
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
const HOME_CUSTOM_ITEMS_KEY = profileStorageKey('xj-home-action-items-v1');

type CustomItemKind = 'action' | 'reminder';

type CustomActionItem = {
  id: string;
  title: string;
  kind: CustomItemKind;
  groupId: string | null;
  dueDate: string | null;
  dueTime: string | null;
  done: boolean;
  createdAt: string;
};

type HomeSnapshot = {
  overview: JiraOverview;
  analysis: HomeAnalysis;
  savedAt: string;
};

type TicketGroup = {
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
  dueDate: string | null;
};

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

// Lightweight bilingual rule-based classifier so typing feels effortless.
const REMINDER_PATTERNS =
  /\b(comprar|compra|llamar|llama|llamada|recordar|recordame|acordarme|pagar|paga|avisar|avisa|escribirle|mandar(?:le)?|turno|médico|medico|dentista|banco|super(?:mercado)?|farmacia|alquiler|expensas|factura|correo|paquete|retirar|buscar|llevar|traer|regalo|cumple|cumpleaños|gym|gimnasio|buy|purchase|call|phone|remind|remember|pay|bill|rent|appointment|doctor|dentist|bank|grocery|groceries|pick\s*up|drop\s*off|text\s|message\s|birthday|gift|package|errand|shopping)\b/i;

const ACTION_PATTERNS =
  /\b(revisar|review|arreglar|fix|implementar|implement|deploy(?:ar)?|desplegar|merge(?:ar)?|pr\b|ticket|jira|bug|hotfix|refactor|test(?:ear)?|validar|validate|investigar|investigate|migrar|migrate|actualizar|update|subir|push|release|staging|prod(?:ucción|uccion)?|api|sql|query|docker|k8s|kubernetes|aws|branch|commit|docs?|config(?:urar)?|debug)\b/i;

function inferItemKind(
  title: string,
  groupId: string,
  dueTime: string,
): CustomItemKind {
  const trimmed = title.trim();
  if (groupId) return 'action';
  if (!trimmed) return dueTime ? 'reminder' : 'action';
  const hasReminderCue = REMINDER_PATTERNS.test(trimmed);
  const hasActionCue = ACTION_PATTERNS.test(trimmed);
  if (hasReminderCue && !hasActionCue) return 'reminder';
  if (hasActionCue && !hasReminderCue) return 'action';
  if (dueTime && !hasActionCue) return 'reminder';
  return 'action';
}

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

function readCustomItems(): CustomActionItem[] {
  try {
    const raw = localStorage.getItem(HOME_CUSTOM_ITEMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is CustomActionItem => {
      if (!item || typeof item !== 'object') return false;
      const candidate = item as Record<string, unknown>;
      return (
        typeof candidate.id === 'string' &&
        typeof candidate.title === 'string' &&
        (candidate.kind === 'action' || candidate.kind === 'reminder') &&
        typeof candidate.done === 'boolean'
      );
    });
  } catch {
    return [];
  }
}

function writeCustomItems(items: CustomActionItem[]): void {
  try {
    localStorage.setItem(HOME_CUSTOM_ITEMS_KEY, JSON.stringify(items));
  } catch {
    // ignore storage failures
  }
}

function todoStorageId(itemId: string, todoText: string): string {
  return `${itemId}::${todoText}`;
}

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
}

function addDaysKey(base: Date, days: number): string {
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
  return dateKey(next);
}

function daysBetween(fromKey: string, toKey: string): number {
  const a = new Date(`${fromKey}T00:00:00`).getTime();
  const b = new Date(`${toKey}T00:00:00`).getTime();
  return Math.round((b - a) / 86_400_000);
}

function normalizeHomeTodo(text: string): string {
  return text.replace(
    /^Revisar (?:el )?PR(?: de .*?)? y mergearlo$/i,
    'Pedir review y mergear el PR',
  );
}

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

const STATE_META: Record<HomeTicketState, { label: [string, string]; tone: string }> = {
  in_progress: { label: ['In progress', 'En progreso'], tone: 'warn' },
  implementation_done: { label: ['Ready', 'Listo'], tone: 'ok' },
  pr_draft: { label: ['Draft PR', 'PR draft'], tone: 'warn' },
  pr_ready: { label: ['PR ready', 'PR listo'], tone: 'ok' },
  merged: { label: ['Merged', 'Mergeado'], tone: 'ok' },
};

function todoMeta(
  text: string,
  t: I18nContextValue['t'],
): { label: string; icon: IconName; tone: 'warn' | 'ok' | 'neutral' } {
  const value = text.toLowerCase();
  if (/^hacer deploy|^desplegar|^deploy/.test(value)) {
    return { label: t('Deploy', 'Deploy'), icon: 'terminal', tone: 'ok' };
  }
  if (/comentarios|comments/.test(value)) {
    return { label: t('Comments', 'Comentarios'), icon: 'message', tone: 'neutral' };
  }
  if (/^pedir review|^revisar|^ask for review|^review/.test(value)) {
    return { label: t('Review', 'Review'), icon: 'eye', tone: 'neutral' };
  }
  if (/^validar|^validate/.test(value)) {
    return { label: t('Validate', 'Validar'), icon: 'check', tone: 'ok' };
  }
  if (/^investigar|^investigate/.test(value)) {
    return { label: t('Investigate', 'Investigar'), icon: 'search', tone: 'warn' };
  }
  if (/^testear|^test/.test(value)) {
    return { label: t('Test', 'Test'), icon: 'check', tone: 'neutral' };
  }
  if (/ticket|jira/.test(value)) {
    return { label: t('Ticket', 'Ticket'), icon: 'jira', tone: 'warn' };
  }
  return { label: t('Action', 'Acción'), icon: 'code', tone: 'neutral' };
}

function formatDueBadge(
  dueDate: string | null,
  dueTime: string | null,
  todayKey: string,
  locale: string,
  t: I18nContextValue['t'],
): { label: string; tone: 'bad' | 'warn' | 'neutral' } | null {
  if (!dueDate && !dueTime) return null;
  if (!dueDate && dueTime) {
    return { label: dueTime, tone: 'neutral' };
  }
  const delta = dueDate ? daysBetween(todayKey, dueDate) : null;
  let dayLabel = '';
  let tone: 'bad' | 'warn' | 'neutral' = 'neutral';
  if (delta !== null) {
    if (delta < 0) {
      dayLabel =
        delta === -1
          ? t('Yesterday', 'Ayer')
          : new Date(`${dueDate}T00:00:00`).toLocaleDateString(locale, {
              day: 'numeric',
              month: 'short',
            });
      tone = 'bad';
    } else if (delta === 0) {
      dayLabel = t('Today', 'Hoy');
      tone = 'warn';
    } else if (delta === 1) {
      dayLabel = t('Tomorrow', 'Mañana');
      tone = 'neutral';
    } else {
      dayLabel = new Date(`${dueDate}T00:00:00`).toLocaleDateString(locale, {
        day: 'numeric',
        month: 'short',
      });
    }
  }
  return {
    label: dueTime ? `${dayLabel} · ${dueTime}` : dayLabel,
    tone,
  };
}

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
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
  const [customItems, setCustomItems] = useState<CustomActionItem[]>(() =>
    readCustomItems(),
  );

  const [jiraIssueKey, setJiraIssueKey] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(),
  );
  const [doneOpen, setDoneOpen] = useState(false);

  const [loading, setLoading] = useState(() => initialSnapshot === null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Quick-add state (auto-classifies Action vs Reminder, click pill to override)
  const [draftTitle, setDraftTitle] = useState('');
  const [manualKind, setManualKind] = useState<CustomItemKind | null>(null);
  const [draftGroupId, setDraftGroupId] = useState('');
  const [draftDueDate, setDraftDueDate] = useState('');
  const [draftDueTime, setDraftDueTime] = useState('');
  const [composerExpanded, setComposerExpanded] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  // Calendar state
  const now = new Date();
  const todayKey = dateKey(now);
  const tomorrowKey = addDaysKey(now, 1);
  const [calendarMonth, setCalendarMonth] = useState(
    () => new Date(now.getFullYear(), now.getMonth(), 1),
  );
  const isCurrentMonth =
    calendarMonth.getFullYear() === now.getFullYear() &&
    calendarMonth.getMonth() === now.getMonth();

  const inferredKind = useMemo(
    () => inferItemKind(draftTitle, draftGroupId, draftDueTime),
    [draftTitle, draftGroupId, draftDueTime],
  );
  const effectiveKind: CustomItemKind = manualKind ?? inferredKind;

  const load = useCallback(
    async (isManual = false) => {
      if (isManual) setRefreshing(true);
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
        const stamp = new Date().toISOString();
        setSavedAt(stamp);
        writeHomeSnapshot({
          overview: jiraResult.value,
          analysis: analysisResult.value,
          savedAt: stamp,
        });
      }
      setLoading(false);
      setRefreshing(false);
    },
    [jiraAccountId, githubAccountId, t],
  );

  const lastAccountsRef = useRef<string | null>(null);
  const accountsKey = `${jiraAccountId ?? ''}:${githubAccountId ?? ''}`;
  useEffect(() => {
    if (initialSnapshot) return;
    if (lastAccountsRef.current === accountsKey) return;
    lastAccountsRef.current = accountsKey;
    void load(false);
  }, [accountsKey, load, initialSnapshot]);

  useEffect(() => {
    if (!overview || !analysis) return;
    writeHomeSnapshot({
      overview,
      analysis,
      savedAt: savedAt ?? new Date().toISOString(),
    });
  }, [overview, analysis, savedAt]);

  useEffect(() => {
    writeCustomItems(customItems);
  }, [customItems]);

  // Shortcut: press 'n' outside inputs to capture immediately
  useEffect(() => {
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
      if (event.key.toLowerCase() === 'n') {
        event.preventDefault();
        inputRef.current?.focus();
        setComposerExpanded(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toggleTodoDone = (groupId: string, todo: string) => {
    const key = todoStorageId(groupId, todo);
    setDoneTodos((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      writeDoneTodos(next);
      return next;
    });
  };

  const toggleCustomDone = (id: string) => {
    setCustomItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, done: !item.done } : item)),
    );
  };

  const deleteCustomItem = (id: string) => {
    setCustomItems((prev) => prev.filter((item) => item.id !== id));
  };

  const toggleCustomKind = (id: string) => {
    setCustomItems((prev) =>
      prev.map((item) =>
        item.id === id
          ? { ...item, kind: item.kind === 'reminder' ? 'action' : 'reminder' }
          : item,
      ),
    );
  };

  const startEditCustom = (item: CustomActionItem) => {
    setEditingId(item.id);
    setEditingTitle(item.title);
  };

  const commitEditCustom = () => {
    const trimmed = editingTitle.trim();
    if (editingId && trimmed) {
      setCustomItems((prev) =>
        prev.map((item) =>
          item.id === editingId ? { ...item, title: trimmed } : item,
        ),
      );
    }
    setEditingId(null);
    setEditingTitle('');
  };

  const addCustomItem = (event?: React.FormEvent) => {
    if (event) event.preventDefault();
    const title = draftTitle.trim();
    if (!title) return;
    const item: CustomActionItem = {
      id: createId(),
      title,
      kind: effectiveKind,
      groupId: draftGroupId || null,
      dueDate: draftDueDate || null,
      dueTime: draftDueTime || null,
      done: false,
      createdAt: new Date().toISOString(),
    };
    setCustomItems((prev) => [item, ...prev]);
    setDraftTitle('');
    setManualKind(null);
    setDraftDueDate('');
    setDraftDueTime('');
    setDraftGroupId('');
  };

  const prefillForGroup = (groupId: string) => {
    setDraftGroupId(groupId);
    setManualKind('action');
    setComposerExpanded(true);
    inputRef.current?.focus();
    inputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const toggleGroupCollapsed = (groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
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

  const ticketGroups = useMemo<TicketGroup[]>(() => {
    const fromJira: TicketGroup[] = issues.map((issue) => {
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
        dueDate: issue.due ? issue.due.slice(0, 10) : null,
      };
    });
    const fromPrs: TicketGroup[] = prAnalyses.map((pr) => ({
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
      dueDate: null,
    }));
    return [...fromJira, ...fromPrs];
  }, [issues, analysisByKey, prAnalyses, t]);

  const groupMap = useMemo(
    () => new Map(ticketGroups.map((group) => [group.id, group] as const)),
    [ticketGroups],
  );

  // Organize custom items naturally: Reminders vs Standalone Action Items vs Ticket-linked
  const { reminders, standaloneActions, customByGroup, doneCustom } = useMemo(() => {
    const rem: CustomActionItem[] = [];
    const actions: CustomActionItem[] = [];
    const byGroup = new Map<string, CustomActionItem[]>();
    const done: CustomActionItem[] = [];

    for (const item of customItems) {
      if (item.done) {
        done.push(item);
        continue;
      }
      if (item.groupId && groupMap.has(item.groupId)) {
        byGroup.set(item.groupId, [...(byGroup.get(item.groupId) ?? []), item]);
        continue;
      }
      if (item.kind === 'reminder') rem.push(item);
      else actions.push(item);
    }

    const byDate = (a: CustomActionItem, b: CustomActionItem) => {
      const aHas = Boolean(a.dueDate || a.dueTime);
      const bHas = Boolean(b.dueDate || b.dueTime);
      if (aHas !== bHas) return aHas ? -1 : 1;
      return (
        (a.dueDate ?? todayKey).localeCompare(b.dueDate ?? todayKey) ||
        (a.dueTime ?? '99:99').localeCompare(b.dueTime ?? '99:99')
      );
    };
    rem.sort(byDate);
    actions.sort(byDate);

    return {
      reminders: rem,
      standaloneActions: actions,
      customByGroup: byGroup,
      doneCustom: done,
    };
  }, [customItems, groupMap, todayKey]);

  const visibleTicketGroups = useMemo(
    () =>
      ticketGroups.filter((group) => {
        const pendingAnalyzed = group.todos.some(
          (todo) => !doneTodos.has(todoStorageId(group.id, todo)),
        );
        const pendingLinked = (customByGroup.get(group.id) ?? []).length > 0;
        return pendingAnalyzed || pendingLinked;
      }),
    [ticketGroups, doneTodos, customByGroup],
  );

  const doneTicketTodos = useMemo(() => {
    const list: { group: TicketGroup; todo: string }[] = [];
    for (const group of ticketGroups) {
      for (const todo of group.todos) {
        if (doneTodos.has(todoStorageId(group.id, todo))) {
          list.push({ group, todo });
        }
      }
    }
    return list;
  }, [ticketGroups, doneTodos]);

  const totalPending = useMemo(() => {
    let ticketCount = 0;
    for (const group of ticketGroups) {
      for (const todo of group.todos) {
        if (!doneTodos.has(todoStorageId(group.id, todo))) ticketCount += 1;
      }
      ticketCount += (customByGroup.get(group.id) ?? []).length;
    }
    return ticketCount + reminders.length + standaloneActions.length;
  }, [ticketGroups, doneTodos, customByGroup, reminders.length, standaloneActions.length]);

  const totalDone = doneCustom.length + doneTicketTodos.length;

  // Calendar dates (from BOTH Jira tickets and custom items/reminders that actually have a date)
  const dueByDate = useMemo(() => {
    const map = new Map<string, { label: string; kind: 'ticket' | 'reminder' | 'action' }[]>();
    for (const issue of issues) {
      if (!issue.due) continue;
      const key = issue.due.slice(0, 10);
      map.set(key, [...(map.get(key) ?? []), { label: issue.key, kind: 'ticket' }]);
    }
    for (const item of customItems) {
      if (item.done || !item.dueDate) continue;
      map.set(item.dueDate, [
        ...(map.get(item.dueDate) ?? []),
        { label: item.title, kind: item.kind },
      ]);
    }
    return map;
  }, [issues, customItems]);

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

  const upcomingDated = useMemo(() => {
    const list: {
      id: string;
      title: string;
      key?: string;
      dueDate: string;
      dueTime?: string | null;
      kind: 'ticket' | 'reminder' | 'action';
    }[] = [];
    for (const issue of issues) {
      const due = issue.due?.slice(0, 10);
      if (due && due >= todayKey) {
        list.push({
          id: `jira:${issue.key}`,
          key: issue.key,
          title: issue.summary,
          dueDate: due,
          kind: 'ticket',
        });
      }
    }
    for (const item of customItems) {
      if (!item.done && item.dueDate && item.dueDate >= todayKey) {
        list.push({
          id: `custom:${item.id}`,
          title: item.title,
          dueDate: item.dueDate,
          dueTime: item.dueTime,
          kind: item.kind,
        });
      }
    }
    return list
      .sort(
        (a, b) =>
          a.dueDate.localeCompare(b.dueDate) ||
          (a.dueTime ?? '99:99').localeCompare(b.dueTime ?? '99:99'),
      )
      .slice(0, 6);
  }, [issues, customItems, todayKey]);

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

  const openGroupTarget = (group: TicketGroup) => {
    if (group.kind === 'ticket' && group.issueKey) {
      setJiraIssueKey(group.issueKey);
    } else if (group.url) {
      openPr(group.url);
    }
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
        // keep current analysis on failure
      });
  };

  const rawDate = now.toLocaleDateString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  const formattedDate = rawDate.charAt(0).toUpperCase() + rawDate.slice(1);

  const hasComposerMeta = Boolean(
    draftGroupId || draftDueDate || draftDueTime || manualKind !== null,
  );

  const renderReminderCard = (item: CustomActionItem, showGroupChip = false) => {
    const dueBadge = formatDueBadge(item.dueDate, item.dueTime, todayKey, locale, t);
    const linkedGroup = item.groupId ? groupMap.get(item.groupId) : null;
    const isEditing = editingId === item.id;

    return (
      <li key={item.id} className={`home-reminder-item${item.done ? ' is-done' : ''}`}>
        <span className="home-reminder-icon" aria-hidden="true">
          <Icon name="bell" width={13} height={13} />
        </span>

        <div className="home-item-body">
          {isEditing ? (
            <input
              className="today-inline-edit"
              value={editingTitle}
              autoFocus
              onChange={(event) => setEditingTitle(event.target.value)}
              onBlur={commitEditCustom}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commitEditCustom();
                if (event.key === 'Escape') {
                  setEditingId(null);
                  setEditingTitle('');
                }
              }}
            />
          ) : (
            <span className="home-item-title" onDoubleClick={() => startEditCustom(item)}>
              {item.title}
            </span>
          )}
          <div className="home-item-tags">
            {showGroupChip && linkedGroup && (
              <span className="today-chip is-mono">{linkedGroup.key}</span>
            )}
            {dueBadge && (
              <span className={`today-chip is-${dueBadge.tone}`}>
                <Icon name="clock" width={10} height={10} />
                {dueBadge.label}
              </span>
            )}
          </div>
        </div>

        <div className="home-item-actions">
          <button
            type="button"
            className="home-item-done-btn"
            onClick={() => toggleCustomDone(item.id)}
          >
            <Icon name="check" width={11} height={11} />
            {item.done ? t('Undo', 'Deshacer') : t('Done', 'Listo')}
          </button>
          <button
            type="button"
            className="today-row-icon-btn"
            onClick={() => toggleCustomKind(item.id)}
            title={t('Move to action items', 'Mover a pendientes')}
            aria-label={t('Move to action items', 'Mover a pendientes')}
          >
            <Icon name="arrow-right" width={12} height={12} />
          </button>
          <button
            type="button"
            className="today-row-icon-btn"
            onClick={() => startEditCustom(item)}
            title={t('Edit', 'Editar')}
            aria-label={t('Edit', 'Editar')}
          >
            <Icon name="edit" width={12} height={12} />
          </button>
          <button
            type="button"
            className="today-row-icon-btn is-danger"
            onClick={() => deleteCustomItem(item.id)}
            title={t('Delete', 'Eliminar')}
            aria-label={t('Delete', 'Eliminar')}
          >
            <Icon name="trash" width={12} height={12} />
          </button>
        </div>
      </li>
    );
  };

  const renderStandaloneAction = (item: CustomActionItem, showGroupChip = false) => {
    const dueBadge = formatDueBadge(item.dueDate, item.dueTime, todayKey, locale, t);
    const linkedGroup = item.groupId ? groupMap.get(item.groupId) : null;
    const isEditing = editingId === item.id;

    return (
      <li key={item.id} className={`home-action-row${item.done ? ' is-done' : ''}`}>
        <span className="home-action-type-icon" aria-hidden="true">
          <Icon name="arrow-right" width={12} height={12} />
        </span>

        <div className="home-item-body">
          {isEditing ? (
            <input
              className="today-inline-edit"
              value={editingTitle}
              autoFocus
              onChange={(event) => setEditingTitle(event.target.value)}
              onBlur={commitEditCustom}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commitEditCustom();
                if (event.key === 'Escape') {
                  setEditingId(null);
                  setEditingTitle('');
                }
              }}
            />
          ) : (
            <span className="home-item-title" onDoubleClick={() => startEditCustom(item)}>
              {item.title}
            </span>
          )}
          <div className="home-item-tags">
            {showGroupChip && linkedGroup && (
              <span className="today-chip is-mono">{linkedGroup.key}</span>
            )}
            {dueBadge && (
              <span className={`today-chip is-${dueBadge.tone}`}>
                <Icon name="clock" width={10} height={10} />
                {dueBadge.label}
              </span>
            )}
          </div>
        </div>

        <div className="home-item-actions">
          <button
            type="button"
            className="home-item-done-btn"
            onClick={() => toggleCustomDone(item.id)}
          >
            <Icon name="check" width={11} height={11} />
            {item.done ? t('Undo', 'Deshacer') : t('Done', 'Listo')}
          </button>
          <button
            type="button"
            className="today-row-icon-btn"
            onClick={() => toggleCustomKind(item.id)}
            title={t('Mark as reminder', 'Marcar como recordatorio')}
            aria-label={t('Mark as reminder', 'Marcar como recordatorio')}
          >
            <Icon name="bell" width={12} height={12} />
          </button>
          <button
            type="button"
            className="today-row-icon-btn"
            onClick={() => startEditCustom(item)}
            title={t('Edit', 'Editar')}
            aria-label={t('Edit', 'Editar')}
          >
            <Icon name="edit" width={12} height={12} />
          </button>
          <button
            type="button"
            className="today-row-icon-btn is-danger"
            onClick={() => deleteCustomItem(item.id)}
            title={t('Delete', 'Eliminar')}
            aria-label={t('Delete', 'Eliminar')}
          >
            <Icon name="trash" width={12} height={12} />
          </button>
        </div>
      </li>
    );
  };

  return (
    <div className="home-today-grid">
      <div className="home-today-main">
        <header className="today-head">
          <div className="today-head-title">
            <h1>{t('Today', 'Hoy')}</h1>
            <span className="today-date">
              {formattedDate}
              {' · '}
              {loading && !overview && totalPending === 0
                ? t('Syncing tickets & PRs…', 'Cargando tickets y PRs…')
                : totalPending === 0
                  ? t('All clear', 'Todo al día')
                  : totalPending === 1
                    ? t('1 item', '1 ítem')
                    : t('{count} items', '{count} ítems', { count: totalPending })}
            </span>
          </div>

          <div className="today-head-actions">
            <button
              type="button"
              className="icon-btn"
              onClick={() => void load(true)}
              disabled={refreshing}
              title={
                savedAt
                  ? t(
                      'Refresh tickets & PRs (last sync {time})',
                      'Actualizar tickets y PRs (última sync {time})',
                      {
                        time: new Date(savedAt).toLocaleTimeString(locale, {
                          hour: '2-digit',
                          minute: '2-digit',
                        }),
                      },
                    )
                  : t('Refresh tickets & PRs', 'Actualizar tickets y PRs')
              }
              aria-label={t('Refresh tickets & PRs', 'Actualizar tickets y PRs')}
            >
              <Icon
                name="refresh"
                width={14}
                height={14}
                className={refreshing ? 'is-spinning' : undefined}
              />
            </button>
          </div>
        </header>

        {error && (
          <div className="alert today-alert">
            {error}{' '}
            <Link className="inline-link" to="/settings">
              {t('Review Jira settings', 'Revisar configuración de Jira')}
            </Link>
          </div>
        )}

        {/* Smart Quick-Add with live auto-classification (click badge to override) */}
        <form
          className={`today-composer${composerExpanded || hasComposerMeta ? ' is-expanded' : ''}`}
          onSubmit={addCustomItem}
        >
          <div className="today-composer-main">
            <span
              className={`today-composer-plus${effectiveKind === 'reminder' ? ' is-reminder' : ''}`}
              aria-hidden="true"
            >
              <Icon
                name={effectiveKind === 'reminder' ? 'bell' : 'plus'}
                width={15}
                height={15}
              />
            </span>
            <input
              ref={inputRef}
              value={draftTitle}
              onFocus={() => setComposerExpanded(true)}
              onChange={(event) => setDraftTitle(event.target.value)}
              placeholder={t(
                'Add an action item or reminder…',
                'Agregar pendiente o recordatorio…',
              )}
              aria-label={t('Add action item or reminder', 'Agregar pendiente o recordatorio')}
            />
            {(draftTitle.trim() || manualKind !== null) && (
              <button
                type="button"
                className={`today-auto-badge${
                  effectiveKind === 'reminder' ? ' is-reminder' : ''
                }`}
                onClick={() =>
                  setManualKind(effectiveKind === 'reminder' ? 'action' : 'reminder')
                }
                title={
                  manualKind
                    ? t('Click to switch type', 'Click para cambiar tipo')
                    : t(
                        'Detected automatically · click to switch',
                        'Detectado automáticamente · click para cambiar',
                      )
                }
              >
                <Icon
                  name={effectiveKind === 'reminder' ? 'bell' : 'arrow-right'}
                  width={10}
                  height={10}
                />
                <span>
                  {effectiveKind === 'reminder'
                    ? t('Reminder', 'Recordatorio')
                    : t('Action', 'Acción')}
                </span>
                {!manualKind && (
                  <small className="today-auto-tag">{t('auto', 'auto')}</small>
                )}
              </button>
            )}
            {draftTitle.trim() && (
              <button type="submit" className="btn btn-primary btn-sm">
                {t('Add', 'Agregar')}
              </button>
            )}
          </div>

          {(composerExpanded || hasComposerMeta) && (
            <div className="today-composer-meta">
              <div className="today-kind-switch" role="group" aria-label={t('Item type', 'Tipo')}>
                <button
                  type="button"
                  className={`today-meta-pill${effectiveKind === 'action' ? ' is-active' : ''}`}
                  onClick={() => setManualKind('action')}
                >
                  <Icon name="arrow-right" width={11} height={11} />
                  {t('Action', 'Acción')}
                </button>
                <button
                  type="button"
                  className={`today-meta-pill${effectiveKind === 'reminder' ? ' is-active' : ''}`}
                  onClick={() => setManualKind('reminder')}
                >
                  <Icon name="bell" width={11} height={11} />
                  {t('Reminder', 'Recordatorio')}
                </button>
              </div>

              <select
                className="today-meta-select"
                value={draftGroupId}
                onChange={(event) => {
                  const next = event.target.value;
                  setDraftGroupId(next);
                  if (next) setManualKind('action');
                }}
                aria-label={t('Group under ticket', 'Agrupar en ticket')}
              >
                <option value="">{t('No ticket', 'Sin ticket')}</option>
                {ticketGroups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.key} · {group.title.slice(0, 40)}
                  </option>
                ))}
              </select>

              <div className="today-date-chips">
                <button
                  type="button"
                  className={`today-meta-pill${draftDueDate === todayKey ? ' is-active' : ''}`}
                  onClick={() =>
                    setDraftDueDate((cur) => (cur === todayKey ? '' : todayKey))
                  }
                >
                  {t('Today', 'Hoy')}
                </button>
                <button
                  type="button"
                  className={`today-meta-pill${draftDueDate === tomorrowKey ? ' is-active' : ''}`}
                  onClick={() =>
                    setDraftDueDate((cur) => (cur === tomorrowKey ? '' : tomorrowKey))
                  }
                >
                  {t('Tomorrow', 'Mañana')}
                </button>
                <input
                  type="date"
                  className="today-meta-input"
                  value={draftDueDate}
                  onChange={(event) => setDraftDueDate(event.target.value)}
                  aria-label={t('Optional date', 'Fecha opcional')}
                />
                <input
                  type="time"
                  className="today-meta-input is-time"
                  value={draftDueTime}
                  onChange={(event) => setDraftDueTime(event.target.value)}
                  aria-label={t('Optional time', 'Hora opcional')}
                />
              </div>

              <button
                type="button"
                className="today-meta-close"
                onClick={() => {
                  setComposerExpanded(false);
                  if (!draftTitle.trim()) {
                    setManualKind(null);
                    setDraftGroupId('');
                    setDraftDueDate('');
                    setDraftDueTime('');
                  }
                }}
                aria-label={t('Hide options', 'Ocultar opciones')}
                title={t('Hide options', 'Ocultar opciones')}
              >
                <Icon name="x" width={12} height={12} />
              </button>
            </div>
          )}
        </form>

        {/* Main stream — NO filter tabs, everything naturally differentiated */}
        <div className="today-stream">
          {loading && !overview && customItems.length === 0 ? (
            <div className="today-skeleton" aria-busy="true" aria-label={t('Loading', 'Cargando')}>
              <div className="today-group"><Skeleton lines={3} height={14} /></div>
              <div className="today-group"><Skeleton lines={4} height={14} /></div>
            </div>
          ) : (
            <>
              {/* Reminders — visually distinct bell cards (no checkboxes!) */}
              {reminders.length > 0 && (
                <section className="today-section">
                  <div className="today-section-head">
                    <h2>{t('Reminders', 'Recordatorios')}</h2>
                    <span className="today-section-count">{reminders.length}</span>
                  </div>
                  <ul className="home-reminder-list">
                    {reminders.map((item) => renderReminderCard(item))}
                  </ul>
                </section>
              )}

              {/* Unlinked action items */}
              {standaloneActions.length > 0 && (
                <section className="today-section">
                  <div className="today-section-head">
                    <h2>{t('Action items', 'Acciones sueltas')}</h2>
                    <span className="today-section-count">{standaloneActions.length}</span>
                  </div>
                  <ul className="today-list">
                    {standaloneActions.map((item) => renderStandaloneAction(item))}
                  </ul>
                </section>
              )}

              {/* Grouped by Ticket / PR — action verb pills + Done on hover (no checkbox wall!) */}
              {visibleTicketGroups.length > 0 && (
                <section className="today-section">
                  <div className="today-section-head">
                    <h2>{t('By ticket & PR', 'Por ticket y PR')}</h2>
                    <span className="today-section-count">{visibleTicketGroups.length}</span>
                  </div>
                  <div className="today-groups">
                    {visibleTicketGroups.map((group) => {
                      const collapsed = collapsedGroups.has(group.id);
                      const linkedCustom = customByGroup.get(group.id) ?? [];
                      const pendingAnalyzed = group.todos.filter(
                        (todo) => !doneTodos.has(todoStorageId(group.id, todo)),
                      );
                      const totalGroupItems = group.todos.length + linkedCustom.length;
                      const doneGroupItems = group.todos.length - pendingAnalyzed.length;
                      const dueBadge = group.dueDate
                        ? formatDueBadge(group.dueDate, null, todayKey, locale, t)
                        : null;
                      const stateMeta = group.state ? STATE_META[group.state] : null;

                      return (
                        <div className="today-group" key={group.id}>
                          <div className="today-group-head">
                            <button
                              type="button"
                              className="today-group-toggle"
                              onClick={() => toggleGroupCollapsed(group.id)}
                              aria-expanded={!collapsed}
                            >
                              <Icon
                                name="chevron-down"
                                width={13}
                                height={13}
                                className={`today-group-chevron${collapsed ? ' is-collapsed' : ''}`}
                              />
                              <span className="today-group-key">
                                <Icon
                                  name={group.kind === 'ticket' ? 'jira' : 'github'}
                                  width={12}
                                  height={12}
                                />
                                {group.key}
                              </span>
                              <span className="today-group-title" title={group.title}>
                                {group.title}
                              </span>
                            </button>

                            <div className="today-group-right">
                              {dueBadge && (
                                <span className={`today-chip is-${dueBadge.tone}`}>
                                  {dueBadge.label}
                                </span>
                              )}
                              {group.status && group.tone && (
                                <span className={`badge badge-${group.tone}`}>
                                  {group.status}
                                </span>
                              )}
                              {!group.status && stateMeta && (
                                <span className={`badge badge-${stateMeta.tone}`}>
                                  {t(stateMeta.label[0], stateMeta.label[1])}
                                </span>
                              )}
                              <span className="today-group-progress">
                                {doneGroupItems}/{totalGroupItems}
                              </span>
                              <button
                                type="button"
                                className="today-row-icon-btn"
                                onClick={() => prefillForGroup(group.id)}
                                title={t('Add action item to {key}', 'Agregar acción a {key}', {
                                  key: group.key,
                                })}
                                aria-label={t('Add action item to {key}', 'Agregar acción a {key}', {
                                  key: group.key,
                                })}
                              >
                                <Icon name="plus" width={12} height={12} />
                              </button>
                              {group.url && (
                                <CopyLinkButton
                                  url={group.url}
                                  label={t('Copy link to {key}', 'Copiar link de {key}', {
                                    key: group.key,
                                  })}
                                />
                              )}
                              <button
                                type="button"
                                className="today-row-icon-btn"
                                onClick={() => openGroupTarget(group)}
                                title={
                                  group.kind === 'ticket'
                                    ? t('Open Jira ticket', 'Abrir ticket de Jira')
                                    : t('Open PR review', 'Abrir PR review')
                                }
                                aria-label={
                                  group.kind === 'ticket'
                                    ? t('Open Jira ticket', 'Abrir ticket de Jira')
                                    : t('Open PR review', 'Abrir PR review')
                                }
                              >
                                <Icon name="external" width={12} height={12} />
                              </button>
                            </div>
                          </div>

                          {!collapsed && (
                            <ul className="today-list is-grouped">
                              {linkedCustom.map((item) => renderStandaloneAction(item))}
                              {pendingAnalyzed.map((todo, idx) => {
                                const meta = todoMeta(todo, t);
                                return (
                                  <li key={`${group.id}-${idx}`} className="home-action-row">
                                    <span className={`home-action-badge is-${meta.tone}`}>
                                      <Icon name={meta.icon} width={11} height={11} />
                                      <span>{meta.label}</span>
                                    </span>
                                    <div className="home-item-body">
                                      <span className="home-item-title">{todo}</span>
                                    </div>
                                    <div className="home-item-actions">
                                      <button
                                        type="button"
                                        className="home-item-done-btn"
                                        onClick={() => toggleTodoDone(group.id, todo)}
                                      >
                                        <Icon name="check" width={11} height={11} />
                                        {t('Done', 'Listo')}
                                      </button>
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {totalPending === 0 && (
                <div className="today-empty">
                  <span className="today-empty-icon">
                    <Icon name="check" width={18} height={18} />
                  </span>
                  <strong>{t('Nothing pending today', 'Nada pendiente por hoy')}</strong>
                  <p>
                    {t(
                      'Write anything above — reminders like “buy coffee” or “call Ana” are detected automatically.',
                      'Escribí arriba: recordatorios como “comprar café” o “llamar a Ana” se detectan solos.',
                    )}
                  </p>
                </div>
              )}

              {/* Completed disclosure */}
              {totalDone > 0 && (
                <section className="today-section is-subtle">
                  <button
                    type="button"
                    className="today-section-toggle"
                    onClick={() => setDoneOpen((open) => !open)}
                    aria-expanded={doneOpen}
                  >
                    <Icon
                      name="chevron-down"
                      width={12}
                      height={12}
                      className={`today-group-chevron${doneOpen ? '' : ' is-collapsed'}`}
                    />
                    <span>{t('Completed', 'Completados')}</span>
                    <span className="today-section-count">{totalDone}</span>
                  </button>
                  {doneOpen && (
                    <ul className="today-list">
                      {doneCustom.map((item) =>
                        item.kind === 'reminder'
                          ? renderReminderCard(item, true)
                          : renderStandaloneAction(item, true),
                      )}
                      {doneTicketTodos.map(({ group, todo }) => (
                        <li key={todoStorageId(group.id, todo)} className="home-action-row is-done">
                          <span className="home-action-type-icon" aria-hidden="true">
                            <Icon name="check" width={12} height={12} />
                          </span>
                          <div className="home-item-body">
                            <span className="home-item-title">{todo}</span>
                            <div className="home-item-tags">
                              <span className="today-chip is-mono">{group.key}</span>
                            </div>
                          </div>
                          <div className="home-item-actions is-visible">
                            <button
                              type="button"
                              className="home-item-done-btn"
                              onClick={() => toggleTodoDone(group.id, todo)}
                            >
                              {t('Undo', 'Deshacer')}
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </div>

      {/* Right column: restored compact calendar + upcoming dated items */}
      <aside className="home-today-side">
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
              if (due && due.length > 0) {
                const firstTicket = due.find((entry) => entry.kind === 'ticket');
                return (
                  <button
                    key={key}
                    type="button"
                    className={`home-calendar-day is-due${
                      outside ? ' is-outside' : ''
                    }${key === todayKey ? ' is-today' : ''}`}
                    title={due.map((entry) => entry.label).join(' · ')}
                    onClick={() => {
                      if (firstTicket) setJiraIssueKey(firstTicket.label);
                      else {
                        setDraftDueDate(key);
                        setComposerExpanded(true);
                        inputRef.current?.focus();
                      }
                    }}
                  >
                    {date.getDate()}
                  </button>
                );
              }
              return (
                <button
                  key={key}
                  type="button"
                  className={`home-calendar-day${
                    outside ? ' is-outside' : ''
                  }${key === todayKey ? ' is-today' : ''}`}
                  title={t('Add item for {date}', 'Agregar ítem para {date}', { date: key })}
                  onClick={() => {
                    setDraftDueDate(key);
                    setComposerExpanded(true);
                    inputRef.current?.focus();
                  }}
                >
                  {date.getDate()}
                </button>
              );
            })}
          </div>

          <section className="home-events">
            <div className="home-events-head">
              <h3>{t('Upcoming dates', 'Próximas fechas')}</h3>
              {upcomingDated.length > 0 && (
                <span className="tab-count">{upcomingDated.length}</span>
              )}
            </div>
            {upcomingDated.length > 0 ? (
              <ul className="home-events-list">
                {upcomingDated.map((event) => {
                  const deltaDays = daysBetween(todayKey, event.dueDate);
                  const dateLabel =
                    deltaDays === 0
                      ? t('Today', 'Hoy')
                      : deltaDays === 1
                        ? t('Tomorrow', 'Mañana')
                        : new Date(`${event.dueDate}T00:00:00`).toLocaleDateString(locale, {
                            day: '2-digit',
                            month: 'short',
                          });
                  return (
                    <li key={event.id} className="home-event">
                      <span
                        className={`home-event-date${deltaDays <= 2 ? ' is-soon' : ''}`}
                      >
                        {dateLabel}
                      </span>
                      <span className="home-event-body">
                        {event.key ? (
                          <button
                            className="home-event-key"
                            type="button"
                            onClick={() => setJiraIssueKey(event.key!)}
                          >
                            {event.key}
                          </button>
                        ) : (
                          <span className="home-event-kind">
                            {event.kind === 'reminder'
                              ? t('Reminder', 'Recordatorio')
                              : t('Action', 'Acción')}
                            {event.dueTime ? ` · ${event.dueTime}` : ''}
                          </span>
                        )}
                        <span className="home-event-summary">{event.title}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="home-events-empty">
                {t(
                  'No dated items yet. Click any day to add one.',
                  'Sin fechas próximas. Tocá cualquier día para agregar una.',
                )}
              </p>
            )}
          </section>
        </section>
      </aside>

      {jiraIssueKey && (
        <IssueDetailPanel
          key={jiraIssueKey}
          issueKey={jiraIssueKey}
          accountId={jiraAccountId}
          onClose={() => setJiraIssueKey(null)}
          onUpdated={handleIssueUpdated}
        />
      )}
    </div>
  );
}
