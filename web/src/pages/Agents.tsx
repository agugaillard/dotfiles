import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useSearchParams } from 'react-router-dom';
import { Skeleton } from '../components';
import { BrandIcon, type BrandIconName } from '../brandIcons';
import { Icon } from '../icons';
import {
  api,
  formatAge,
  modelLabel,
  type OrcaAgent,
  type OrcaAgentConversation,
  type OrcaAgentDiffStats,
  type OrcaAgentEntry,
  type OrcaAgentModel,
  type OrcaAgentQuestionPrompt,
  type OrcaAgentRunningCommand,
  type OrcaInstalledAgent,
  type OrcaProject,
  type OrcaQueuedMessage,
  type OrcaWorkspaceSummary,
} from '../lib/api';
import { useAppSettings } from '../lib/appSettings';
import { useI18n } from '../lib/i18n';
import { AgentMessageContent } from '../AgentMessage';
import { useNotifications } from '../Notifications';
import {
  parseOrcaFilters,
  projectMatchesFilters,
} from '../lib/orcaFilters';
import {
  activeProfileId,
  clearOrcaView,
  lastOrcaView,
  profileStorageKey,
  rememberOrcaSession,
  rememberOrcaView,
} from '../lib/profile';
import { useSetViewContext, type ViewContext } from '../lib/viewContext';
import { useFloatingChats } from '../FloatingChats';
import {
  SkillComposer,
  type SkillComposerHandle,
} from '../orca/SkillComposer';
import { useSkillSlashAutocomplete } from '../orca/SkillSlashMenu';
import {
  cleanComposerText,
  extractSkillReferences,
} from '../orca/skillTokens';
import { useTheme } from '../theme';
import { useUI } from '../ui';
import { TerminalSession } from './Terminal';
import { OrcaProjectModal, OrcaWorkspaceModal } from './OrcaWorkspaces';

const COLLAPSED_PROJECTS_KEY = profileStorageKey('xj-orca-collapsed-projects');
const PROJECT_ORDER_KEY = profileStorageKey('xj-orca-project-order');
const ARCHIVED_PROJECTS_KEY = profileStorageKey('xj-orca-archived-projects');
const ARCHIVED_COLLAPSED_KEY = profileStorageKey('xj-orca-archived-collapsed');
const PROJECTS_CACHE_KEY = profileStorageKey('xj-orca-projects-cache-v1');
const AGENTS_CACHE_KEY = profileStorageKey('xj-orca-agents-cache-v1');
const LAUNCH_MODELS_KEY = profileStorageKey('xj-orca-launch-models');
const INSTALLED_AGENTS_CACHE_KEY = profileStorageKey(
  'xj-orca-installed-agents-cache-v1',
);
const LAUNCH_MODELS_CACHE_KEY = profileStorageKey(
  'xj-orca-launch-models-cache-v1',
);
const RAIL_WIDTH_KEY = profileStorageKey('xj-orca-rail-width');
const RAIL_VIEW_KEY = profileStorageKey('xj-orca-rail-view');

const DEFAULT_RAIL_WIDTH = 276;
const MIN_RAIL_WIDTH = 224;
const MAX_RAIL_WIDTH = 420;

function readRailWidth(): number {
  try {
    const raw = Number(localStorage.getItem(RAIL_WIDTH_KEY));
    if (Number.isFinite(raw) && raw >= MIN_RAIL_WIDTH && raw <= MAX_RAIL_WIDTH) {
      return raw;
    }
  } catch {
    // ignore
  }
  return DEFAULT_RAIL_WIDTH;
}

function readRailView(): 'workspaces' | 'sessions' {
  try {
    return localStorage.getItem(RAIL_VIEW_KEY) === 'sessions'
      ? 'sessions'
      : 'workspaces';
  } catch {
    return 'workspaces';
  }
}

function readCachedProjects(): OrcaProject[] {
  try {
    const raw = localStorage.getItem(PROJECTS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is OrcaProject =>
            !!item &&
            typeof item === 'object' &&
            typeof (item as OrcaProject).id === 'string' &&
            typeof (item as OrcaProject).path === 'string' &&
            Array.isArray((item as OrcaProject).workspaces),
        )
      : [];
  } catch {
    return [];
  }
}

function writeCachedProjects(projects: OrcaProject[]): void {
  try {
    localStorage.setItem(PROJECTS_CACHE_KEY, JSON.stringify(projects));
  } catch {
    // ignore storage failures
  }
}

function readCachedAgents(): OrcaAgent[] {
  try {
    const raw = localStorage.getItem(AGENTS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is OrcaAgent =>
            !!item &&
            typeof item === 'object' &&
            typeof (item as OrcaAgent).id === 'string' &&
            typeof (item as OrcaAgent).agent === 'string' &&
            typeof (item as OrcaAgent).state === 'string',
        )
      : [];
  } catch {
    return [];
  }
}

function writeCachedAgents(agents: OrcaAgent[]): void {
  try {
    localStorage.setItem(AGENTS_CACHE_KEY, JSON.stringify(agents));
  } catch {
    // ignore storage failures
  }
}

function readSavedLaunchModels(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LAUNCH_MODELS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        ([k, v]) => typeof k === 'string' && typeof v === 'string' && v.trim(),
      ),
    ) as Record<string, string>;
  } catch {
    return {};
  }
}

function writeSavedLaunchModel(agent: string, modelId: string): void {
  try {
    const current = readSavedLaunchModels();
    current[agent] = modelId;
    localStorage.setItem(LAUNCH_MODELS_KEY, JSON.stringify(current));
  } catch {
    // no localStorage
  }
}

function readCachedInstalledAgents(): OrcaInstalledAgent[] {
  try {
    const raw = localStorage.getItem(INSTALLED_AGENTS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is OrcaInstalledAgent =>
            !!item &&
            typeof item === 'object' &&
            typeof (item as OrcaInstalledAgent).id === 'string' &&
            typeof (item as OrcaInstalledAgent).name === 'string',
        )
      : [];
  } catch {
    return [];
  }
}

function writeCachedInstalledAgents(agents: OrcaInstalledAgent[]): void {
  try {
    localStorage.setItem(INSTALLED_AGENTS_CACHE_KEY, JSON.stringify(agents));
  } catch {
    // ignore storage failures
  }
}

function launchModelsCacheKey(
  agent: string,
  workspaceId: string,
  environment: string | null,
): string {
  return `${agent}\u0000${workspaceId}\u0000${environment ?? ''}`;
}

function readModelsCache(): Record<string, OrcaAgentModel[]> {
  try {
    const raw = localStorage.getItem(LAUNCH_MODELS_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).flatMap(
        ([key, value]) => {
          if (!Array.isArray(value)) return [];
          const models = value.filter(
            (item): item is OrcaAgentModel =>
              !!item &&
              typeof item === 'object' &&
              typeof (item as OrcaAgentModel).id === 'string' &&
              typeof (item as OrcaAgentModel).label === 'string',
          );
          return models.length > 0 ? [[key, models]] : [];
        },
      ),
    ) as Record<string, OrcaAgentModel[]>;
  } catch {
    return {};
  }
}

function readCachedLaunchModels(
  agent: string,
  workspaceId: string,
  environment: string | null,
): OrcaAgentModel[] {
  return (
    readModelsCache()[launchModelsCacheKey(agent, workspaceId, environment)] ??
    []
  );
}

function writeCachedLaunchModels(
  agent: string,
  workspaceId: string,
  environment: string | null,
  models: OrcaAgentModel[],
): void {
  if (models.length === 0) return;
  try {
    const cache = readModelsCache();
    cache[launchModelsCacheKey(agent, workspaceId, environment)] = models;
    const entries = Object.entries(cache).slice(-80);
    localStorage.setItem(
      LAUNCH_MODELS_CACHE_KEY,
      JSON.stringify(Object.fromEntries(entries)),
    );
  } catch {
    // ignore storage failures
  }
}

function readProjectOrder(): string[] {
  try {
    const raw = localStorage.getItem(PROJECT_ORDER_KEY);
    if (raw === null) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

function readCollapsedProjects(): Set<string> {
  try {
    const raw = localStorage.getItem(COLLAPSED_PROJECTS_KEY);
    if (raw === null) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? new Set(parsed.filter((item): item is string => typeof item === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

function readArchivedProjects(): Set<string> {
  try {
    const raw = localStorage.getItem(ARCHIVED_PROJECTS_KEY);
    if (raw === null) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? new Set(parsed.filter((item): item is string => typeof item === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

function readArchivedCollapsed(): boolean {
  try {
    return localStorage.getItem(ARCHIVED_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.closest('.terminal-host') || target.closest('.cm-editor')) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

type Selection =
  | { kind: 'none' }
  | { kind: 'workspace'; projectId: string; workspaceId: string }
  | { kind: 'session'; agentId: string };

type RailView = 'workspaces' | 'sessions';

type GroupedEntry =
  | {
      kind: 'message';
      entry: OrcaAgentEntry;
      key: string;
      cancelledWithoutReply?: boolean;
    }
  | { kind: 'interrupted'; key: string }
  | { kind: 'prompt'; entry: OrcaAgentEntry; key: string }
  | { kind: 'other'; entry: OrcaAgentEntry; key: string }
  | { kind: 'tool-group'; items: OrcaAgentEntry[]; key: string };

const WORKSPACE_STATUSES = [
  { id: 'todo', en: 'To do', es: 'Por hacer' },
  { id: 'in-progress', en: 'In progress', es: 'En progreso' },
  { id: 'in-review', en: 'In review', es: 'En revisión' },
  { id: 'completed', en: 'Completed', es: 'Completado' },
] as const;

function stripMarkdown(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/```[a-z0-9_-]*\s*/gi, '')
    .replace(/```/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[`*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function providerMeta(agent: string): {
  label: string;
  brand: BrandIconName | null;
  tone: string;
} {
  const key = agent.trim().toLowerCase();
  if (key.includes('antigravity')) {
    return {
      label: 'Antigravity',
      brand: 'antigravity',
      tone: 'provider-antigravity',
    };
  }
  if (key.includes('opencode')) {
    return { label: 'OpenCode', brand: 'opencode', tone: 'provider-opencode' };
  }
  if (key.includes('copilot')) {
    return { label: 'Copilot', brand: 'copilot', tone: 'provider-copilot' };
  }
  if (key.includes('codex')) {
    return { label: 'Codex', brand: 'codex', tone: 'provider-codex' };
  }
  if (key.includes('claude')) {
    return { label: 'Claude', brand: 'claude', tone: 'provider-claude' };
  }
  if (key.includes('hermes')) {
    return { label: 'Hermes', brand: 'hermes', tone: 'provider-hermes' };
  }
  if (key === 'dsh' || key.includes('deepseek')) {
    return { label: 'DSH', brand: 'deepseek', tone: 'provider-deepseek' };
  }
  return { label: agent || 'agent', brand: null, tone: 'provider-default' };
}

function ProviderBadge({
  agent,
  size = 'sm',
  bare = false,
}: {
  agent: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  bare?: boolean;
}) {
  const meta = providerMeta(agent);
  const iconPx =
    size === 'xs' ? 13 : size === 'md' ? 16 : size === 'lg' ? 22 : 14;
  return (
    <span
      className={`orca-provider-tag is-${size} ${meta.tone}${bare ? ' is-bare' : ''}`}
      title={meta.label}
      aria-label={meta.label}
    >
      {meta.brand ? (
        <BrandIcon name={meta.brand} width={iconPx} height={iconPx} />
      ) : (
        <Icon name="bot" width={iconPx - 1} height={iconPx - 1} />
      )}
    </span>
  );
}

function stateTone(state: string): 'is-working' | 'is-error' | 'is-done' {
  const value = state.toLowerCase();
  if (value === 'working' || value === 'running') return 'is-working';
  if (
    value.includes('error') ||
    value.includes('fail') ||
    value.includes('block')
  ) {
    return 'is-error';
  }
  return 'is-done';
}

function workspaceStatusLabel(
  status: string,
  t: ReturnType<typeof useI18n>['t'],
): string {
  const match = WORKSPACE_STATUSES.find((item) => item.id === status);
  if (match) return t(match.en, match.es);
  return status || t('In progress', 'En progreso');
}

function workspaceStatusTone(status: string): string {
  if (status === 'completed') return 'status-completed';
  if (status === 'in-review') return 'status-review';
  if (status === 'todo') return 'status-todo';
  return 'status-progress';
}

function agentTitle(agent: OrcaAgent): string {
  return agent.title || agent.workspace || agent.repo || agent.agent;
}

function shortRelativeTime(
  iso: string | null | undefined,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (!iso) return '';
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return '';
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 45) return t('now', 'ahora');
  return formatAge(seconds);
}

function relativeTime(
  iso: string | null | undefined,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (!iso) return '';
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return '';
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 45) return t('just now', 'recién');
  return t('{age} ago', 'hace {age}', { age: formatAge(seconds) });
}

function vscodeHref(localPath: string): string {
  const normalized = localPath.trim();
  if (!normalized) return '#';
  const encoded = normalized.split('/').map(encodeURIComponent).join('/');
  return `vscode://file${normalized.startsWith('/') ? '' : '/'}${encoded}`;
}

function compactPath(fullPath: string): string {
  return fullPath.replace(/^\/Users\/[^/]+/, '~');
}

function notificationSessionId(href: string): string | null {
  try {
    const url = new URL(href, 'http://localhost');
    if (url.pathname === '/orca' || url.pathname === '/agents') {
      return url.searchParams.get('id');
    }
    const match = url.pathname.match(/^\/(?:orca|agents)\/([^/]+)$/);
    return match ? decodeURIComponent(match[1] ?? '') : null;
  } catch {
    return null;
  }
}

function groupConversationEntries(
  entries: OrcaAgentEntry[],
  showToolCalls = true,
): GroupedEntry[] {
  const out: GroupedEntry[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry) continue;
    if (entry.kind === 'tool') {
      if (!showToolCalls) continue;
      const last = out[out.length - 1];
      if (last && last.kind === 'tool-group') {
        last.items.push(entry);
      } else {
        out.push({ kind: 'tool-group', items: [entry], key: `tools-${i}` });
      }
      continue;
    }
    if (entry.kind === 'message') {
      out.push({ kind: 'message', entry, key: `msg-${i}` });
      continue;
    }
    if (entry.kind === 'question' || entry.kind === 'approval') {
      out.push({ kind: 'prompt', entry, key: `prompt-${i}` });
      continue;
    }
    if (entry.kind === 'interrupted') {
      const last = out[out.length - 1];
      if (last && last.kind === 'message' && last.entry.role === 'user') {
        last.cancelledWithoutReply = true;
      } else if (last?.kind !== 'interrupted') {
        out.push({ kind: 'interrupted', key: `interrupted-${i}` });
      }
      continue;
    }
    if (entry.text) {
      out.push({ kind: 'other', entry, key: `other-${i}` });
    }
  }
  return out;
}

function ToolCallGroup({
  items,
  defaultExpanded,
}: {
  items: OrcaAgentEntry[];
  defaultExpanded: boolean;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(defaultExpanded);

  useEffect(() => {
    setExpanded(defaultExpanded);
  }, [defaultExpanded]);

  const toolSummaryChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      const name = item.name || t('tool', 'herramienta');
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return [...counts.entries()];
  }, [items, t]);

  const hasRunning = items.some((item) =>
    ['running', 'pending', 'working', 'in_progress'].includes(
      item.state.toLowerCase(),
    ),
  );
  const hasError = items.some((item) =>
    ['error', 'failed'].includes(item.state.toLowerCase()),
  );

  const visibleChips = toolSummaryChips.slice(0, 4);
  const overflowCount = Math.max(0, toolSummaryChips.length - visibleChips.length);

  return (
    <div
      className={`orca-tool-group${expanded ? ' is-open' : ''}${
        hasRunning ? ' is-running' : hasError ? ' is-error' : ''
      }`}
    >
      <button
        type="button"
        className="orca-tool-group-toggle"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
      >
        <Icon
          name={expanded ? 'chevron-down' : 'chevron-right'}
          width={11}
          height={11}
          className="orca-tool-group-chevron"
        />
        <span
          className={`orca-tool-group-indicator${
            hasRunning ? ' is-working' : hasError ? ' is-error' : ' is-done'
          }`}
          aria-hidden="true"
        >
          {hasRunning ? (
            <span className="orca-status-spinner is-xs" />
          ) : hasError ? (
            <Icon name="x" width={10} height={10} />
          ) : (
            <Icon name="terminal" width={11} height={11} />
          )}
        </span>
        <span className="orca-tool-group-count">
          {items.length === 1
            ? t('1 tool call', '1 herramienta')
            : t('{count} tool calls', '{count} herramientas', {
                count: items.length,
              })}
        </span>
        <span className="orca-tool-group-chips">
          {visibleChips.map(([name, count]) => (
            <span className="orca-tool-chip" key={name}>
              <span>{name}</span>
              {count > 1 && <span className="orca-tool-chip-mult">×{count}</span>}
            </span>
          ))}
          {overflowCount > 0 && (
            <span className="orca-tool-chip is-more">+{overflowCount}</span>
          )}
        </span>
        {(hasRunning || hasError) && (
          <span
            className={`orca-pill-mini${hasRunning ? ' is-working' : ' is-error'}`}
          >
            {hasRunning ? t('running', 'en curso') : t('error', 'error')}
          </span>
        )}
      </button>

      {expanded && (
        <div className="orca-tool-group-list">
          {items.map((item, idx) => {
            const tone = stateTone(item.state || '');
            return (
              <div className="orca-tool-item" key={`${item.name}-${idx}`}>
                <span className={`orca-tool-timeline-dot ${tone}`} aria-hidden="true" />
                <span className="orca-tool-item-name">
                  {item.name || t('Tool call', 'Herramienta')}
                </span>
                {item.state && (
                  <span className={`orca-tool-item-state ${tone}`}>
                    {item.state}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function promptQuestionBody(question: OrcaAgentQuestionPrompt): string {
  const text = question.question.trim();
  const header = question.header.trim();
  const parts = text
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts[0]?.toLowerCase() === 'questions') parts.shift();
  if (header && parts[0] === header) parts.shift();
  return parts.join('\n\n') || text;
}

function promptResolutionLabels(entry: OrcaAgentEntry): string[] {
  const resolution = entry.question?.resolution ?? entry.approval?.resolution;
  if (!resolution) return [];
  if (entry.kind === 'approval') {
    const optionId = resolution.selectedOptionId;
    if (!optionId) return [];
    const option = entry.approval?.options.find((item) => item.id === optionId);
    return [option?.label ?? optionId];
  }
  const labels: string[] = [];
  for (const answer of resolution.answers) {
    const question = entry.question?.questions.find(
      (item) => item.id === answer.questionId,
    );
    for (const optionId of answer.optionIds) {
      labels.push(
        question?.options.find((item) => item.id === optionId)?.label ??
          optionId,
      );
    }
    if (answer.other) labels.push(answer.other);
  }
  if (labels.length === 0 && resolution.selectedOptionId) {
    const optionId = resolution.selectedOptionId;
    labels.push(
      entry.question?.options.find((item) => item.id === optionId)?.label ??
        optionId,
    );
  }
  return labels;
}

function AgentPromptCard({
  entry,
  agentId,
  environment,
  onResponded,
}: {
  entry: OrcaAgentEntry;
  agentId: string;
  environment: string | null;
  onResponded: () => void;
}) {
  const { t } = useI18n();
  const questions = entry.question?.questions ?? [];
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSelected({});
    setOther({});
    setBusy(false);
    setError(null);
  }, [entry.itemId, entry.revision]);

  const resolution = entry.question?.resolution ?? entry.approval?.resolution;
  const pending = !resolution || resolution.state === 'pending';
  const labels = promptResolutionLabels(entry);
  const skippedPrompt =
    entry.kind === 'question' &&
    !pending &&
    resolution?.state !== 'cancelled' &&
    labels.length === 0;
  const title =
    entry.kind === 'approval'
      ? entry.approval?.title ?? entry.text
      : questions.length === 1
        ? questions[0]?.header || t('Question', 'Pregunta')
        : t('Agent has questions', 'El agente tiene preguntas');
  const subtitle =
    entry.kind === 'approval'
      ? [entry.approval?.toolName, entry.approval?.description]
          .filter(Boolean)
          .join(' · ')
      : '';
  const hasAnswer = (question: OrcaAgentQuestionPrompt) =>
    (selected[question.id]?.length ?? 0) > 0 ||
    (other[question.id]?.trim().length ?? 0) > 0;
  const hasSkippableQuestion = questions.some(
    (question) => question.skippable === true,
  );
  const requiredAnswered = questions.every(
    (question) => question.skippable === true || hasAnswer(question),
  );
  const answered = requiredAnswered && questions.some(hasAnswer);
  const canSkip = hasSkippableQuestion && requiredAnswered;

  const toggleOption = (question: OrcaAgentQuestionPrompt, optionId: string) => {
    setSelected((current) => {
      const active = current[question.id] ?? [];
      if (question.multiSelect) {
        return {
          ...current,
          [question.id]: active.includes(optionId)
            ? active.filter((id) => id !== optionId)
            : [...active, optionId],
        };
      }
      return {
        ...current,
        [question.id]: active[0] === optionId ? [] : [optionId],
      };
    });
  };

  const write = async (payload: {
    optionId?: string;
    answers?: { questionId: string; optionIds: string[]; other?: string }[];
  }) => {
    if (!entry.itemId || !entry.revision) {
      setError(
        t(
          'This prompt is no longer actionable. Refresh the chat.',
          'Este prompt ya no se puede responder. Recargá el chat.',
        ),
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.agents.respondPrompt(agentId, {
        kind: entry.kind === 'approval' ? 'approval' : 'question',
        itemId: entry.itemId,
        expectedRevision: entry.revision,
        ...payload,
        ...(environment ? { environment } : {}),
      });
      if (!result.ok) {
        setError(
          result.error ||
            t('Could not send the answer.', 'No se pudo enviar la respuesta.'),
        );
        return;
      }
      onResponded();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not send the answer.', 'No se pudo enviar la respuesta.'),
      );
    } finally {
      setBusy(false);
    }
  };

  const submitQuestion = (skipOptional = false) => {
    if (busy) return;
    if (skipOptional ? !canSkip : !answered) return;
    void write({
      answers: questions.map((question) => {
        const optionIds = selected[question.id] ?? [];
        const text = (other[question.id] ?? '').trim();
        if (optionIds.length === 0 && !text) {
          return { questionId: question.id, optionIds: [] };
        }
        return {
          questionId: question.id,
          optionIds,
          ...(text ? { other: text } : {}),
        };
      }),
    });
  };

  return (
    <section
      className={`orca-prompt-card is-${entry.kind}${
        pending ? '' : ' is-resolved'
      }`}
    >
      <header className="orca-prompt-head">
        <span className="orca-prompt-icon" aria-hidden="true">
          <Icon
            name={entry.kind === 'approval' ? 'lock' : 'sparkles'}
            width={13}
            height={13}
          />
        </span>
        <div className="orca-prompt-heading">
          <span className="orca-prompt-kicker">
            {entry.kind === 'approval'
              ? t('Permission request', 'Solicitud de permiso')
              : t('Input needed', 'Respuesta requerida')}
          </span>
          <strong>{title}</strong>
          {subtitle && <span className="orca-prompt-subtitle">{subtitle}</span>}
        </div>
        <span
          className={`orca-prompt-status${pending ? ' is-pending' : ' is-done'}`}
        >
          {pending
            ? t('Needs you', 'Te necesita')
            : resolution?.state === 'cancelled'
              ? t('Cancelled', 'Cancelada')
              : skippedPrompt
                ? t('Skipped', 'Saltada')
                : t('Answered', 'Respondida')}
        </span>
      </header>

      {entry.kind === 'approval' && entry.approval?.detail && (
        <pre className="orca-prompt-detail">{entry.approval.detail}</pre>
      )}

      {pending ? (
        entry.kind === 'approval' ? (
          <div className="orca-prompt-options">
            {entry.approval?.options.map((option) => {
              const danger = /reject|deny|decline|cancel/i.test(
                `${option.intent ?? ''} ${option.label}`,
              );
              const positive = /accept|allow|approve/i.test(
                `${option.intent ?? ''} ${option.label}`,
              );
              return (
                <button
                  key={option.id}
                  type="button"
                  className={`orca-prompt-option${
                    danger ? ' is-danger' : positive ? ' is-positive' : ''
                  }`}
                  disabled={busy}
                  onClick={() => void write({ optionId: option.id })}
                >
                  <span className="orca-prompt-option-copy">
                    <strong>{option.label}</strong>
                    {option.description && <small>{option.description}</small>}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="orca-prompt-questions">
            {questions.map((question) => {
              const body = promptQuestionBody(question);
              const active = selected[question.id] ?? [];
              const needsText =
                question.options.length === 0 ||
                Boolean(question.freeTextQuestionId);
              return (
                <div className="orca-prompt-question" key={question.id}>
                  <div className="orca-prompt-question-head">
                    <strong>{question.header}</strong>
                    {question.multiSelect && (
                      <span>
                        {t('Select all that apply', 'Podés elegir varias')}
                      </span>
                    )}
                  </div>
                  {body && <p>{body}</p>}
                  {question.options.length > 0 && (
                    <div className="orca-prompt-options">
                      {question.options.map((option) => {
                        const isActive = active.includes(option.id);
                        return (
                          <button
                            key={option.id}
                            type="button"
                            className={`orca-prompt-option${
                              isActive ? ' is-selected' : ''
                            }`}
                            aria-pressed={isActive}
                            onClick={() => toggleOption(question, option.id)}
                          >
                            <span
                              className={`orca-prompt-option-mark${
                                question.multiSelect ? ' is-check' : ' is-radio'
                              }`}
                              aria-hidden="true"
                            >
                              {isActive && (
                                <Icon name="check" width={9} height={9} />
                              )}
                            </span>
                            <span className="orca-prompt-option-copy">
                              <strong>{option.label}</strong>
                              {option.description && (
                                <small>{option.description}</small>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {needsText && (
                    <textarea
                      className="orca-prompt-input"
                      rows={2}
                      value={other[question.id] ?? ''}
                      placeholder={t('Type an answer…', 'Escribí una respuesta…')}
                      disabled={busy}
                      onChange={(event) =>
                        setOther((current) => ({
                          ...current,
                          [question.id]: event.target.value,
                        }))
                      }
                    />
                  )}
                </div>
              );
            })}
            <div className="orca-prompt-actions">
              <span className="orca-prompt-hint">
                {answered
                  ? t(
                      'Your answer continues the agent’s turn.',
                      'Tu respuesta continúa el turno del agente.',
                    )
                  : canSkip
                    ? t(
                        'Pick an option, write an answer, or skip.',
                        'Elegí una opción, escribí una respuesta o saltá.',
                      )
                    : t(
                        'Pick an option or write an answer.',
                        'Elegí una opción o escribí una respuesta.',
                      )}
              </span>
              <div className="orca-prompt-action-buttons">
                {hasSkippableQuestion && (
                  <button
                    type="button"
                    className="btn orca-prompt-skip-btn"
                    disabled={busy || !canSkip}
                    onClick={() => submitQuestion(true)}
                  >
                    {t('Skip', 'Saltar')}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || !answered}
                  onClick={() => submitQuestion()}
                >
                  {busy ? t('Sending…', 'Enviando…') : t('Answer', 'Responder')}
                </button>
              </div>
            </div>
          </div>
        )
      ) : (
        <div className="orca-prompt-resolution">
          <Icon
            name={resolution?.state === 'cancelled' || skippedPrompt ? 'x' : 'check'}
            width={12}
            height={12}
          />
          <span>
            {labels.length > 0
              ? labels.join(' · ')
              : resolution?.state === 'cancelled'
                ? t('Cancelled', 'Cancelada')
                : skippedPrompt
                  ? t('Skipped', 'Saltada')
                  : t('Answered', 'Respondida')}
          </span>
        </div>
      )}

      {error && <div className="alert orca-prompt-error">{error}</div>}
    </section>
  );
}

function LiveDiffSummary({ stats }: { stats: OrcaAgentDiffStats }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (stats.added === 0 && stats.removed === 0) return null;
  const visible = open ? stats.files.slice(0, 20) : [];
  return (
    <div className={`orca-live-diff${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="orca-live-diff-toggle"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title={t('Files edited in this turn', 'Archivos editados en este turno')}
      >
        <Icon name="file" width={11} height={11} />
        <span className="orca-live-diff-files">
          {stats.files.length === 1
            ? t('1 file', '1 archivo')
            : t('{count} files', '{count} archivos', {
                count: stats.files.length,
              })}
        </span>
        <span className="orca-live-diff-added">
          +{stats.added.toLocaleString()}
        </span>
        <span className="orca-live-diff-removed">
          −{stats.removed.toLocaleString()}
        </span>
        <Icon
          name={open ? 'chevron-down' : 'chevron-right'}
          width={11}
          height={11}
        />
      </button>
      {open && (
        <div className="orca-live-diff-list">
          {visible.map((file) => {
            const total = Math.max(1, file.added + file.removed);
            const addPct = Math.round((file.added / total) * 100);
            return (
              <div
                className="orca-live-diff-file"
                key={file.path}
                title={file.path}
              >
                <span className="orca-live-diff-path">
                  {compactPath(file.path)}
                </span>
                <span className="orca-live-diff-bar" aria-hidden="true">
                  <span
                    className="orca-live-diff-bar-add"
                    style={{ width: `${addPct}%` }}
                  />
                </span>
                <span className="orca-live-diff-nums">
                  <span className="orca-live-diff-added">+{file.added}</span>
                  <span className="orca-live-diff-removed">−{file.removed}</span>
                </span>
              </div>
            );
          })}
          {stats.files.length > visible.length && (
            <div className="orca-live-diff-more">
              +{stats.files.length - visible.length} {t('more', 'más')}
            </div>
          )}
          {stats.truncated && (
            <div className="orca-live-diff-more">
              {t('Partial diff', 'Diff parcial')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function RunningCommands({
  commands,
}: {
  commands: OrcaAgentRunningCommand[];
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (commands.length === 0) return null;
  return (
    <div className={`orca-running-commands${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="orca-running-commands-toggle"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title={commands.map((command) => command.label).join('\n')}
      >
        <span className="orca-running-commands-dot" aria-hidden="true" />
        <Icon name="terminal" width={11} height={11} />
        <span className="orca-running-commands-label">
          {commands.length === 1
            ? t('1 command running', '1 comando corriendo')
            : t('{count} commands running', '{count} comandos corriendo', {
                count: commands.length,
              })}
        </span>
        <Icon
          name={open ? 'chevron-down' : 'chevron-right'}
          width={11}
          height={11}
        />
      </button>
      {open && (
        <div className="orca-running-commands-list">
          {commands.map((command) => (
            <div
              className="orca-running-commands-item"
              key={command.id}
              title={command.label}
            >
              <span
                className={`orca-running-commands-state${
                  command.source === 'background' ? ' is-background' : ''
                }`}
              >
                {command.source === 'background'
                  ? t('bg', '2do plano')
                  : t('live', 'en curso')}
              </span>
              <span className="orca-running-commands-command">
                {command.label}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function WorkspaceStatusMenu({
  status,
  disabled,
  onSelect,
}: {
  status: string;
  disabled: boolean;
  onSelect: (nextStatus: string) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const tone = workspaceStatusTone(status);

  return (
    <div className="orca-popover-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`orca-ws-status-pill ${tone}${open ? ' is-open' : ''}`}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title={t('Change workspace status', 'Cambiar estado del workspace')}
      >
        <span className={`orca-status-dot sm ${tone}`} />
        <span>{workspaceStatusLabel(status, t)}</span>
        <Icon name="chevron-down" width={11} height={11} />
      </button>

      {open && (
        <div className="orca-popover-menu" role="menu">
          <div className="orca-popover-head">
            {t('Workspace status', 'Estado del workspace')}
          </div>
          <div className="orca-popover-list">
            {WORKSPACE_STATUSES.map((item) => {
              const active = (status || 'in-progress') === item.id;
              const itemTone = workspaceStatusTone(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  className={`orca-popover-item${active ? ' is-active' : ''}`}
                  onClick={() => {
                    setOpen(false);
                    if (!active) onSelect(item.id);
                  }}
                >
                  <span className={`orca-status-dot sm ${itemTone}`} />
                  <span className="orca-popover-item-label">
                    {t(item.en, item.es)}
                  </span>
                  {active && <Icon name="check" width={12} height={12} />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function AddProjectMenu({
  onSelect,
}: {
  onSelect: (mode: 'new' | 'existing') => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="orca-popover-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`orca-rail-icon-btn${open ? ' is-open' : ''}`}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title={t('Add project', 'Agregar proyecto')}
        aria-label={t('Add project', 'Agregar proyecto')}
      >
        <Icon name="plus" width={14} height={14} />
      </button>

      {open && (
        <div className="orca-popover-menu is-align-right" role="menu">
          <div className="orca-popover-head">
            {t('Projects', 'Proyectos')}
          </div>
          <div className="orca-popover-list">
            <button
              type="button"
              role="menuitem"
              className="orca-popover-item"
              onClick={() => {
                setOpen(false);
                onSelect('new');
              }}
            >
              <Icon name="plus" width={13} height={13} />
              <span className="orca-popover-item-label">
                {t('New Git repository', 'Nuevo repo Git')}
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="orca-popover-item"
              onClick={() => {
                setOpen(false);
                onSelect('existing');
              }}
            >
              <Icon name="folder" width={13} height={13} />
              <span className="orca-popover-item-label">
                {t('Import local folder', 'Importar carpeta local')}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function AgentPickerMenu({
  agents,
  selectedId,
  disabled,
  onSelect,
}: {
  agents: OrcaInstalledAgent[];
  selectedId: string;
  disabled: boolean;
  onSelect: (id: string) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const current = agents.find((a) => a.id === selectedId) ?? agents[0] ?? null;

  return (
    <div className="orca-popover-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`orca-picker-trigger is-agent${open ? ' is-open' : ''}`}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={t('Choose agent', 'Elegir agente')}
      >
        {current && <ProviderBadge agent={current.id} size="xs" bare />}
        <span className="orca-picker-trigger-label">
          {current?.name ?? t('Agent', 'Agente')}
        </span>
        <Icon name="chevron-down" width={11} height={11} />
      </button>

      {open && (
        <div className="orca-popover-menu orca-agent-menu" role="menu">
          <div className="orca-popover-head">{t('Agent', 'Agente')}</div>
          <div className="orca-popover-list">
            {agents.map((item) => {
              const active = item.id === selectedId;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  className={`orca-popover-item${active ? ' is-active' : ''}`}
                  onClick={() => {
                    setOpen(false);
                    onSelect(item.id);
                  }}
                >
                  <ProviderBadge agent={item.id} size="xs" bare />
                  <span className="orca-popover-item-label">{item.name}</span>
                  {item.isDefault && (
                    <span className="orca-popover-tag">
                      {t('Default', 'Default')}
                    </span>
                  )}
                  {active && <Icon name="check" width={12} height={12} />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function ModelPickerMenu({
  models,
  selectedId,
  disabled,
  loading,
  onSelect,
}: {
  models: OrcaAgentModel[];
  selectedId: string;
  disabled: boolean;
  loading: boolean;
  onSelect: (id: string) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setFilter('');
      return;
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    const onDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const current = models.find((m) => m.id === selectedId) ?? models[0] ?? null;
  const filteredModels = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) =>
        m.label.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        (m.description ?? '').toLowerCase().includes(q),
    );
  }, [models, filter]);

  if (loading) {
    return (
      <span className="orca-launch-model-loading">
        <span className="orca-status-spinner is-xs" aria-hidden="true" />
        {t('Loading models…', 'Cargando modelos…')}
      </span>
    );
  }

  if (models.length === 0) {
    return (
      <span className="orca-launch-note">
        {t('Model managed in Orca', 'Modelo gestionado en Orca')}
      </span>
    );
  }

  return (
    <div className="orca-popover-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`orca-picker-trigger orca-model-trigger${open ? ' is-open' : ''}`}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title={current?.label}
      >
        <Icon name="sparkles" width={11} height={11} />
        <span className="orca-picker-trigger-label">
          {current?.label ?? t('Select model', 'Elegir modelo')}
        </span>
        <Icon name="chevron-down" width={11} height={11} />
      </button>

      {open && (
        <div className="orca-popover-menu orca-model-menu" role="menu">
          {models.length > 7 && (
            <div className="orca-popover-search">
              <Icon name="search" width={12} height={12} />
              <input
                ref={inputRef}
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder={t('Filter models…', 'Filtrar modelos…')}
              />
            </div>
          )}
          <div className="orca-popover-list">
            {filteredModels.length === 0 ? (
              <div className="orca-popover-empty">
                {t('No matching models', 'Sin coincidencias')}
              </div>
            ) : (
              filteredModels.map((model) => {
                const active = model.id === selectedId;
                return (
                  <button
                    key={model.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    className={`orca-popover-item${active ? ' is-active' : ''}`}
                    onClick={() => {
                      setOpen(false);
                      onSelect(model.id);
                    }}
                  >
                    <span className="orca-popover-item-main">
                      <span className="orca-popover-item-label">
                        {model.label}
                      </span>
                      {model.description && (
                        <span className="orca-popover-item-sub">
                          {model.description}
                        </span>
                      )}
                    </span>
                    {model.isDefault && (
                      <span className="orca-popover-tag">
                        {t('Default', 'Default')}
                      </span>
                    )}
                    {active && <Icon name="check" width={12} height={12} />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function SessionSwitcherMenu({
  sessions,
  currentId,
  onSelect,
  onNewChat,
}: {
  sessions: OrcaAgent[];
  currentId: string;
  onSelect: (agent: OrcaAgent) => void;
  onNewChat: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (sessions.length <= 1) return null;

  return (
    <div className="orca-popover-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`orca-session-switcher-btn${open ? ' is-open' : ''}`}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title={t(
          'Switch session in this workspace',
          'Cambiar de sesión en este workspace',
        )}
      >
        <Icon name="layers" width={11} height={11} />
        <span>{sessions.length}</span>
        <Icon name="chevron-down" width={10} height={10} />
      </button>

      {open && (
        <div
          className="orca-popover-menu orca-session-switcher-menu"
          role="menu"
        >
          <div className="orca-popover-head">
            <span>{t('Workspace sessions', 'Sesiones del workspace')}</span>
            <button
              type="button"
              className="orca-popover-head-action"
              onClick={() => {
                setOpen(false);
                onNewChat();
              }}
            >
              <Icon name="plus" width={11} height={11} />
              {t('New', 'Nueva')}
            </button>
          </div>
          <div className="orca-popover-list">
            {sessions.map((session) => {
              const active = session.id === currentId;
              const tone = stateTone(session.state);
              return (
                <button
                  key={session.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  className={`orca-popover-item${active ? ' is-active' : ''}`}
                  onClick={() => {
                    setOpen(false);
                    if (!active) onSelect(session);
                  }}
                >
                  <ProviderBadge agent={session.agent} size="xs" bare />
                  <span className="orca-popover-item-main">
                    <span className="orca-popover-item-label">
                      {agentTitle(session)}
                    </span>
                    {session.model && (
                      <span className="orca-popover-item-sub">
                        {modelLabel(session.model)}
                      </span>
                    )}
                  </span>
                  <span className={`orca-status-dot sm ${tone}`} />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export default function Orca() {
  const { t } = useI18n();
  const { resolved } = useTheme();
  const { opencodeModel, orcaProjectFilters, orcaShowToolCalls } =
    useAppSettings();
  const { notifications, markRead: markNotificationRead } = useNotifications();
  const projectFilters = useMemo(
    () => parseOrcaFilters(orcaProjectFilters),
    [orcaProjectFilters],
  );
  const ui = useUI();
  const { openAgentChat } = useFloatingChats();
  const [searchParams, setSearchParams] = useSearchParams();
  const agentParam = searchParams.get('id');

  const [projects, setProjects] = useState<OrcaProject[]>(readCachedProjects);
  const [agents, setAgents] = useState<OrcaAgent[]>(readCachedAgents);
  const [installedAgents, setInstalledAgents] = useState<OrcaInstalledAgent[]>(
    readCachedInstalledAgents,
  );
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [railView, setRailView] = useState<RailView>(readRailView);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [railWidth, setRailWidth] = useState<number>(readRailWidth);
  const [resizingRail, setResizingRail] = useState(false);
  const [expandedWorkspaces, setExpandedWorkspaces] = useState<
    Record<string, boolean>
  >({});
  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(
    readCollapsedProjects,
  );
  const [archivedProjects, setArchivedProjects] = useState<Set<string>>(
    readArchivedProjects,
  );
  const [archivedCollapsed, setArchivedCollapsed] = useState(
    readArchivedCollapsed,
  );
  const [projectOrder, setProjectOrder] = useState<string[]>(readProjectOrder);
  const [draggedProjectId, setDraggedProjectId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    projectId: string;
    position: 'before' | 'after';
  } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(RAIL_VIEW_KEY, railView);
    } catch {
      // ignore
    }
  }, [railView]);

  useEffect(() => {
    try {
      localStorage.setItem(RAIL_WIDTH_KEY, String(Math.round(railWidth)));
    } catch {
      // ignore
    }
  }, [railWidth]);

  useEffect(() => {
    try {
      localStorage.setItem(
        COLLAPSED_PROJECTS_KEY,
        JSON.stringify([...collapsedProjects]),
      );
    } catch {
      // no localStorage
    }
  }, [collapsedProjects]);

  useEffect(() => {
    try {
      localStorage.setItem(
        ARCHIVED_PROJECTS_KEY,
        JSON.stringify([...archivedProjects]),
      );
    } catch {
      // no localStorage
    }
  }, [archivedProjects]);

  useEffect(() => {
    try {
      localStorage.setItem(
        ARCHIVED_COLLAPSED_KEY,
        archivedCollapsed ? '1' : '0',
      );
    } catch {
      // no localStorage
    }
  }, [archivedCollapsed]);

  useEffect(() => {
    try {
      localStorage.setItem(PROJECT_ORDER_KEY, JSON.stringify(projectOrder));
    } catch {
      // no localStorage
    }
  }, [projectOrder]);

  const [selection, setSelection] = useState<Selection>(() => {
    if (agentParam) return { kind: 'none' };
    const remembered = lastOrcaView(activeProfileId);
    if (remembered?.kind === 'session') {
      return { kind: 'session', agentId: remembered.agentId };
    }
    if (remembered?.kind === 'workspace') {
      return {
        kind: 'workspace',
        projectId: remembered.projectId,
        workspaceId: remembered.workspaceId,
      };
    }
    return { kind: 'none' };
  });

  // Modals
  const [projectModalMode, setProjectModalMode] = useState<
    'new' | 'existing' | null
  >(null);
  const [workspaceModalProjectId, setWorkspaceModalProjectId] = useState<
    string | null
  >(null);
  const [workspaceModalOpen, setWorkspaceModalOpen] = useState(false);

  // Conversation state
  const [conversation, setConversation] =
    useState<OrcaAgentConversation | null>(null);
  const [conversationLoading, setConversationLoading] = useState(false);
  const [conversationError, setConversationError] = useState<string | null>(
    null,
  );
  const [expandAllTools, setExpandAllTools] = useState(false);
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [closingAgentId, setClosingAgentId] = useState<string | null>(null);
  const [queueBusyId, setQueueBusyId] = useState<string | null>(null);
  const [editingQueuedId, setEditingQueuedId] = useState<string | null>(null);
  const [editingQueuedText, setEditingQueuedText] = useState('');
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [copiedMsgKey, setCopiedMsgKey] = useState<string | null>(null);
  const [copiedMetaKey, setCopiedMetaKey] = useState<string | null>(null);
  const [copiedSessionId, setCopiedSessionId] = useState(false);
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);

  const railSearchRef = useRef<HTMLInputElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<SkillComposerHandle>(null);
  const historyIndexRef = useRef(0);
  const historyStackRef = useRef<string[]>([]);
  const historyDraftRef = useRef('');
  const launchPromptRef = useRef<HTMLTextAreaElement>(null);
  const chatSearchInputRef = useRef<HTMLInputElement>(null);
  const isNearBottomRef = useRef(true);
  const activeConversationIdRef = useRef<string | null>(null);
  const conversationRequestSeqRef = useRef(0);
  const lastAppliedConversationSeqRef = useRef(0);
  const skillAutocomplete = useSkillSlashAutocomplete({
    value: draft,
    setValue: setDraft,
    inputRef: composerRef,
  });

  // Press '/' to jump to rail search quickly
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key === '/' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isEditableElement(event.target)
      ) {
        event.preventDefault();
        if (railCollapsed) setRailCollapsed(false);
        window.requestAnimationFrame(() => railSearchRef.current?.focus());
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [railCollapsed]);

  const startResizeRail = (event: React.MouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = railWidth;
    setResizingRail(true);
    const onMove = (moveEvent: MouseEvent) => {
      const next = Math.min(
        MAX_RAIL_WIDTH,
        Math.max(MIN_RAIL_WIDTH, startWidth + (moveEvent.clientX - startX)),
      );
      setRailWidth(next);
    };
    const onUp = () => {
      setResizingRail(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const historyMessages = useMemo(
    () =>
      (conversation?.entries ?? [])
        .filter(
          (entry) =>
            entry.kind === 'message' &&
            entry.role === 'user' &&
            entry.text.trim(),
        )
        .map((entry) => entry.text),
    [conversation?.entries],
  );

  // Workspace Hub inline actions
  const [launchAgentId, setLaunchAgentId] = useState('');
  const [launchModelId, setLaunchModelId] = useState('');
  const [launchModels, setLaunchModels] = useState<OrcaAgentModel[]>([]);
  const [launchModelsLoading, setLaunchModelsLoading] = useState(false);
  const [launchPrompt, setLaunchPrompt] = useState('');
  const [launching, setLaunching] = useState(false);
  const [workspaceTerminalOpen, setWorkspaceTerminalOpen] = useState(false);

  useEffect(() => {
    writeCachedProjects(projects);
  }, [projects]);

  useEffect(() => {
    writeCachedAgents(agents);
  }, [agents]);

  useEffect(() => {
    writeCachedInstalledAgents(installedAgents);
  }, [installedAgents]);

  const loadAll = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const [projectsRes, agentsRes] = await Promise.all([
          api.orca.projects(),
          api.agents.list(),
        ]);
        setProjects(projectsRes.projects);
        setAgents(agentsRes.agents);
        setError(projectsRes.error ?? agentsRes.error ?? null);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : t(
                'Could not load Orca data',
                'No se pudieron cargar los datos de Orca',
              ),
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [t],
  );

  const loadAgentsOnly = useCallback(async () => {
    try {
      const result = await api.agents.list();
      setAgents(result.agents);
    } catch {
      // background refresh
    }
  }, []);

  useEffect(() => {
    void loadAll(false);
    api.orca
      .installedAgents()
      .then((res) => {
        const launchable = res.agents
          .filter((a) => a.id !== 'opencode2')
          .map((a) => {
            const id = a.id.trim().toLowerCase();
            if (id === 'copilot' || a.name.toLowerCase() === 'github copilot') {
              return { ...a, name: 'Copilot' };
            }
            if (id === 'dsh' || a.name.toLowerCase().includes('deepseek')) {
              return { ...a, name: 'DSH' };
            }
            return a;
          });
        const ordered = [
          ...launchable.filter((a) => a.id.toLowerCase() === 'opencode'),
          ...launchable.filter((a) => a.id.toLowerCase() !== 'opencode'),
        ];
        setInstalledAgents(ordered);
        const preferred =
          ordered.find((a) => a.id.toLowerCase() === 'opencode')?.id ??
          ordered.find((a) => a.isDefault)?.id ??
          ordered.find((a) =>
            ['antigravity', 'copilot', 'claude', 'codex', 'hermes'].includes(
              a.id,
            ),
          )?.id ??
          ordered[0]?.id ??
          '';
        setLaunchAgentId((cur) =>
          cur && launchable.some((a) => a.id === cur) ? cur : preferred,
        );
      })
      .catch(() => {
        // optional capability
      });
    const timer = window.setInterval(() => void loadAgentsOnly(), 15_000);
    return () => window.clearInterval(timer);
  }, [loadAll, loadAgentsOnly]);

  // Match agents to workspaces accurately
  const workspaceAgentsMap = useMemo(() => {
    const map = new Map<string, OrcaAgent[]>();
    const workspaceById = new Map<string, string>();
    const workspaceByPath = new Map<string, string>();
    const workspaceByRepoName = new Map<string, string>();

    for (const project of projects) {
      for (const ws of project.workspaces) {
        workspaceById.set(ws.id, ws.id);
        workspaceByPath.set(ws.path, ws.id);
        workspaceByRepoName.set(
          `${project.displayName.toLowerCase()}::${ws.displayName.toLowerCase()}`,
          ws.id,
        );
      }
    }

    for (const agent of agents) {
      const matchedId =
        (agent.worktreeId && workspaceById.get(agent.worktreeId)) ||
        (agent.worktreePath && workspaceByPath.get(agent.worktreePath)) ||
        workspaceByRepoName.get(
          `${agent.repo.toLowerCase()}::${agent.workspace.toLowerCase()}`,
        );
      if (!matchedId) continue;
      const bucket = map.get(matchedId);
      if (bucket) bucket.push(agent);
      else map.set(matchedId, [agent]);
    }

    for (const bucket of map.values()) {
      bucket.sort((a, b) => {
        const aW = a.state === 'working' ? 1 : 0;
        const bW = b.state === 'working' ? 1 : 0;
        if (aW !== bW) return bW - aW;
        return (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
      });
    }
    return map;
  }, [projects, agents]);

  const findWorkspaceForAgent = useCallback(
    (
      agent: OrcaAgent,
    ): { project: OrcaProject; workspace: OrcaWorkspaceSummary } | null => {
      for (const project of projects) {
        for (const workspace of project.workspaces) {
          if (agent.worktreeId && workspace.id === agent.worktreeId) {
            return { project, workspace };
          }
          if (agent.worktreePath && workspace.path === agent.worktreePath) {
            return { project, workspace };
          }
          if (
            project.displayName.toLowerCase() === agent.repo.toLowerCase() &&
            workspace.displayName.toLowerCase() ===
              agent.workspace.toLowerCase()
          ) {
            return { project, workspace };
          }
        }
      }
      return null;
    },
    [projects],
  );

  // URL deep-link `?id=...`
  useEffect(() => {
    if (!agentParam) return;
    const match = agents.find((a) => a.id === agentParam);
    if (!match) return;
    setSelection({ kind: 'session', agentId: match.id });
    if (window.matchMedia('(max-width: 900px)').matches) {
      setRailCollapsed(true);
    }
  }, [agentParam, agents]);

  useEffect(() => {
    if (!agentParam || loading) return;
    if (!agents.some((agent) => agent.id === agentParam)) return;
    rememberOrcaSession(activeProfileId, agentParam);
  }, [agentParam, agents, loading]);

  useEffect(() => {
    if (!agentParam || loading) return;
    if (agents.some((agent) => agent.id === agentParam)) return;
    setSearchParams({}, { replace: true });
  }, [agentParam, agents, loading, setSearchParams]);

  // Remember the open session/workspace for this profile
  useEffect(() => {
    if (selection.kind === 'session') {
      if (!agents.some((agent) => agent.id === selection.agentId)) return;
      rememberOrcaSession(activeProfileId, selection.agentId);
      rememberOrcaView(activeProfileId, {
        kind: 'session',
        agentId: selection.agentId,
      });
      return;
    }
    if (selection.kind === 'workspace') {
      const project = projects.find((item) => item.id === selection.projectId);
      if (
        !project?.workspaces.some(
          (workspace) => workspace.id === selection.workspaceId,
        )
      ) {
        return;
      }
      rememberOrcaView(activeProfileId, {
        kind: 'workspace',
        projectId: selection.projectId,
        workspaceId: selection.workspaceId,
      });
    }
  }, [selection, agents, projects]);

  useEffect(() => {
    if (loading) return;
    if (selection.kind === 'session') {
      if (!agents.some((agent) => agent.id === selection.agentId)) {
        setSelection({ kind: 'none' });
      }
      return;
    }
    if (selection.kind === 'workspace') {
      const project = projects.find((item) => item.id === selection.projectId);
      if (
        !project ||
        !project.workspaces.some(
          (workspace) => workspace.id === selection.workspaceId,
        )
      ) {
        setSelection({ kind: 'none' });
      }
    }
  }, [loading, selection, agents, projects]);

  const selectedAgent = useMemo(() => {
    if (selection.kind !== 'session') return null;
    return agents.find((a) => a.id === selection.agentId) ?? null;
  }, [selection, agents]);

  const floatSelectedAgent = () => {
    if (!selectedAgent) return;
    openAgentChat(selectedAgent);
    const workspace = findWorkspaceForAgent(selectedAgent);
    setSelection(
      workspace
        ? {
            kind: 'workspace',
            projectId: workspace.project.id,
            workspaceId: workspace.workspace.id,
          }
        : { kind: 'none' },
    );
    if (agentParam) setSearchParams({}, { replace: true });
  };

  const isAgentWorking =
    conversation?.runtime?.working === true ||
    (conversation?.runtime?.working === undefined &&
      selectedAgent?.state === 'working');
  const pendingPrompt = useMemo(() => {
    const entries = conversation?.entries ?? [];
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index];
      if (!entry || (entry.kind !== 'question' && entry.kind !== 'approval')) {
        continue;
      }
      const resolution =
        entry.question?.resolution ?? entry.approval?.resolution;
      if (!resolution || resolution.state === 'pending') return entry;
    }
    return null;
  }, [conversation?.entries]);
  const diffStats = conversation?.diffStats ?? null;
  const runningCommands = conversation?.runningCommands ?? [];
  const queuedMessages = conversation?.runtime?.queuedMessages ?? [];
  const queuePaused = conversation?.runtime?.queuePaused === true;

  useEffect(() => {
    if (!editingQueuedId) return;
    if (queuedMessages.some((message) => message.messageId === editingQueuedId)) {
      return;
    }
    setEditingQueuedId(null);
    setEditingQueuedText('');
  }, [queuedMessages, editingQueuedId]);

  const selectedWorkspaceContext = useMemo(() => {
    if (selection.kind !== 'workspace') return null;
    const project = projects.find((p) => p.id === selection.projectId);
    const workspace = project?.workspaces.find(
      (w) => w.id === selection.workspaceId,
    );
    if (!project || !workspace) return null;
    return { project, workspace };
  }, [selection, projects]);

  const pageViewContext = useMemo<ViewContext | null>(() => {
    if (selectedAgent) {
      const recent = (conversation?.entries ?? [])
        .filter((entry) => entry.kind === 'message' && entry.text.trim())
        .map((entry) => {
          const role = entry.role ? `${entry.role}: ` : '';
          return `${role}${entry.text.trim()}`;
        });
      return {
        page: 'Agents',
        route: selectedAgent.id ? `/orca?id=${selectedAgent.id}` : '/orca',
        summary: agentTitle(selectedAgent),
        details: {
          Agent: selectedAgent.agent,
          State: selectedAgent.state,
          Model: selectedAgent.model ?? undefined,
          Workspace: selectedAgent.workspace || undefined,
          Repo: selectedAgent.repo || undefined,
          Host: selectedAgent.hostName || undefined,
          'Worktree path': selectedAgent.worktreePath || undefined,
        },
        recent,
      };
    }
    if (selectedWorkspaceContext) {
      const { project, workspace } = selectedWorkspaceContext;
      return {
        page: 'Agents',
        route: '/orca',
        summary: `${project.displayName} / ${workspace.displayName}`,
        details: {
          Project: project.displayName,
          Workspace: workspace.displayName,
          Branch: workspace.branch || undefined,
          Path: workspace.path || undefined,
          Host: workspace.hostName || project.hostName || undefined,
          Status: workspace.workspaceStatus || undefined,
        },
      };
    }
    return null;
  }, [selectedAgent, selectedWorkspaceContext, conversation]);
  useSetViewContext(pageViewContext);

  useEffect(() => {
    setLaunchPrompt('');
  }, [selectedWorkspaceContext?.workspace.id]);

  useEffect(() => {
    setChatSearchOpen(false);
    setChatSearchQuery('');
  }, [selectedAgent?.id]);

  useEffect(() => {
    if (chatSearchOpen) {
      const timer = window.setTimeout(
        () => chatSearchInputRef.current?.focus(),
        0,
      );
      return () => window.clearTimeout(timer);
    }
  }, [chatSearchOpen]);

  const selectedWorkspaceId = selectedWorkspaceContext?.workspace.id ?? null;
  const selectedWorkspaceEnvironment =
    selectedWorkspaceContext?.workspace.environment ?? null;

  useEffect(() => {
    setWorkspaceTerminalOpen(false);
  }, [selectedWorkspaceId]);

  // Load the model catalog for the agent that will be launched.
  useEffect(() => {
    const available = installedAgents.filter(
      (item) => item.environment === selectedWorkspaceEnvironment,
    );
    const agent =
      available.find((item) => item.id === launchAgentId)?.id ??
      available[0]?.id ??
      '';
    if (!selectedWorkspaceId || !agent) {
      setLaunchModels([]);
      setLaunchModelId('');
      setLaunchModelsLoading(false);
      return;
    }
    let alive = true;
    const cached = readCachedLaunchModels(
      agent,
      selectedWorkspaceId,
      selectedWorkspaceEnvironment,
    );
    const pickPreferred = (models: OrcaAgentModel[]) => {
      const savedModelId = readSavedLaunchModels()[agent];
      const settingsModelId = agent.toLowerCase().includes('opencode')
        ? opencodeModel.trim()
        : '';
      return (
        (savedModelId
          ? models.find((model) => model.id === savedModelId)
          : undefined) ??
        (settingsModelId
          ? models.find((model) => model.id === settingsModelId)
          : undefined) ??
        models.find((model) => model.isDefault) ??
        models[0]
      );
    };
    if (cached.length > 0) {
      const preferred = pickPreferred(cached);
      setLaunchModels(cached);
      setLaunchModelId(preferred?.id ?? cached[0]?.id ?? '');
      setLaunchModelsLoading(false);
    } else {
      setLaunchModels([]);
      setLaunchModelId('');
      setLaunchModelsLoading(true);
    }
    api.orca
      .agentModels(agent, selectedWorkspaceId, selectedWorkspaceEnvironment)
      .then((result) => {
        if (!alive) return;
        const models = result.models.length > 0 ? result.models : cached;
        if (models.length === 0) {
          setLaunchModels([]);
          setLaunchModelId('');
          return;
        }
        writeCachedLaunchModels(
          agent,
          selectedWorkspaceId,
          selectedWorkspaceEnvironment,
          models,
        );
        const preferred = pickPreferred(models);
        setLaunchModels(models);
        setLaunchModelId(preferred?.id ?? models[0]?.id ?? '');
      })
      .catch(() => {
        if (!alive) return;
        if (cached.length === 0) {
          setLaunchModels([]);
          setLaunchModelId('');
        }
      })
      .finally(() => {
        if (alive) setLaunchModelsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [
    installedAgents,
    launchAgentId,
    opencodeModel,
    selectedWorkspaceEnvironment,
    selectedWorkspaceId,
  ]);

  const selectedAgentId = selectedAgent?.id ?? null;
  activeConversationIdRef.current = selectedAgentId;

  useEffect(() => {
    historyIndexRef.current = 0;
    historyStackRef.current = [];
    historyDraftRef.current = '';
  }, [selectedAgentId]);

  const loadConversation = useCallback(
    async (id: string, environment: string | null, silent = false) => {
      if (activeConversationIdRef.current !== id) return;
      const requestSeq = ++conversationRequestSeqRef.current;
      const isStale = () =>
        activeConversationIdRef.current !== id ||
        requestSeq < lastAppliedConversationSeqRef.current;
      if (!silent) setConversationLoading(true);
      try {
        const result = await api.agents.messages(id, 100, environment);
        if (isStale()) return;
        lastAppliedConversationSeqRef.current = requestSeq;
        setConversation(result.conversation);
        setConversationError(result.error ?? null);
      } catch (err) {
        if (isStale()) return;
        setConversationError(
          err instanceof Error
            ? err.message
            : t(
                'Could not load the conversation',
                'No se pudo cargar la conversación',
              ),
        );
      } finally {
        if (
          !silent &&
          activeConversationIdRef.current === id &&
          requestSeq === conversationRequestSeqRef.current
        ) {
          setConversationLoading(false);
        }
      }
    },
    [t],
  );

  const handlePromptResponded = useCallback(() => {
    if (!selectedAgentId) return;
    void loadConversation(
      selectedAgentId,
      selectedAgent?.environment ?? null,
      true,
    );
  }, [selectedAgentId, selectedAgent?.environment, loadConversation]);

  useEffect(() => {
    if (!selectedAgentId) return;
    for (const item of notifications) {
      if (item.read) continue;
      if (notificationSessionId(item.href) !== selectedAgentId) continue;
      markNotificationRead(item.id);
    }
  }, [selectedAgentId, notifications, markNotificationRead]);

  useEffect(() => {
    if (!selectedAgentId) {
      setConversation(null);
      setConversationError(null);
      setEditingQueuedId(null);
      setEditingQueuedText('');
      return;
    }
    const environment = selectedAgent?.environment ?? null;
    setConversation(null);
    setConversationError(null);
    setEditingQueuedId(null);
    setEditingQueuedText('');
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
    void loadConversation(selectedAgentId, environment, false);
    const timer = window.setInterval(
      () => void loadConversation(selectedAgentId, environment, true),
      4_000,
    );
    return () => window.clearInterval(timer);
  }, [selectedAgentId, selectedAgent?.environment, loadConversation]);

  useEffect(() => {
    const el = messagesRef.current;
    if (!el || !isNearBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [conversation?.entries.length, selectedAgentId]);

  const handleMessagesScroll = () => {
    const el = messagesRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distance < 90;
    isNearBottomRef.current = near;
    setShowScrollBottom(!near);
  };

  const scrollToBottom = () => {
    const el = messagesRef.current;
    if (!el) return;
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  useEffect(() => {
    const el = launchPromptRef.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(168, Math.max(52, el.scrollHeight))}px`;
  }, [launchPrompt, selectedWorkspaceId]);

  const orderedProjects = useMemo(() => {
    const positions = new Map(
      projectOrder.map((id, index) => [id, index] as const),
    );
    return [...projects].sort((a, b) => {
      const aPos = positions.get(a.id);
      const bPos = positions.get(b.id);
      if (aPos !== undefined && bPos !== undefined) return aPos - bPos;
      if (aPos !== undefined) return -1;
      if (bPos !== undefined) return 1;
      return (
        a.hostName.localeCompare(b.hostName) ||
        a.displayName.localeCompare(b.displayName)
      );
    });
  }, [projects, projectOrder]);

  const visibleProjects = useMemo(
    () =>
      orderedProjects.filter((project) =>
        projectMatchesFilters(project, projectFilters),
      ),
    [orderedProjects, projectFilters],
  );

  const visibleWorkspaceIds = useMemo(() => {
    const ids = new Set<string>();
    const paths = new Set<string>();
    for (const project of visibleProjects) {
      paths.add(project.path);
      for (const ws of project.workspaces) {
        ids.add(ws.id);
        paths.add(ws.path);
      }
    }
    return { ids, paths };
  }, [visibleProjects]);

  const visibleSessions = useMemo(() => {
    const base =
      projectFilters.length === 0
        ? agents
        : agents.filter(
            (agent) =>
              (agent.worktreeId && visibleWorkspaceIds.ids.has(agent.worktreeId)) ||
              (agent.worktreePath &&
                visibleWorkspaceIds.paths.has(agent.worktreePath)),
          );
    return [...base].sort((a, b) => {
      const aW = a.state === 'working' ? 1 : 0;
      const bW = b.state === 'working' ? 1 : 0;
      if (aW !== bW) return bW - aW;
      return (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
    });
  }, [agents, projectFilters.length, visibleWorkspaceIds]);

  const totalWorkspacesCount = useMemo(
    () =>
      visibleProjects.reduce((sum, p) => sum + p.workspaces.length, 0),
    [visibleProjects],
  );

  const multiHost = useMemo(
    () => new Set(visibleProjects.map((project) => project.hostName)).size > 1,
    [visibleProjects],
  );

  // After loading, open the first workspace instead of showing an empty stage.
  useEffect(() => {
    if (agentParam || selection.kind !== 'none') return;
    const active = visibleProjects.filter(
      (item) => !archivedProjects.has(item.id),
    );
    const pool = active.length > 0 ? active : visibleProjects;
    const project =
      pool.find((item) =>
        item.workspaces.some(
          (workspace) => (workspaceAgentsMap.get(workspace.id) ?? []).length > 0,
        ),
      ) ?? pool.find((item) => item.workspaces.length > 0);
    const workspace =
      project?.workspaces.find(
        (workspace) => (workspaceAgentsMap.get(workspace.id) ?? []).length > 0,
      ) ?? project?.workspaces[0];
    if (project && workspace) {
      setSelection({
        kind: 'workspace',
        projectId: project.id,
        workspaceId: workspace.id,
      });
    }
  }, [
    agentParam,
    selection.kind,
    visibleProjects,
    workspaceAgentsMap,
    archivedProjects,
  ]);

  // Filtered projects & workspaces for Explorer Tree mode
  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleProjects
      .map((project) => {
        const projectMatch =
          !q ||
          project.displayName.toLowerCase().includes(q) ||
          project.path.toLowerCase().includes(q);
        const matchingWorkspaces = project.workspaces
          .filter((ws) => {
            const wsAgents = workspaceAgentsMap.get(ws.id) ?? [];
            if (!q || projectMatch) return true;
            const wsHit =
              ws.displayName.toLowerCase().includes(q) ||
              ws.branch.toLowerCase().includes(q);
            const agentHit = wsAgents.some((a) =>
              `${agentTitle(a)} ${a.agent} ${a.lastMessage ?? ''}`
                .toLowerCase()
                .includes(q),
            );
            return wsHit || agentHit;
          })
          .sort(
            (a, b) =>
              Number(Boolean(b.isMainWorktree)) -
              Number(Boolean(a.isMainWorktree)),
          );
        return { project, workspaces: matchingWorkspaces };
      })
      .filter(({ project, workspaces }) => {
        if (!q) return true;
        return (
          workspaces.length > 0 ||
          project.displayName.toLowerCase().includes(q)
        );
      });
  }, [visibleProjects, search, workspaceAgentsMap]);

  // Filtered flat sessions for Sessions Feed mode
  const filteredRailSessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleSessions.filter((agent) => {
      if (!q) return true;
      return `${agentTitle(agent)} ${agent.repo} ${agent.workspace} ${agent.agent} ${agent.model ?? ''} ${agent.lastMessage ?? ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [visibleSessions, search]);

  const displayProjects = useMemo(() => {
    const active = filteredProjects.filter(
      ({ project }) => !archivedProjects.has(project.id),
    );
    const archived = filteredProjects.filter(({ project }) =>
      archivedProjects.has(project.id),
    );
    return [...active, ...archived];
  }, [filteredProjects, archivedProjects]);

  const firstArchivedIndex = useMemo(
    () =>
      displayProjects.findIndex(({ project }) =>
        archivedProjects.has(project.id),
      ),
    [displayProjects, archivedProjects],
  );

  const archivedCount =
    firstArchivedIndex === -1
      ? 0
      : displayProjects.length - firstArchivedIndex;

  const groupedEntries = useMemo(
    () =>
      groupConversationEntries(conversation?.entries ?? [], orcaShowToolCalls),
    [conversation?.entries, orcaShowToolCalls],
  );

  const visibleEntries = useMemo(() => {
    const q = chatSearchQuery.trim().toLowerCase();
    if (!q) return groupedEntries;
    return groupedEntries.filter((item) => {
      if (item.kind === 'tool-group') {
        return item.items.some((tool) =>
          `${tool.name} ${tool.state}`.toLowerCase().includes(q),
        );
      }
      if (item.kind === 'interrupted') {
        return 'interrupted interrumpido cancelled cancelado'.includes(q);
      }
      return item.entry.text.toLowerCase().includes(q);
    });
  }, [groupedEntries, chatSearchQuery]);

  const totalToolGroups = useMemo(
    () => groupedEntries.filter((item) => item.kind === 'tool-group').length,
    [groupedEntries],
  );

  // Actions
  const applySessionSelection = (agentId: string) => {
    setSelection({ kind: 'session', agentId });
    if (agentParam !== agentId) {
      setSearchParams({ id: agentId }, { replace: true });
    }
  };

  const applyWorkspaceSelection = (
    projectId: string,
    workspaceId: string,
  ) => {
    setSelection({ kind: 'workspace', projectId, workspaceId });
    if (agentParam) setSearchParams({}, { replace: true });
  };

  const selectSession = (agent: OrcaAgent) => {
    applySessionSelection(agent.id);
    if (window.matchMedia('(max-width: 900px)').matches) {
      setRailCollapsed(true);
    }
  };

  const selectWorkspace = (projectId: string, workspaceId: string) => {
    applyWorkspaceSelection(projectId, workspaceId);
    if (window.matchMedia('(max-width: 900px)').matches) {
      setRailCollapsed(true);
    }
  };

  const toggleWorkspaceSessions = (workspaceId: string, currentlyOpen: boolean) => {
    setExpandedWorkspaces((current) => ({
      ...current,
      [workspaceId]: !currentlyOpen,
    }));
  };

  const renameAgent = async (agent: OrcaAgent) => {
    const currentTitle = agent.title || agentTitle(agent);
    const nextTitle = await ui.prompt({
      title: t('Rename session', 'Renombrar sesión'),
      label: t('Session title', 'Título de la sesión'),
      placeholder: t('Session title', 'Título de la sesión'),
      initialValue: currentTitle,
      confirmLabel: t('Save', 'Guardar'),
    });
    if (nextTitle === null) return;
    const title = nextTitle.trim();
    if (!title || title === currentTitle) return;
    try {
      const result = await api.agents.rename(
        agent.id,
        title,
        agent.environment,
      );
      if (!result.renamed) {
        throw new Error(
          result.error ??
            t('Could not rename the session', 'No se pudo renombrar la sesión'),
        );
      }
      const saved = result.name ?? title;
      setAgents((current) =>
        current.map((item) =>
          item.id === agent.id ? { ...item, title: saved } : item,
        ),
      );
      window.dispatchEvent(
        new CustomEvent('xj-orca-agent-renamed', {
          detail: { id: agent.id, title: saved },
        }),
      );
      ui.toast(t('Session renamed', 'Sesión renombrada'), 'ok');
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not rename the session', 'No se pudo renombrar la sesión'),
        'danger',
      );
    }
  };

  const handleUpdateWorkspaceStatus = async (
    workspace: OrcaWorkspaceSummary,
    nextStatus: string,
  ) => {
    if (updatingStatusId === workspace.id) return;
    setUpdatingStatusId(workspace.id);
    setProjects((current) =>
      current.map((project) =>
        project.id === workspace.projectId
          ? {
              ...project,
              workspaces: project.workspaces.map((ws) =>
                ws.id === workspace.id
                  ? { ...ws, workspaceStatus: nextStatus }
                  : ws,
              ),
            }
          : project,
      ),
    );
    try {
      await api.orca.updateWorkspace({
        id: workspace.id,
        workspaceStatus: nextStatus,
        environment: workspace.environment,
      });
      ui.toast(
        t('Status updated to {status}', 'Estado actualizado a {status}', {
          status: workspaceStatusLabel(nextStatus, t),
        }),
        'ok',
      );
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not update status', 'No se pudo actualizar el estado'),
        'danger',
      );
      void loadAll(true);
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const selectProjectMainWorkspace = (project: OrcaProject) => {
    const workspace =
      project.workspaces.find((item) => item.isMainWorktree) ??
      project.workspaces[0];
    if (workspace) selectWorkspace(project.id, workspace.id);
  };

  const toggleProjectCollapse = (projectId: string) => {
    setCollapsedProjects((current) => {
      const next = new Set(current);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  };

  const toggleProjectArchived = (projectId: string) => {
    const archiving = !archivedProjects.has(projectId);
    setArchivedProjects((current) => {
      const next = new Set(current);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
    ui.toast(
      archiving
        ? t('Project archived', 'Proyecto archivado')
        : t('Project unarchived', 'Proyecto desarchivado'),
      'ok',
    );
  };

  const reorderProjects = (
    sourceId: string,
    targetId: string,
    position: 'before' | 'after',
  ) => {
    if (sourceId === targetId) return;
    const ids = orderedProjects.map((project) => project.id);
    const from = ids.indexOf(sourceId);
    const to = ids.indexOf(targetId);
    if (from === -1 || to === -1) return;
    const next = [...ids];
    next.splice(from, 1);
    let insertAt = from < to ? to - 1 : to;
    if (position === 'after') insertAt += 1;
    next.splice(insertAt, 0, sourceId);
    setProjectOrder(next);
  };

  const copyText = async (value: string, label: string, metaKey?: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      ui.toast(t('{label} copied', '{label} copiado', { label }), 'ok');
      if (metaKey) {
        setCopiedMetaKey(metaKey);
        window.setTimeout(
          () => setCopiedMetaKey((cur) => (cur === metaKey ? null : cur)),
          1400,
        );
      }
    } catch {
      ui.toast(
        t('Could not copy {label}', 'No se pudo copiar {label}', { label }),
        'danger',
      );
    }
  };

  const sendMessage = async (overrideText?: string) => {
    const raw = overrideText ?? draft;
    const text = cleanComposerText(raw);
    const skills = overrideText
      ? []
      : extractSkillReferences(raw, skillAutocomplete.skills);
    if (!text || !selectedAgent || selectedAgent.kind !== 'chat' || sending) {
      return;
    }
    setSending(true);
    try {
      const result = await api.agents.send(
        selectedAgent.id,
        text,
        selectedAgent.environment,
        skills.length > 0 ? skills : undefined,
      );
      if (!result.sent) {
        throw new Error(
          result.error ||
            t('Could not send the message', 'No se pudo enviar el mensaje'),
        );
      }
      if (!overrideText) {
        setDraft('');
        historyIndexRef.current = 0;
        historyStackRef.current = [];
        historyDraftRef.current = '';
      }
      isNearBottomRef.current = true;
      window.setTimeout(() => {
        void loadConversation(
          selectedAgent.id,
          selectedAgent.environment,
          true,
        );
        void loadAgentsOnly();
      }, 500);
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not send the message', 'No se pudo enviar el mensaje'),
        'danger',
      );
    } finally {
      setSending(false);
    }
  };

  const stopAgent = async () => {
    if (!selectedAgent || stopping) return;
    setStopping(true);
    try {
      const result = await api.agents.stop(
        selectedAgent.id,
        selectedAgent.environment,
      );
      if (!result.stopped) {
        if (result.error) throw new Error(result.error);
        ui.toast(t('The agent is not working.', 'El agente no está trabajando.'));
        return;
      }
      setAgents((current) =>
        current.map((item) =>
          item.id === selectedAgent.id ? { ...item, state: 'done' } : item,
        ),
      );
      if (activeConversationIdRef.current === selectedAgent.id) {
        setConversation((current) =>
          current?.runtime
            ? {
                ...current,
                runtime: { ...current.runtime, working: false },
              }
            : current,
        );
      }
      await loadConversation(
        selectedAgent.id,
        selectedAgent.environment,
        true,
      );
      window.setTimeout(() => void loadAgentsOnly(), 900);
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not stop the agent', 'No se pudo detener el agente'),
        'danger',
      );
    } finally {
      setStopping(false);
    }
  };

  const closeAgent = async (
    agent: OrcaAgent,
    projectId: string | null,
    workspaceId: string | null,
  ) => {
    if (closingAgentId) return;
    const confirmed = await ui.confirm({
      title: t('Close session', 'Cerrar sesión'),
      message:
        agent.state === 'working'
          ? t(
              '"{name}" is still working. Close its session anyway?',
              '"{name}" todavía está trabajando. ¿Cerrar la sesión igual?',
              { name: agentTitle(agent) },
            )
          : t(
              'Close the session "{name}"?',
              '¿Cerrar la sesión "{name}"?',
              { name: agentTitle(agent) },
            ),
      confirmLabel: t('Close session', 'Cerrar sesión'),
      cancelLabel: t('Cancel', 'Cancelar'),
      danger: true,
    });
    if (!confirmed) return;
    setClosingAgentId(agent.id);
    try {
      const result = await api.agents.close(agent.id, agent.environment);
      if (!result.closed) {
        throw new Error(
          result.error ||
            t('Could not close the session', 'No se pudo cerrar la sesión'),
        );
      }
      ui.toast(t('Session closed', 'Sesión cerrada'), 'ok');
      if (selection.kind === 'session' && selection.agentId === agent.id) {
        if (projectId && workspaceId) {
          applyWorkspaceSelection(projectId, workspaceId);
        } else {
          setSelection({ kind: 'none' });
          clearOrcaView(activeProfileId);
          if (agentParam) setSearchParams({}, { replace: true });
        }
      }
      await loadAll(true);
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not close the session', 'No se pudo cerrar la sesión'),
        'danger',
      );
    } finally {
      setClosingAgentId(null);
    }
  };

  const sendQueuedNow = async (messageId: string) => {
    if (!selectedAgent || queueBusyId) return;
    setQueueBusyId(messageId);
    try {
      const result = await api.agents.sendQueued(
        selectedAgent.id,
        messageId,
        selectedAgent.environment,
      );
      if (!result.ok) {
        throw new Error(
          result.error ||
            t(
              'Could not send the queued message',
              'No se pudo enviar el mensaje encolado',
            ),
        );
      }
      ui.toast(t('Queued message sent', 'Mensaje encolado enviado'), 'ok');
      await loadConversation(
        selectedAgent.id,
        selectedAgent.environment,
        true,
      );
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t(
              'Could not send the queued message',
              'No se pudo enviar el mensaje encolado',
            ),
        'danger',
      );
    } finally {
      setQueueBusyId(null);
    }
  };

  const startQueuedEdit = (message: OrcaQueuedMessage) => {
    if (queueBusyId) return;
    setEditingQueuedId(message.messageId);
    setEditingQueuedText(message.text);
  };

  const cancelQueuedEdit = () => {
    if (queueBusyId) return;
    setEditingQueuedId(null);
    setEditingQueuedText('');
  };

  const saveQueuedEdit = async (messageId: string) => {
    const text = editingQueuedText.trim();
    if (!selectedAgent || !text || queueBusyId) return;
    setQueueBusyId(messageId);
    try {
      const result = await api.agents.updateQueued(
        selectedAgent.id,
        messageId,
        text,
        selectedAgent.environment,
      );
      if (!result.ok) {
        throw new Error(
          result.error ||
            t(
              'Could not edit the queued message',
              'No se pudo editar el mensaje encolado',
            ),
        );
      }
      setEditingQueuedId(null);
      setEditingQueuedText('');
      await loadConversation(
        selectedAgent.id,
        selectedAgent.environment,
        true,
      );
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t(
              'Could not edit the queued message',
              'No se pudo editar el mensaje encolado',
            ),
        'danger',
      );
    } finally {
      setQueueBusyId(null);
    }
  };

  const removeQueued = async (messageId: string) => {
    if (!selectedAgent || queueBusyId) return;
    setQueueBusyId(messageId);
    try {
      const result = await api.agents.deleteQueued(
        selectedAgent.id,
        messageId,
        selectedAgent.environment,
      );
      if (!result.ok) {
        throw new Error(
          result.error ||
            t(
              'Could not remove the queued message',
              'No se pudo quitar el mensaje encolado',
            ),
        );
      }
      await loadConversation(
        selectedAgent.id,
        selectedAgent.environment,
        true,
      );
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t(
              'Could not remove the queued message',
              'No se pudo quitar el mensaje encolado',
            ),
        'danger',
      );
    } finally {
      setQueueBusyId(null);
    }
  };

  const resumeQueue = async () => {
    if (!selectedAgent || queueBusyId) return;
    setQueueBusyId('resume');
    try {
      const result = await api.agents.resumeQueue(
        selectedAgent.id,
        selectedAgent.environment,
      );
      if (!result.ok) {
        throw new Error(
          result.error ||
            t('Could not resume the queue', 'No se pudo reanudar la cola'),
        );
      }
      await loadConversation(
        selectedAgent.id,
        selectedAgent.environment,
        true,
      );
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not resume the queue', 'No se pudo reanudar la cola'),
        'danger',
      );
    } finally {
      setQueueBusyId(null);
    }
  };

  const handleLaunchAgent = async (workspace: OrcaWorkspaceSummary) => {
    const available = installedAgents.filter(
      (item) => item.environment === workspace.environment,
    );
    const agent =
      available.find((item) => item.id === launchAgentId)?.id ??
      available[0]?.id ??
      '';
    const model = launchModels.some((item) => item.id === launchModelId)
      ? launchModelId
      : undefined;
    if (!agent || launching || launchModelsLoading) return;
    setLaunching(true);
    try {
      const res = await api.orca.launchAgent({
        worktreeId: workspace.id,
        agent,
        ...(model ? { model } : {}),
        ...(launchPrompt.trim() ? { prompt: launchPrompt.trim() } : {}),
        surface: 'chat',
        environment: workspace.environment,
      });
      setLaunchPrompt('');
      ui.toast(t('Agent session launched', 'Sesión de agente iniciada'), 'ok');
      await loadAll(true);
      if (res.sessionId) {
        applySessionSelection(res.sessionId);
      }
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not launch agent', 'No se pudo iniciar el agente'),
        'danger',
      );
    } finally {
      setLaunching(false);
    }
  };

  const handleActivateWorkspace = async (workspace: OrcaWorkspaceSummary) => {
    try {
      await api.orca.activateWorkspace(workspace.id, workspace.environment);
      ui.toast(t('Opened in Orca', 'Abierto en Orca'), 'ok');
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not activate workspace', 'No se pudo abrir en Orca'),
        'danger',
      );
    }
  };

  const handleDeleteWorkspace = async (workspace: OrcaWorkspaceSummary) => {
    const name = workspace.displayName || workspace.branch || workspace.path;
    const confirmed = await ui.confirm({
      title: t('Delete workspace', 'Eliminar workspace'),
      message: t(
        'Delete "{name}" and its folder? Its sessions will be closed and uncommitted changes will be lost.',
        '¿Eliminar "{name}" y su carpeta? Se cerrarán sus sesiones y se perderán los cambios sin commitear.',
        { name },
      ),
      confirmLabel: t('Delete', 'Eliminar'),
      cancelLabel: t('Cancel', 'Cancelar'),
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.orca.deleteWorkspace(workspace.id, workspace.environment);
      ui.toast(t('Workspace deleted', 'Workspace eliminado'), 'ok');
      setSelection({ kind: 'none' });
      clearOrcaView(activeProfileId);
      if (agentParam) setSearchParams({}, { replace: true });
      await loadAll(true);
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not delete workspace', 'No se pudo eliminar el workspace'),
        'danger',
      );
    }
  };

  const openNewWorkspaceModal = (projectId: string | null) => {
    setWorkspaceModalProjectId(projectId ?? orderedProjects[0]?.id ?? null);
    setWorkspaceModalOpen(true);
  };

  const activeSessionWorkspace = useMemo(
    () => (selectedAgent ? findWorkspaceForAgent(selectedAgent) : null),
    [selectedAgent, findWorkspaceForAgent],
  );

  const siblingWorkspaceSessions = useMemo(() => {
    if (!activeSessionWorkspace) return [];
    return workspaceAgentsMap.get(activeSessionWorkspace.workspace.id) ?? [];
  }, [activeSessionWorkspace, workspaceAgentsMap]);

  const shellStyle = useMemo(
    () =>
      railCollapsed
        ? undefined
        : ({ '--orca-rail-width': `${railWidth}px` } as React.CSSProperties),
    [railCollapsed, railWidth],
  );

  const renderRailSessionItem = (agent: OrcaAgent) => {
    const tone = stateTone(agent.state);
    const isWorking = tone === 'is-working';
    const isActive =
      selection.kind === 'session' && selection.agentId === agent.id;
    const age = shortRelativeTime(agent.updatedAt, t);
    const contextLabel = [agent.repo, agent.workspace]
      .filter(Boolean)
      .join(' / ');

    return (
      <button
        key={agent.id}
        type="button"
        className={`orca-rail-session-row${isActive ? ' is-selected' : ''}${
          isWorking ? ' is-working' : ''
        }`}
        onClick={() => selectSession(agent)}
        title={`${agentTitle(agent)}${contextLabel ? `\n${contextLabel}` : ''}`}
      >
        <span className="orca-rail-session-icon">
          <ProviderBadge agent={agent.agent} size="xs" bare />
        </span>
        <span className="orca-rail-session-body">
          <span className="orca-rail-session-top">
            <span className="orca-rail-session-title">{agentTitle(agent)}</span>
            {isWorking ? (
              <span
                className="orca-rail-live-dot"
                title={t('Working', 'Trabajando')}
              />
            ) : (
              age && <span className="orca-rail-session-age">{age}</span>
            )}
          </span>
          <span className="orca-rail-session-sub">
            {contextLabel || providerMeta(agent.agent).label}
            {agent.model ? ` · ${modelLabel(agent.model)}` : ''}
          </span>
        </span>
      </button>
    );
  };

  return (
    <div className="orca-page">
      {error && <div className="alert orca-banner-alert">{error}</div>}

      <div
        className={`orca-shell${railCollapsed ? ' is-rail-collapsed' : ''}${
          resizingRail ? ' is-resizing' : ''
        }`}
        style={shellStyle}
      >
        {!railCollapsed && (
          <aside
            className="orca-rail"
            aria-label={t('Agents navigator', 'Navegador de agentes')}
          >
            <div className="orca-rail-header">
              <div
                className="orca-rail-tabs"
                role="tablist"
                aria-label={t('Navigator view', 'Vista del navegador')}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={railView === 'workspaces'}
                  className={`orca-rail-tab${
                    railView === 'workspaces' ? ' is-active' : ''
                  }`}
                  onClick={() => setRailView('workspaces')}
                >
                  {t('Workspaces', 'Workspaces')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={railView === 'sessions'}
                  className={`orca-rail-tab${
                    railView === 'sessions' ? ' is-active' : ''
                  }`}
                  onClick={() => setRailView('sessions')}
                >
                  <span>{t('Sessions', 'Sesiones')}</span>
                  {visibleSessions.length > 0 && (
                    <span className="orca-rail-tab-badge">
                      {visibleSessions.length}
                    </span>
                  )}
                </button>
              </div>

              <div className="orca-rail-head-actions">
                <AddProjectMenu onSelect={(mode) => setProjectModalMode(mode)} />
                <button
                  type="button"
                  className="orca-rail-icon-btn"
                  onClick={() => setRailCollapsed(true)}
                  title={t('Hide explorer', 'Ocultar explorador')}
                  aria-label={t('Hide explorer', 'Ocultar explorador')}
                >
                  <Icon name="sidebar" width={13} height={13} />
                </button>
              </div>
            </div>

            <div className="orca-rail-search-wrap">
              <div className="orca-rail-search">
                <Icon name="search" width={12} height={12} />
                <input
                  ref={railSearchRef}
                  value={search}
                  placeholder={
                    railView === 'sessions'
                      ? t('Filter sessions…', 'Filtrar sesiones…')
                      : t('Filter projects, branches…', 'Filtrar proyectos, ramas…')
                  }
                  aria-label={t('Search agents', 'Buscar agentes')}
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && search) {
                      event.preventDefault();
                      setSearch('');
                    }
                  }}
                />
                {search ? (
                  <button
                    type="button"
                    className="orca-rail-search-clear"
                    onClick={() => setSearch('')}
                    aria-label={t('Clear search', 'Limpiar búsqueda')}
                  >
                    <Icon name="x" width={11} height={11} />
                  </button>
                ) : (
                  <kbd className="orca-rail-kbd">/</kbd>
                )}
              </div>

            </div>

            <div className="orca-rail-scroll">
              {loading && (railView === 'sessions' ? agents.length === 0 : projects.length === 0) ? (
                <div className="orca-rail-skeleton">
                  <Skeleton lines={2} />
                  <Skeleton lines={2} />
                  <Skeleton lines={2} />
                </div>
              ) : railView === 'sessions' ? (
                filteredRailSessions.length === 0 ? (
                  <div className="orca-rail-empty">
                    <Icon name="bot" width={16} height={16} />
                    <span>
                      {visibleSessions.length === 0
                        ? t('No active sessions.', 'Sin sesiones activas.')
                        : t('No matching sessions.', 'Sin coincidencias.')}
                    </span>
                    {search && (
                      <button
                        type="button"
                        className="orca-rail-reset-btn"
                        onClick={() => setSearch('')}
                      >
                        {t('Reset filter', 'Limpiar filtro')}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="orca-rail-sessions-feed">
                    <div className="orca-rail-feed-list">
                      {filteredRailSessions.map(renderRailSessionItem)}
                    </div>
                  </div>
                )
              ) : displayProjects.length === 0 ? (
                <div className="orca-rail-empty">
                  <Icon name="folder" width={16} height={16} />
                  <span>
                    {projects.length === 0
                      ? t('No projects yet.', 'Todavía no hay proyectos.')
                      : t(
                          'No matching projects or workspaces.',
                          'Sin coincidencias.',
                        )}
                  </span>
                  {search && (
                    <button
                      type="button"
                      className="orca-rail-reset-btn"
                      onClick={() => setSearch('')}
                    >
                      {t('Reset filter', 'Limpiar filtro')}
                    </button>
                  )}
                </div>
              ) : (
                <div
                  className={`orca-tree${archivedCount > 0 ? ' has-archived' : ''}`}
                >
                  {displayProjects.map(({ project, workspaces }, index) => {
                    const archived = archivedProjects.has(project.id);
                    const collapsed =
                      !search.trim() &&
                      collapsedProjects.has(project.id);
                    const mainWorkspace = project.workspaces.find(
                      (workspace) => workspace.isMainWorktree,
                    );
                    const isMainSelected =
                      selection.kind === 'workspace' &&
                      selection.projectId === project.id &&
                      mainWorkspace?.id === selection.workspaceId;
                    const projectSessionsCount = project.workspaces.reduce(
                      (acc, ws) =>
                        acc + (workspaceAgentsMap.get(ws.id)?.length ?? 0),
                      0,
                    );
                    const projectHasWorking = project.workspaces.some((ws) =>
                      (workspaceAgentsMap.get(ws.id) ?? []).some(
                        (a) => a.state === 'working',
                      ),
                    );
                    return (
                      <Fragment key={project.id}>
                        {index === firstArchivedIndex && (
                          <button
                            type="button"
                            className="orca-archived-head"
                            onClick={() =>
                              setArchivedCollapsed((value) => !value)
                            }
                            aria-expanded={!archivedCollapsed}
                          >
                            <Icon
                              name={
                                archivedCollapsed
                                  ? 'chevron-right'
                                  : 'chevron-down'
                              }
                              width={10}
                              height={10}
                            />
                            <Icon name="archive" width={11} height={11} />
                            <span>{t('Archived', 'Archivados')}</span>
                            <span className="orca-archived-count">
                              {archivedCount}
                            </span>
                          </button>
                        )}
                        {archived && archivedCollapsed ? null : (
                          <div
                            className={`orca-tree-project${
                              archived ? ' is-archived' : ''
                            }${
                              draggedProjectId === project.id
                                ? ' is-dragging'
                                : ''
                            }${
                              dropTarget?.projectId === project.id
                                ? ` is-drop-${dropTarget.position}`
                                : ''
                            }`}
                            onDragOver={(event) => {
                              if (archived) return;
                              event.preventDefault();
                              event.dataTransfer.dropEffect = 'move';
                              if (
                                !draggedProjectId ||
                                draggedProjectId === project.id
                              ) {
                                return;
                              }
                              const rect =
                                event.currentTarget.getBoundingClientRect();
                              const position =
                                event.clientY < rect.top + rect.height / 2
                                  ? 'before'
                                  : 'after';
                              setDropTarget({ projectId: project.id, position });
                            }}
                            onDragLeave={(event) => {
                              if (
                                !event.currentTarget.contains(
                                  event.relatedTarget as Node,
                                )
                              ) {
                                setDropTarget(null);
                              }
                            }}
                            onDrop={(event) => {
                              if (archived) return;
                              event.preventDefault();
                              const source =
                                event.dataTransfer.getData('text/plain') ||
                                draggedProjectId;
                              if (source && source !== project.id) {
                                const rect =
                                  event.currentTarget.getBoundingClientRect();
                                const position =
                                  event.clientY < rect.top + rect.height / 2
                                    ? 'before'
                                    : 'after';
                                reorderProjects(source, project.id, position);
                              }
                              setDraggedProjectId(null);
                              setDropTarget(null);
                            }}
                          >
                            <div
                              className="orca-tree-project-row"
                              draggable={!archived}
                              onDragStart={(event) => {
                                if (archived) return;
                                event.dataTransfer.effectAllowed = 'move';
                                event.dataTransfer.setData(
                                  'text/plain',
                                  project.id,
                                );
                                setDraggedProjectId(project.id);
                              }}
                              onDragEnd={() => {
                                setDraggedProjectId(null);
                                setDropTarget(null);
                              }}
                            >
                              <button
                                type="button"
                                className="orca-tree-project-chevron"
                                onClick={() => toggleProjectCollapse(project.id)}
                                aria-expanded={!collapsed}
                                aria-label={
                                  collapsed
                                    ? t('Expand project', 'Expandir proyecto')
                                    : t('Collapse project', 'Colapsar proyecto')
                                }
                              >
                                <Icon
                                  name={
                                    collapsed ? 'chevron-right' : 'chevron-down'
                                  }
                                  width={10}
                                  height={10}
                                />
                              </button>
                              <button
                                type="button"
                                className={`orca-tree-project-open${
                                  collapsed && isMainSelected
                                    ? ' is-selected'
                                    : ''
                                }`}
                                onClick={() =>
                                  selectProjectMainWorkspace(project)
                                }
                                title={t(
                                  'Open main workspace',
                                  'Abrir workspace principal',
                                )}
                              >
                                <span className="orca-tree-project-name">
                                  {project.displayName}
                                </span>
                                {multiHost && (
                                  <span
                                    className="orca-host-chip"
                                    title={project.hostId}
                                  >
                                    {project.hostName}
                                  </span>
                                )}
                                {collapsed && projectHasWorking && (
                                  <span className="orca-rail-live-dot" />
                                )}
                                {collapsed &&
                                  !projectHasWorking &&
                                  projectSessionsCount > 0 && (
                                    <span className="orca-mini-count">
                                      {projectSessionsCount}
                                    </span>
                                  )}
                              </button>
                              <span className="orca-tree-project-actions">
                                <button
                                  type="button"
                                  className="orca-tree-add-btn"
                                  onClick={() =>
                                    openNewWorkspaceModal(project.id)
                                  }
                                  title={t(
                                    'New workspace in {name}',
                                    'Nuevo workspace en {name}',
                                    { name: project.displayName },
                                  )}
                                  aria-label={t(
                                    'New workspace in {name}',
                                    'Nuevo workspace en {name}',
                                    { name: project.displayName },
                                  )}
                                >
                                  <Icon name="plus" width={12} height={12} />
                                </button>
                                <button
                                  type="button"
                                  className="orca-tree-archive-btn"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    toggleProjectArchived(project.id);
                                  }}
                                  title={
                                    archived
                                      ? t(
                                          'Unarchive project',
                                          'Desarchivar proyecto',
                                        )
                                      : t(
                                          'Archive project',
                                          'Archivar proyecto',
                                        )
                                  }
                                  aria-label={
                                    archived
                                      ? t(
                                          'Unarchive project',
                                          'Desarchivar proyecto',
                                        )
                                      : t(
                                          'Archive project',
                                          'Archivar proyecto',
                                        )
                                  }
                                >
                                  <Icon
                                    name={
                                      archived ? 'archive-restore' : 'archive'
                                    }
                                    width={11}
                                    height={11}
                                  />
                                </button>
                              </span>
                            </div>

                            {!collapsed && (
                              <div className="orca-tree-workspaces">
                                {workspaces.length === 0 ? (
                                  <div className="orca-tree-ws-empty">
                                    {t('No workspaces', 'Sin workspaces')}
                                  </div>
                                ) : (
                                  workspaces.map((ws) => {
                                    const wsAgents =
                                      workspaceAgentsMap.get(ws.id) ?? [];
                                    const wsWorking = wsAgents.some(
                                      (a) => a.state === 'working',
                                    );
                                    const isWsSelected =
                                      selection.kind === 'workspace' &&
                                      selection.workspaceId === ws.id;
                                    const hasSelectedSession =
                                      selection.kind === 'session' &&
                                      wsAgents.some(
                                        (a) => a.id === selection.agentId,
                                      );
                                    const explicitExpand =
                                      expandedWorkspaces[ws.id];
                                    const showInlineSessions =
                                      wsAgents.length > 0 &&
                                      (explicitExpand !== undefined
                                        ? explicitExpand
                                        : isWsSelected ||
                                          hasSelectedSession ||
                                          wsWorking ||
                                          Boolean(search.trim()));

                                    return (
                                      <div
                                        className="orca-tree-ws-block"
                                        key={ws.id}
                                      >
                                        <div
                                          role="button"
                                          tabIndex={0}
                                          className={`orca-tree-ws-row${
                                            isWsSelected ? ' is-selected' : ''
                                          }${
                                            hasSelectedSession
                                              ? ' is-ancestor'
                                              : ''
                                          }${wsWorking ? ' is-working' : ''}`}
                                          onClick={() =>
                                            selectWorkspace(project.id, ws.id)
                                          }
                                          onKeyDown={(event) => {
                                            if (
                                              event.key === 'Enter' ||
                                              event.key === ' '
                                            ) {
                                              event.preventDefault();
                                              selectWorkspace(
                                                project.id,
                                                ws.id,
                                              );
                                            }
                                          }}
                                        >
                                          <span
                                            className="orca-ws-indicator"
                                            title={
                                              wsWorking
                                                ? t(
                                                    'Agent working',
                                                    'Agente trabajando',
                                                  )
                                                : workspaceStatusLabel(
                                                    ws.workspaceStatus,
                                                    t,
                                                  )
                                            }
                                          >
                                            {wsWorking ? (
                                              <span
                                                className="orca-status-spinner"
                                                aria-hidden="true"
                                              />
                                            ) : (
                                              <span
                                                className={`orca-status-dot ${workspaceStatusTone(
                                                  ws.workspaceStatus,
                                                )}`}
                                                aria-hidden="true"
                                              />
                                            )}
                                          </span>
                                          <span className="orca-tree-ws-text">
                                            <span className="orca-tree-ws-name">
                                              {ws.displayName}
                                            </span>
                                            {ws.branch &&
                                              ws.branch !== ws.displayName && (
                                                <span className="orca-tree-ws-branch">
                                                  {ws.branch}
                                                </span>
                                              )}
                                          </span>
                                          <span className="orca-tree-ws-badges">
                                            {ws.linkedPrs &&
                                              ws.linkedPrs.length > 0 && (
                                                <span className="orca-mini-pr">
                                                  #{ws.linkedPrs[0]?.number}
                                                </span>
                                              )}
                                            {wsAgents.length > 0 && (
                                              <button
                                                type="button"
                                                className={`orca-mini-count${
                                                  showInlineSessions
                                                    ? ' is-open'
                                                    : ''
                                                }`}
                                                onClick={(event) => {
                                                  event.stopPropagation();
                                                  toggleWorkspaceSessions(
                                                    ws.id,
                                                    showInlineSessions,
                                                  );
                                                }}
                                                title={
                                                  showInlineSessions
                                                    ? t(
                                                        'Hide sessions',
                                                        'Ocultar sesiones',
                                                      )
                                                    : t(
                                                        'Show sessions',
                                                        'Mostrar sesiones',
                                                      )
                                                }
                                              >
                                                {wsAgents.length}
                                              </button>
                                            )}
                                          </span>
                                          {!ws.isMainWorktree && (
                                            <button
                                              type="button"
                                              className="orca-tree-ws-delete"
                                              onClick={(event) => {
                                                event.stopPropagation();
                                                void handleDeleteWorkspace(ws);
                                              }}
                                              title={t(
                                                'Delete workspace',
                                                'Eliminar workspace',
                                              )}
                                              aria-label={t(
                                                'Delete workspace',
                                                'Eliminar workspace',
                                              )}
                                            >
                                              <Icon
                                                name="trash"
                                                width={11}
                                                height={11}
                                              />
                                            </button>
                                          )}
                                        </div>

                                        {showInlineSessions && (
                                          <div className="orca-tree-sessions">
                                            {wsAgents.map((agent) => {
                                              const isSessActive =
                                                selection.kind === 'session' &&
                                                selection.agentId === agent.id;
                                              const sessWorking =
                                                agent.state === 'working';
                                              return (
                                                <button
                                                  key={agent.id}
                                                  type="button"
                                                  className={`orca-tree-session-row${
                                                    isSessActive
                                                      ? ' is-selected'
                                                      : ''
                                                  }${
                                                    sessWorking
                                                      ? ' is-working'
                                                      : ''
                                                  }`}
                                                  onClick={() =>
                                                    selectSession(agent)
                                                  }
                                                  title={`${agentTitle(agent)}${
                                                    agent.model
                                                      ? ` · ${modelLabel(agent.model)}`
                                                      : ''
                                                  }`}
                                                >
                                                  <ProviderBadge
                                                    agent={agent.agent}
                                                    size="xs"
                                                    bare
                                                  />
                                                  <span className="orca-tree-session-title">
                                                    {agentTitle(agent)}
                                                  </span>
                                                  {sessWorking ? (
                                                    <span
                                                      className="orca-rail-live-dot"
                                                      aria-label={t(
                                                        'Working',
                                                        'Trabajando',
                                                      )}
                                                    />
                                                  ) : (
                                                    <span className="orca-tree-session-age">
                                                      {shortRelativeTime(
                                                        agent.updatedAt,
                                                        t,
                                                      )}
                                                    </span>
                                                  )}
                                                </button>
                                              );
                                            })}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </Fragment>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="orca-rail-footer">
              <span className="orca-rail-summary">
                <span>
                  {totalWorkspacesCount}{' '}
                  {totalWorkspacesCount === 1
                    ? t('workspace', 'workspace')
                    : t('workspaces', 'workspaces')}
                </span>
              </span>
              <button
                type="button"
                className="orca-rail-icon-btn is-sm"
                onClick={() => void loadAll(true)}
                title={t('Refresh projects & agents', 'Actualizar proyectos y agentes')}
                aria-label={t(
                  'Refresh projects & agents',
                  'Actualizar proyectos y agentes',
                )}
              >
                <Icon
                  name="refresh"
                  width={12}
                  height={12}
                  className={refreshing ? 'is-spinning' : undefined}
                />
              </button>
            </div>

            <div
              className="orca-rail-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label={t('Resize explorer', 'Redimensionar explorador')}
              onMouseDown={startResizeRail}
              onDoubleClick={() => setRailWidth(DEFAULT_RAIL_WIDTH)}
            />
          </aside>
        )}

        <section className="orca-stage">
          {selection.kind === 'session' && selectedAgent ? (
            <div className="orca-chat-view">
              <header className="orca-stage-head orca-chat-head">
                <div className="orca-chat-head-left">
                  {railCollapsed && (
                    <button
                      type="button"
                      className="orca-tool-icon-btn"
                      onClick={() => setRailCollapsed(false)}
                      title={t('Show explorer', 'Mostrar explorador')}
                      aria-label={t('Show explorer', 'Mostrar explorador')}
                    >
                      <Icon name="sidebar" width={14} height={14} />
                    </button>
                  )}

                  {activeSessionWorkspace && (
                    <button
                      type="button"
                      className="orca-tool-icon-btn orca-chat-back-btn"
                      onClick={() =>
                        selectWorkspace(
                          activeSessionWorkspace.project.id,
                          activeSessionWorkspace.workspace.id,
                        )
                      }
                      title={t(
                        'Back to {project} / {workspace}',
                        'Volver a {project} / {workspace}',
                        {
                          project: activeSessionWorkspace.project.displayName,
                          workspace:
                            activeSessionWorkspace.workspace.displayName,
                        },
                      )}
                      aria-label={t('Back to workspace', 'Volver al workspace')}
                    >
                      <Icon name="chevron-left" width={14} height={14} />
                    </button>
                  )}

                  <span className="orca-chat-head-avatar">
                    <ProviderBadge agent={selectedAgent.agent} size="sm" bare />
                  </span>

                  <div className="orca-chat-head-identity">
                    <div className="orca-stage-title-row">
                      <h2
                        className="orca-stage-title"
                        title={agentTitle(selectedAgent)}
                      >
                        {agentTitle(selectedAgent)}
                      </h2>
                      {selectedAgent.kind === 'chat' && (
                        <button
                          type="button"
                          className="orca-title-edit"
                          onClick={() => void renameAgent(selectedAgent)}
                          title={t('Rename session', 'Renombrar sesión')}
                          aria-label={t('Rename session', 'Renombrar sesión')}
                        >
                          <Icon name="edit" width={11} height={11} />
                        </button>
                      )}
                    </div>

                    <div className="orca-chat-head-sub">
                      {activeSessionWorkspace ? (
                        <button
                          type="button"
                          className="orca-chat-ws-link"
                          onClick={() =>
                            selectWorkspace(
                              activeSessionWorkspace.project.id,
                              activeSessionWorkspace.workspace.id,
                            )
                          }
                        >
                          <span>
                            {activeSessionWorkspace.project.displayName}
                          </span>
                          <span className="orca-breadcrumb-sep">/</span>
                          <span>
                            {activeSessionWorkspace.workspace.displayName}
                          </span>
                        </button>
                      ) : (
                        <span className="orca-chat-ws-static">
                          {selectedAgent.repo || t('Agent', 'Agente')}
                          {selectedAgent.workspace
                            ? ` / ${selectedAgent.workspace}`
                            : ''}
                        </span>
                      )}

                      {selectedAgent.model && (
                        <>
                          <span className="orca-meta-sep" aria-hidden="true">
                            ·
                          </span>
                          <span
                            className="orca-chat-model-text"
                            title={selectedAgent.model}
                          >
                            {modelLabel(selectedAgent.model)}
                          </span>
                        </>
                      )}

                      {activeSessionWorkspace &&
                        siblingWorkspaceSessions.length > 1 && (
                          <>
                            <span className="orca-meta-sep" aria-hidden="true">
                              ·
                            </span>
                            <SessionSwitcherMenu
                              sessions={siblingWorkspaceSessions}
                              currentId={selectedAgent.id}
                              onSelect={selectSession}
                              onNewChat={() =>
                                selectWorkspace(
                                  activeSessionWorkspace.project.id,
                                  activeSessionWorkspace.workspace.id,
                                )
                              }
                            />
                          </>
                        )}
                    </div>
                  </div>
                </div>

                <div className="orca-stage-actions">
                  {isAgentWorking && (
                    <span
                      className={`orca-head-live-pill${
                        pendingPrompt ? ' is-waiting' : ''
                      }`}
                    >
                      <span
                        className={`orca-status-dot sm ${
                          pendingPrompt ? 'is-waiting' : 'is-working'
                        }`}
                      />
                      {pendingPrompt
                        ? t('Needs input', 'Te necesita')
                        : t('Working', 'Trabajando')}
                    </span>
                  )}

                  <div className="orca-icon-toolbar">
                    <button
                      className={`orca-tool-icon-btn${
                        chatSearchOpen ? ' is-active' : ''
                      }`}
                      type="button"
                      title={t(
                        'Search in conversation',
                        'Buscar en la conversación',
                      )}
                      aria-label={t(
                        'Search in conversation',
                        'Buscar en la conversación',
                      )}
                      onClick={() => {
                        setChatSearchOpen((open) => {
                          if (open) setChatSearchQuery('');
                          return !open;
                        });
                      }}
                    >
                      <Icon name="search" width={13} height={13} />
                    </button>
                    {orcaShowToolCalls && totalToolGroups > 0 && (
                      <button
                        className={`orca-tool-icon-btn${
                          expandAllTools ? ' is-active' : ''
                        }`}
                        type="button"
                        title={
                          expandAllTools
                            ? t('Collapse tool calls', 'Contraer herramientas')
                            : t('Expand all tool calls', 'Expandir herramientas')
                        }
                        aria-label={t(
                          'Toggle tool calls',
                          'Alternar herramientas',
                        )}
                        onClick={() => setExpandAllTools((value) => !value)}
                      >
                        <Icon name="terminal" width={13} height={13} />
                      </button>
                    )}
                    <button
                      className="orca-tool-icon-btn"
                      type="button"
                      title={t(
                        'Refresh conversation',
                        'Actualizar conversación',
                      )}
                      aria-label={t(
                        'Refresh conversation',
                        'Actualizar conversación',
                      )}
                      onClick={() =>
                        void loadConversation(
                          selectedAgent.id,
                          selectedAgent.environment,
                          false,
                        )
                      }
                    >
                      <Icon
                        name="refresh"
                        width={13}
                        height={13}
                        className={
                          conversationLoading ? 'is-spinning' : undefined
                        }
                      />
                    </button>
                    <button
                      className="orca-tool-icon-btn"
                      type="button"
                      title={t(
                        'Open in floating window',
                        'Abrir en ventana flotante',
                      )}
                      aria-label={t(
                        'Open in floating window',
                        'Abrir en ventana flotante',
                      )}
                      onClick={floatSelectedAgent}
                    >
                      <Icon name="float" width={13} height={13} />
                    </button>
                    <button
                      className={`orca-tool-icon-btn${
                        copiedSessionId ? ' is-copied' : ''
                      }`}
                      type="button"
                      title={t('Copy session ID', 'Copiar ID de sesión')}
                      aria-label={t('Copy session ID', 'Copiar ID de sesión')}
                      onClick={() => {
                        void copyText(
                          selectedAgent.id,
                          t('Session ID', 'ID de sesión'),
                        );
                        setCopiedSessionId(true);
                        window.setTimeout(() => setCopiedSessionId(false), 1500);
                      }}
                    >
                      <Icon
                        name={copiedSessionId ? 'check' : 'copy'}
                        width={13}
                        height={13}
                      />
                    </button>
                    {selectedAgent.worktreePath && (
                      <a
                        className="orca-tool-icon-btn"
                        href={vscodeHref(selectedAgent.worktreePath)}
                        title={t('Open in VS Code', 'Abrir en VS Code')}
                        aria-label={t('Open in VS Code', 'Abrir en VS Code')}
                      >
                        <Icon name="code" width={13} height={13} />
                      </a>
                    )}
                    {selectedAgent.kind === 'chat' && (
                      <>
                        <span
                          className="orca-toolbar-sep"
                          aria-hidden="true"
                        />
                        <button
                          className="orca-tool-icon-btn is-danger"
                          type="button"
                          disabled={closingAgentId === selectedAgent.id}
                          title={t('Close session', 'Cerrar sesión')}
                          aria-label={t('Close session', 'Cerrar sesión')}
                          onClick={() =>
                            void closeAgent(
                              selectedAgent,
                              activeSessionWorkspace?.project.id ?? null,
                              activeSessionWorkspace?.workspace.id ?? null,
                            )
                          }
                        >
                          <Icon name="trash" width={13} height={13} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </header>

              {chatSearchOpen && (
                <div className="orca-chat-search-bar">
                  <div className="orca-chat-search-inner">
                    <Icon name="search" width={12} height={12} />
                    <input
                      ref={chatSearchInputRef}
                      value={chatSearchQuery}
                      onChange={(event) =>
                        setChatSearchQuery(event.target.value)
                      }
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          setChatSearchQuery('');
                          setChatSearchOpen(false);
                        }
                      }}
                      placeholder={t(
                        'Filter messages and tool calls…',
                        'Filtrar mensajes y herramientas…',
                      )}
                      aria-label={t(
                        'Filter conversation',
                        'Filtrar conversación',
                      )}
                    />
                    {chatSearchQuery.trim() && (
                      <span className="orca-chat-search-count">
                        {t('{shown} of {total}', '{shown} de {total}', {
                          shown: visibleEntries.length,
                          total: groupedEntries.length,
                        })}
                      </span>
                    )}
                    <button
                      type="button"
                      className="orca-chat-search-close"
                      onClick={() => {
                        setChatSearchQuery('');
                        setChatSearchOpen(false);
                      }}
                      aria-label={t('Close search', 'Cerrar búsqueda')}
                    >
                      <Icon name="x" width={12} height={12} />
                    </button>
                  </div>
                </div>
              )}

              <div className="orca-chat-scroll-wrap">
                <div
                  className="orca-chat-stream"
                  ref={messagesRef}
                  onScroll={handleMessagesScroll}
                >
                  <div className="orca-chat-column">
                    {conversationLoading && !conversation ? (
                      <div className="orca-chat-skeleton">
                        <Skeleton lines={3} />
                        <Skeleton lines={5} />
                        <Skeleton lines={2} />
                      </div>
                    ) : conversationError ? (
                      <div className="alert">{conversationError}</div>
                    ) : groupedEntries.length > 0 ? (
                      <>
                        {conversation?.limited && (
                          <div className="orca-chat-limited-pill">
                            <Icon name="clock" width={11} height={11} />
                            <span>
                              {t(
                                'Showing partial history',
                                'Mostrando historial parcial',
                              )}
                            </span>
                          </div>
                        )}
                        {visibleEntries.length === 0 ? (
                          <div className="orca-chat-empty is-compact">
                            <Icon name="search" width={18} height={18} />
                            <strong>
                              {t(
                                'No matching messages',
                                'Sin mensajes coincidentes',
                              )}
                            </strong>
                            <p>
                              {t(
                                'Try a different keyword or clear the filter.',
                                'Probá otra palabra clave o limpiá el filtro.',
                              )}
                            </p>
                          </div>
                        ) : (
                          visibleEntries.map((item, index) => {
                            if (item.kind === 'tool-group') {
                              return (
                                <ToolCallGroup
                                  key={item.key}
                                  items={item.items}
                                  defaultExpanded={expandAllTools}
                                />
                              );
                            }
                            if (item.kind === 'interrupted') {
                              return (
                                <div
                                  className="orca-msg-interrupted-row"
                                  key={item.key}
                                >
                                  <span className="orca-msg-interrupted-pill">
                                    <Icon name="stop" width={8} height={8} />
                                    {t(
                                      'Response interrupted',
                                      'Respuesta interrumpida',
                                    )}
                                  </span>
                                </div>
                              );
                            }
                            if (item.kind === 'prompt') {
                              return (
                                <AgentPromptCard
                                  key={item.key}
                                  entry={item.entry}
                                  agentId={selectedAgent.id}
                                  environment={selectedAgent.environment}
                                  onResponded={handlePromptResponded}
                                />
                              );
                            }
                            if (item.kind === 'other') {
                              return (
                                <div className="orca-msg-system" key={item.key}>
                                  {item.entry.text}
                                </div>
                              );
                            }
                            const isUser = item.entry.role === 'user';
                            const isCopied = copiedMsgKey === item.key;
                            if (isUser) {
                              const isCancelledPrompt = Boolean(
                                item.cancelledWithoutReply,
                              );
                              return (
                                <div
                                  className={`orca-msg-user-turn${
                                    isCancelledPrompt ? ' is-interrupted' : ''
                                  }`}
                                  key={item.key}
                                >
                                  <div className="orca-msg-user-card">
                                    <p>{item.entry.text}</p>
                                    <button
                                      type="button"
                                      className={`orca-msg-copy-btn orca-msg-user-copy${
                                        isCopied ? ' is-copied' : ''
                                      }`}
                                      onClick={() => {
                                        void copyText(
                                          item.entry.text,
                                          t('Message', 'Mensaje'),
                                        );
                                        setCopiedMsgKey(item.key);
                                        window.setTimeout(
                                          () =>
                                            setCopiedMsgKey((cur) =>
                                              cur === item.key ? null : cur,
                                            ),
                                          1500,
                                        );
                                      }}
                                    >
                                      <Icon
                                        name={isCopied ? 'check' : 'copy'}
                                        width={11}
                                        height={11}
                                      />
                                      {isCopied
                                        ? t('Copied', 'Copiado')
                                        : t('Copy', 'Copiar')}
                                    </button>
                                  </div>
                                  {isCancelledPrompt && (
                                    <div className="orca-msg-user-status">
                                      <span className="orca-msg-interrupted-pill">
                                        <Icon name="stop" width={8} height={8} />
                                        {t('Interrupted', 'Interrumpido')}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              );
                            }
                            const prev =
                              index > 0 ? visibleEntries[index - 1] : null;
                            const isTurnStart =
                              !prev ||
                              prev.kind === 'interrupted' ||
                              (prev.kind === 'message' &&
                                prev.entry.role === 'user');
                            const agentMeta = providerMeta(selectedAgent.agent);
                            return (
                              <article
                                className={`orca-msg-assistant${
                                  isTurnStart
                                    ? ' is-turn-start'
                                    : ' is-continuation'
                                }`}
                                key={item.key}
                              >
                                <div className="orca-msg-assistant-head">
                                  {isTurnStart ? (
                                    <div className="orca-msg-assistant-author">
                                      <ProviderBadge
                                        agent={selectedAgent.agent}
                                        size="xs"
                                        bare
                                      />
                                      <span className="orca-msg-author-name">
                                        {agentMeta.label}
                                      </span>
                                    </div>
                                  ) : (
                                    <span />
                                  )}
                                  <button
                                    type="button"
                                    className={`orca-msg-copy-btn${
                                      isCopied ? ' is-copied' : ''
                                    }`}
                                    onClick={() => {
                                      void copyText(
                                        item.entry.text,
                                        t('Message', 'Mensaje'),
                                      );
                                      setCopiedMsgKey(item.key);
                                      window.setTimeout(
                                        () =>
                                          setCopiedMsgKey((cur) =>
                                            cur === item.key ? null : cur,
                                          ),
                                        1500,
                                      );
                                    }}
                                  >
                                    <Icon
                                      name={isCopied ? 'check' : 'copy'}
                                      width={11}
                                      height={11}
                                    />
                                    {isCopied
                                      ? t('Copied', 'Copiado')
                                      : t('Copy', 'Copiar')}
                                  </button>
                                </div>
                                <div className="orca-msg-assistant-body">
                                  <AgentMessageContent
                                    content={item.entry.text}
                                    images={item.entry.images}
                                    agentId={selectedAgent.id}
                                    environment={selectedAgent.environment}
                                  />
                                </div>
                              </article>
                            );
                          })
                        )}
                        {(isAgentWorking || runningCommands.length > 0) && (
                          <div className="orca-working-row">
                            {isAgentWorking && (
                              <div
                                className={`orca-working-indicator${
                                  pendingPrompt ? ' is-waiting' : ''
                                }`}
                              >
                                <ProviderBadge
                                  agent={selectedAgent.agent}
                                  size="xs"
                                  bare
                                />
                                <span className="orca-working-text">
                                  {pendingPrompt
                                    ? t(
                                        'Waiting for your answer',
                                        'Esperando tu respuesta',
                                      )
                                    : t(
                                        '{name} is working',
                                        '{name} está trabajando',
                                        {
                                          name: providerMeta(selectedAgent.agent)
                                            .label,
                                        },
                                      )}
                                </span>
                                {!pendingPrompt && (
                                  <span
                                    className="orca-typing-dots"
                                    aria-hidden="true"
                                  >
                                    <span />
                                    <span />
                                    <span />
                                  </span>
                                )}
                              </div>
                            )}
                            {isAgentWorking &&
                              diffStats &&
                              diffStats.files.length > 0 && (
                                <LiveDiffSummary stats={diffStats} />
                              )}
                            <RunningCommands commands={runningCommands} />
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="orca-chat-empty">
                        <div className="orca-chat-empty-avatar">
                          <ProviderBadge agent={selectedAgent.agent} size="lg" />
                        </div>
                        <strong>
                          {t('Ready to collaborate', 'Listo para trabajar')}
                        </strong>
                        <p>
                          {t(
                            'Send a message below to start working with {name}.',
                            'Mandá un mensaje abajo para empezar a trabajar con {name}.',
                            { name: providerMeta(selectedAgent.agent).label },
                          )}
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {showScrollBottom && (
                  <button
                    type="button"
                    className="orca-scroll-bottom-btn"
                    onClick={scrollToBottom}
                  >
                    <Icon name="chevron-down" width={13} height={13} />
                    {t('Jump to latest', 'Ir al final')}
                  </button>
                )}
              </div>

              <div className="orca-composer-dock">
                <div className="orca-composer-wrap">
                  {(queuedMessages.length > 0 || queuePaused) && (
                    <div className="orca-queue">
                      <div className="orca-queue-head">
                        <div className="orca-queue-title">
                          <Icon name="clock" width={11} height={11} />
                          <span>
                            {t('Queued messages', 'Mensajes en cola')}
                          </span>
                          <span className="orca-queue-count">
                            {queuedMessages.length}
                          </span>
                          {queuePaused && (
                            <span className="orca-queue-paused-pill">
                              {t('Paused', 'Pausada')}
                            </span>
                          )}
                        </div>
                        {queuePaused && (
                          <button
                            type="button"
                            className="orca-queue-resume"
                            onClick={() => void resumeQueue()}
                            disabled={queueBusyId !== null}
                          >
                            <Icon name="play" width={10} height={10} />
                            {t('Resume queue', 'Reanudar cola')}
                          </button>
                        )}
                      </div>
                      <div className="orca-queue-list">
                        {queuedMessages.map((message, idx) => {
                          if (editingQueuedId === message.messageId) {
                            return (
                              <div
                                className="orca-queue-item is-editing"
                                key={message.messageId}
                              >
                                <span className="orca-queue-index">
                                  {idx + 1}
                                </span>
                                <textarea
                                  className="orca-queue-edit-input"
                                  value={editingQueuedText}
                                  onChange={(event) =>
                                    setEditingQueuedText(event.target.value)
                                  }
                                  onKeyDown={(event) => {
                                    if (
                                      event.key === 'Enter' &&
                                      !event.shiftKey
                                    ) {
                                      event.preventDefault();
                                      void saveQueuedEdit(message.messageId);
                                    } else if (event.key === 'Escape') {
                                      cancelQueuedEdit();
                                    }
                                  }}
                                  rows={2}
                                  autoFocus
                                  disabled={queueBusyId !== null}
                                  aria-label={t(
                                    'Edit queued message',
                                    'Editar mensaje encolado',
                                  )}
                                />
                                <div className="orca-queue-actions">
                                  <button
                                    type="button"
                                    className="orca-queue-action"
                                    onClick={() =>
                                      void saveQueuedEdit(message.messageId)
                                    }
                                    disabled={
                                      queueBusyId !== null ||
                                      !editingQueuedText.trim()
                                    }
                                    title={t(
                                      'Save changes',
                                      'Guardar cambios',
                                    )}
                                  >
                                    <Icon
                                      name="check"
                                      width={10}
                                      height={10}
                                    />
                                    {t('Save', 'Guardar')}
                                  </button>
                                  <button
                                    type="button"
                                    className="orca-queue-action"
                                    onClick={cancelQueuedEdit}
                                    disabled={queueBusyId !== null}
                                    title={t('Cancel', 'Cancelar')}
                                  >
                                    {t('Cancel', 'Cancelar')}
                                  </button>
                                </div>
                              </div>
                            );
                          }
                          return (
                            <div
                              className="orca-queue-item"
                              key={message.messageId}
                            >
                              <span className="orca-queue-index">
                                {idx + 1}
                              </span>
                              <span className="orca-queue-text">
                                {message.text ||
                                  (message.kind === 'command'
                                    ? t('Command', 'Comando')
                                    : t(
                                        'Queued message',
                                        'Mensaje encolado',
                                      ))}
                              </span>
                              <div className="orca-queue-actions">
                                <button
                                  type="button"
                                  className="orca-queue-edit"
                                  onClick={() => startQueuedEdit(message)}
                                  disabled={queueBusyId !== null}
                                  title={t(
                                    'Edit queued message',
                                    'Editar mensaje encolado',
                                  )}
                                  aria-label={t(
                                    'Edit queued message',
                                    'Editar mensaje encolado',
                                  )}
                                >
                                  <Icon name="edit" width={11} height={11} />
                                </button>
                                <button
                                  type="button"
                                  className="orca-queue-action"
                                  onClick={() =>
                                    void sendQueuedNow(message.messageId)
                                  }
                                  disabled={queueBusyId !== null}
                                  title={t('Send now', 'Enviar ahora')}
                                >
                                  <Icon name="send" width={10} height={10} />
                                  {t('Send now', 'Enviar ahora')}
                                </button>
                                <button
                                  type="button"
                                  className="orca-queue-remove"
                                  onClick={() =>
                                    void removeQueued(message.messageId)
                                  }
                                  disabled={queueBusyId !== null}
                                  title={t(
                                    'Remove from queue',
                                    'Quitar de la cola',
                                  )}
                                  aria-label={t(
                                    'Remove from queue',
                                    'Quitar de la cola',
                                  )}
                                >
                                  <Icon name="x" width={11} height={11} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void sendMessage();
                    }}
                  >
                    <div
                      className={`orca-composer-box${
                        isAgentWorking ? ' is-working' : ''
                      }${selectedAgent.kind !== 'chat' ? ' is-disabled' : ''}${
                        queuedMessages.length > 0 || queuePaused
                          ? ' has-queue'
                          : ''
                      }`}
                    >
                      {skillAutocomplete.menu}
                      <SkillComposer
                        ref={composerRef}
                        value={draft}
                        skills={skillAutocomplete.skills}
                        minHeight={46}
                        maxHeight={200}
                        placeholder={
                          selectedAgent.kind === 'chat'
                            ? isAgentWorking
                              ? t(
                                  'Queue a follow-up message…',
                                  'Encolá un mensaje de seguimiento…',
                                )
                              : t(
                                  'Message {name}…',
                                  'Escribile a {name}…',
                                  {
                                    name: providerMeta(selectedAgent.agent)
                                      .label,
                                  },
                                )
                            : t(
                                'This terminal agent does not accept chat messages.',
                                'Este agente de terminal no acepta mensajes de chat.',
                              )
                        }
                        disabled={sending || selectedAgent.kind !== 'chat'}
                        ariaExpanded={skillAutocomplete.open}
                        onChange={(next, caret) => {
                          setDraft(next);
                          skillAutocomplete.handleChange(next, caret);
                          if (historyIndexRef.current !== 0) {
                            historyIndexRef.current = 0;
                            historyStackRef.current = [];
                          }
                        }}
                        onSelect={skillAutocomplete.handleSelect}
                        onBlur={skillAutocomplete.close}
                        onKeyDown={(event) => {
                          if (skillAutocomplete.handleKeyDown(event)) return;
                          if (event.key === 'Enter' && !event.shiftKey) {
                            event.preventDefault();
                            void sendMessage();
                            return;
                          }
                          if (
                            event.shiftKey ||
                            event.altKey ||
                            event.metaKey ||
                            event.ctrlKey
                          ) {
                            return;
                          }
                          if (
                            event.key === 'ArrowUp' &&
                            historyMessages.length > 0
                          ) {
                            const selection =
                              composerRef.current?.getSelection();
                            const atStart =
                              !selection ||
                              (selection.start === 0 && selection.end === 0);
                            if (
                              draft.trim() &&
                              !atStart &&
                              draft.includes('\n') &&
                              historyIndexRef.current === 0
                            ) {
                              return;
                            }
                            event.preventDefault();
                            if (historyIndexRef.current === 0) {
                              historyStackRef.current = [...historyMessages];
                              historyDraftRef.current = draft;
                            }
                            const next = Math.min(
                              historyIndexRef.current + 1,
                              historyStackRef.current.length,
                            );
                            historyIndexRef.current = next;
                            setDraft(
                              historyStackRef.current[
                                historyStackRef.current.length - next
                              ] ?? '',
                            );
                            window.requestAnimationFrame(() => {
                              const el = composerRef.current;
                              if (!el) return;
                              const end = el.getValue().length;
                              el.setSelectionRange(end, end);
                            });
                            return;
                          }
                          if (
                            event.key === 'ArrowDown' &&
                            historyIndexRef.current > 0
                          ) {
                            event.preventDefault();
                            const next = historyIndexRef.current - 1;
                            historyIndexRef.current = next;
                            setDraft(
                              next === 0
                                ? historyDraftRef.current
                                : (historyStackRef.current[
                                    historyStackRef.current.length - next
                                  ] ?? ''),
                            );
                            if (next === 0) historyStackRef.current = [];
                            window.requestAnimationFrame(() => {
                              const el = composerRef.current;
                              if (!el) return;
                              const end = el.getValue().length;
                              el.setSelectionRange(end, end);
                            });
                          }
                        }}
                      />
                      <div className="orca-composer-foot">
                        <span className="orca-composer-hint">
                          {isAgentWorking ? (
                            <span
                              className={`orca-composer-live-hint${
                                pendingPrompt ? ' is-waiting' : ''
                              }`}
                            >
                              <span
                                className={`orca-status-dot sm ${
                                  pendingPrompt ? 'is-waiting' : 'is-working'
                                }`}
                                aria-hidden="true"
                              />
                              {pendingPrompt
                                ? t(
                                    'Waiting for your answer · messages queue',
                                    'Esperando respuesta · los mensajes se encolan',
                                  )
                                : t(
                                    'Working · messages queue automatically',
                                    'Trabajando · los mensajes se encolan',
                                  )}
                            </span>
                          ) : (
                            <span className="orca-composer-shortcuts">
                              <span>↵ {t('Send', 'Enviar')}</span>
                              <span>·</span>
                              <span>⇧↵ {t('New line', 'Salto')}</span>
                            </span>
                          )}
                        </span>
                        <div className="orca-composer-actions">
                          {isAgentWorking && (
                            <button
                              className="btn orca-stop-btn"
                              type="button"
                              onClick={() => void stopAgent()}
                              disabled={stopping}
                            >
                              <Icon name="stop" width={10} height={10} />
                              {stopping
                                ? t('Stopping…', 'Deteniendo…')
                                : t('Stop', 'Detener')}
                            </button>
                          )}
                          <button
                            className="btn btn-primary orca-send-btn"
                            type="submit"
                            disabled={
                              sending ||
                              !cleanComposerText(draft) ||
                              selectedAgent.kind !== 'chat'
                            }
                          >
                            <Icon name="send" width={12} height={12} />
                            {sending
                              ? t('Sending…', 'Enviando…')
                              : isAgentWorking
                                ? t('Queue', 'Encolar')
                                : t('Send', 'Enviar')}
                          </button>
                        </div>
                      </div>
                    </div>
                  </form>
                </div>
              </div>
            </div>
          ) : selection.kind === 'workspace' && selectedWorkspaceContext ? (
            (() => {
              const { project, workspace } = selectedWorkspaceContext;
              const wsAgents = workspaceAgentsMap.get(workspace.id) ?? [];
              const availableAgents = installedAgents.filter(
                (item) => item.environment === workspace.environment,
              );
              const activeLaunchAgent =
                availableAgents.find((item) => item.id === launchAgentId)?.id ??
                availableAgents[0]?.id ??
                '';

              return (
                <div className="orca-ws-hub">
                  <header className="orca-stage-head orca-ws-head">
                    <div className="orca-ws-head-left">
                      {railCollapsed && (
                        <button
                          type="button"
                          className="orca-tool-icon-btn"
                          onClick={() => setRailCollapsed(false)}
                          title={t('Show explorer', 'Mostrar explorador')}
                          aria-label={t('Show explorer', 'Mostrar explorador')}
                        >
                          <Icon name="sidebar" width={14} height={14} />
                        </button>
                      )}
                      <div className="orca-ws-title-group">
                        <span className="orca-ws-project-crumb">
                          {project.displayName}
                        </span>
                        <span className="orca-crumb-slash" aria-hidden="true">
                          /
                        </span>
                        <h2 className="orca-stage-title">
                          {workspace.displayName}
                        </h2>
                        <WorkspaceStatusMenu
                          status={workspace.workspaceStatus || 'in-progress'}
                          disabled={updatingStatusId === workspace.id}
                          onSelect={(nextStatus) =>
                            void handleUpdateWorkspaceStatus(
                              workspace,
                              nextStatus,
                            )
                          }
                        />
                        {multiHost && (
                          <span
                            className="orca-host-chip"
                            title={workspace.hostId}
                          >
                            {workspace.hostName}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="orca-stage-actions">
                      {!workspace.environment && (
                        <button
                          type="button"
                          className={`orca-head-action-btn${
                            workspaceTerminalOpen ? ' is-active' : ''
                          }`}
                          onClick={() =>
                            setWorkspaceTerminalOpen((open) => !open)
                          }
                          title={t(
                            'Open a terminal in this workspace',
                            'Abrir una terminal en este workspace',
                          )}
                        >
                          <Icon name="terminal" width={12} height={12} />
                          <span>{t('Terminal', 'Terminal')}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="orca-head-action-btn"
                        onClick={() => void handleActivateWorkspace(workspace)}
                        title={t(
                          'Open workspace in Orca app',
                          'Abrir workspace en Orca',
                        )}
                      >
                        <Icon name="orca" width={12} height={12} />
                        <span>{t('Orca', 'Orca')}</span>
                      </button>
                      <a
                        className="orca-head-action-btn"
                        href={vscodeHref(workspace.path)}
                        title={t(
                          'Open folder in VS Code',
                          'Abrir carpeta en VS Code',
                        )}
                      >
                        <Icon name="code" width={12} height={12} />
                        <span>VS Code</span>
                      </a>
                      {!workspace.isMainWorktree && (
                        <>
                          <span
                            className="orca-toolbar-sep"
                            aria-hidden="true"
                          />
                          <button
                            type="button"
                            className="orca-tool-icon-btn is-danger"
                            onClick={() => void handleDeleteWorkspace(workspace)}
                            title={t('Delete workspace', 'Eliminar workspace')}
                            aria-label={t(
                              'Delete workspace',
                              'Eliminar workspace',
                            )}
                          >
                            <Icon name="trash" width={13} height={13} />
                          </button>
                        </>
                      )}
                    </div>
                  </header>

                  <div className="orca-ws-meta-bar">
                    <div className="orca-ws-meta-left">
                      <button
                        type="button"
                        className={`orca-meta-item${
                          copiedMetaKey === 'branch' ? ' is-copied' : ''
                        }`}
                        onClick={() =>
                          workspace.branch &&
                          void copyText(workspace.branch, 'Branch', 'branch')
                        }
                        title={t('Copy branch name', 'Copiar nombre del branch')}
                      >
                        <Icon
                          name={copiedMetaKey === 'branch' ? 'check' : 'branch'}
                          width={11}
                          height={11}
                        />
                        <span className="orca-mono">
                          {workspace.branch ||
                            t('detached HEAD', 'HEAD separado')}
                        </span>
                      </button>
                      <span className="orca-meta-sep" aria-hidden="true">
                        ·
                      </span>
                      <button
                        type="button"
                        className={`orca-meta-item${
                          copiedMetaKey === 'path' ? ' is-copied' : ''
                        }`}
                        onClick={() =>
                          void copyText(
                            workspace.path,
                            t('Workspace path', 'Ruta del workspace'),
                            'path',
                          )
                        }
                        title={t('Copy path', 'Copiar ruta')}
                      >
                        <Icon
                          name={copiedMetaKey === 'path' ? 'check' : 'folder'}
                          width={11}
                          height={11}
                        />
                        <span className="orca-mono">
                          {compactPath(workspace.path)}
                        </span>
                      </button>
                      {workspace.linkedPrs &&
                        workspace.linkedPrs.map((pr) => (
                          <a
                            key={pr.url}
                            href={pr.url}
                            target="_blank"
                            rel="noreferrer"
                            className="orca-pr-chip"
                          >
                            <Icon name="pull-request" width={11} height={11} />
                            <span>#{pr.number}</span>
                            <Icon name="external" width={9} height={9} />
                          </a>
                        ))}
                    </div>
                    {workspace.lastActivityAt && (
                      <span className="orca-ws-meta-age">
                        {t('Active {age}', 'Activo {age}', {
                          age: relativeTime(workspace.lastActivityAt, t),
                        })}
                      </span>
                    )}
                  </div>

                  {workspaceTerminalOpen && (
                    <section className="orca-workspace-terminal">
                      <div className="orca-workspace-terminal-bar">
                        <span className="orca-workspace-terminal-title">
                          <Icon name="terminal" width={12} height={12} />
                          <span className="mono">
                            {workspace.displayName || workspace.branch}
                          </span>
                        </span>
                        <div className="orca-workspace-terminal-actions">
                          <span className="muted mono" title={workspace.path}>
                            {compactPath(workspace.path)}
                          </span>
                          <button
                            type="button"
                            className="link-btn"
                            onClick={() => setWorkspaceTerminalOpen(false)}
                          >
                            {t('Close', 'Cerrar')}
                          </button>
                        </div>
                      </div>
                      <TerminalSession
                        resolved={resolved}
                        tmuxWindow={`orca-workspace:${project.displayName}:${workspace.displayName}`}
                        tmuxCwd={workspace.path}
                        sessionKey={`xj-orca-workspace:${workspace.id}`}
                      />
                    </section>
                  )}

                  <div className="orca-ws-hub-scroll">
                    <div className="orca-ws-hub-inner">
                      {availableAgents.length > 0 && (
                        <form
                          className="orca-launch-surface"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void handleLaunchAgent(workspace);
                          }}
                        >
                          <textarea
                            ref={launchPromptRef}
                            rows={2}
                            value={launchPrompt}
                            disabled={launching}
                            placeholder={t(
                              'Start a new agent session in {ws}… (optional prompt)',
                              'Iniciá una nueva sesión en {ws}… (prompt opcional)',
                              { ws: workspace.displayName },
                            )}
                            onChange={(event) =>
                              setLaunchPrompt(event.target.value)
                            }
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' && !event.shiftKey) {
                                event.preventDefault();
                                void handleLaunchAgent(workspace);
                              }
                            }}
                          />

                          <div className="orca-launch-foot">
                            <div className="orca-launch-pickers">
                              <AgentPickerMenu
                                agents={availableAgents}
                                selectedId={activeLaunchAgent}
                                disabled={launching}
                                onSelect={(next) => setLaunchAgentId(next)}
                              />
                              <span
                                className="orca-launch-picker-sep"
                                aria-hidden="true"
                              />
                              <ModelPickerMenu
                                models={launchModels}
                                selectedId={launchModelId}
                                disabled={launching}
                                loading={launchModelsLoading}
                                onSelect={(next) => {
                                  setLaunchModelId(next);
                                  if (activeLaunchAgent && next) {
                                    writeSavedLaunchModel(
                                      activeLaunchAgent,
                                      next,
                                    );
                                  }
                                }}
                              />
                            </div>

                            <div className="orca-launch-foot-right">
                              <span className="orca-launch-kbd-hint">
                                ↵ {t('Start', 'Iniciar')}
                              </span>
                              <button
                                type="submit"
                                className="btn btn-primary orca-launch-submit"
                                disabled={
                                  launching ||
                                  launchModelsLoading ||
                                  !activeLaunchAgent
                                }
                              >
                                <Icon name="play" width={11} height={11} />
                                {launching
                                  ? t('Launching…', 'Iniciando…')
                                  : t('New session', 'Nueva sesión')}
                              </button>
                            </div>
                          </div>
                        </form>
                      )}

                      <section className="orca-ws-sessions-section">
                        <div className="orca-section-head">
                          <div className="orca-section-head-left">
                            <h3>{t('Sessions', 'Sesiones')}</h3>
                            <span className="orca-section-count">
                              {wsAgents.length}
                            </span>
                          </div>
                        </div>

                        {wsAgents.length === 0 ? (
                          <div className="orca-ws-sessions-empty">
                            <span className="orca-ws-empty-icon">
                              <Icon name="bot" width={16} height={16} />
                            </span>
                            <div>
                              <strong>
                                {t('No sessions yet', 'Todavía no hay sesiones')}
                              </strong>
                              <p>
                                {t(
                                  'Launch an agent above to inspect code, run tests, or build in this workspace.',
                                  'Iniciá un agente arriba para revisar código, correr tests o desarrollar en este workspace.',
                                )}
                              </p>
                            </div>
                          </div>
                        ) : (
                          <div className="orca-session-list">
                            {wsAgents.map((agent) => {
                              const tone = stateTone(agent.state);
                              const isWorking = tone === 'is-working';
                              const preview = stripMarkdown(agent.lastMessage);
                              return (
                                <div
                                  className={`orca-session-item${
                                    isWorking ? ' is-working' : ''
                                  }${tone === 'is-error' ? ' is-error' : ''}`}
                                  key={agent.id}
                                >
                                  <button
                                    type="button"
                                    className="orca-session-row"
                                    onClick={() => selectSession(agent)}
                                  >
                                    <span className="orca-session-avatar">
                                      <ProviderBadge
                                        agent={agent.agent}
                                        size="sm"
                                        bare
                                      />
                                    </span>
                                    <span className="orca-session-main">
                                      <span className="orca-session-top">
                                        <span className="orca-session-title">
                                          {agentTitle(agent)}
                                        </span>
                                        {agent.model && (
                                          <span
                                            className="orca-session-model"
                                            title={agent.model}
                                          >
                                            {modelLabel(agent.model)}
                                          </span>
                                        )}
                                      </span>
                                      <span className="orca-session-preview">
                                        {preview ||
                                          (isWorking
                                            ? t(
                                                'Agent is actively working…',
                                                'El agente está trabajando…',
                                              )
                                            : t(
                                                'No messages yet',
                                                'Sin mensajes todavía',
                                              ))}
                                      </span>
                                    </span>
                                    <span className="orca-session-meta">
                                      {isWorking ? (
                                        <span className="orca-live-pill">
                                          <span className="orca-live-pill-dot" />
                                          {t('Working', 'En curso')}
                                        </span>
                                      ) : (
                                        <span className="orca-session-time">
                                          {relativeTime(agent.updatedAt, t)}
                                        </span>
                                      )}
                                    </span>
                                  </button>

                                  {agent.kind === 'chat' && (
                                    <div className="orca-session-actions">
                                      <button
                                        type="button"
                                        className="orca-session-action-btn"
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          void renameAgent(agent);
                                        }}
                                        title={t(
                                          'Rename session',
                                          'Renombrar sesión',
                                        )}
                                        aria-label={t(
                                          'Rename session',
                                          'Renombrar sesión',
                                        )}
                                      >
                                        <Icon name="edit" width={12} height={12} />
                                      </button>
                                      <button
                                        type="button"
                                        className="orca-session-action-btn is-danger"
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          void closeAgent(
                                            agent,
                                            project.id,
                                            workspace.id,
                                          );
                                        }}
                                        disabled={closingAgentId === agent.id}
                                        title={t(
                                          'Close session',
                                          'Cerrar sesión',
                                        )}
                                        aria-label={t(
                                          'Close session',
                                          'Cerrar sesión',
                                        )}
                                      >
                                        {closingAgentId === agent.id ? (
                                          <span className="orca-session-close-busy">
                                            …
                                          </span>
                                        ) : (
                                          <Icon name="x" width={12} height={12} />
                                        )}
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </section>
                    </div>
                  </div>
                </div>
              );
            })()
          ) : loading ? (
            <div className="orca-stage-empty">
              <div className="orca-chat-skeleton">
                <Skeleton lines={3} />
                <Skeleton lines={4} />
              </div>
            </div>
          ) : (
            <div className="orca-stage-empty">
              {railCollapsed && (
                <button
                  type="button"
                  className="btn orca-empty-show-rail"
                  onClick={() => setRailCollapsed(false)}
                >
                  <Icon name="sidebar" width={13} height={13} />
                  {t('Show explorer', 'Mostrar explorador')}
                </button>
              )}
              <div className="orca-stage-empty-card">
                <span className="orca-stage-empty-icon">
                  <Icon name="orca" width={22} height={22} />
                </span>
                <h2>{t('Agents Workbench', 'Espacio de Agentes')}</h2>
                <p>
                  {projects.length === 0
                    ? t(
                        'Create a project or import a local folder to launch AI coding agents in isolated workspaces.',
                        'Creá un proyecto o importá una carpeta local para lanzar agentes de código en workspaces aislados.',
                      )
                    : t(
                        'Select a workspace or session from the explorer to start collaborating with your agents.',
                        'Seleccioná un workspace o sesión del explorador para empezar a trabajar con tus agentes.',
                      )}
                </p>
                <div className="orca-empty-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setProjectModalMode('new')}
                  >
                    <Icon name="plus" width={13} height={13} />
                    {t('New project', 'Nuevo proyecto')}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setProjectModalMode('existing')}
                  >
                    <Icon name="folder" width={13} height={13} />
                    {t('Import folder', 'Importar carpeta')}
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      {projectModalMode && (
        <OrcaProjectModal
          initialMode={projectModalMode}
          projects={orderedProjects}
          onClose={() => setProjectModalMode(null)}
          onCreated={() => {
            void loadAll(true);
          }}
        />
      )}

      {workspaceModalOpen && (
        <OrcaWorkspaceModal
          projects={orderedProjects}
          initialProjectId={workspaceModalProjectId}
          onClose={() => setWorkspaceModalOpen(false)}
          onCreated={async (workspaceId, projectId) => {
            await loadAll(true);
            if (workspaceId) {
              applyWorkspaceSelection(projectId, workspaceId);
            }
          }}
        />
      )}
    </div>
  );
}
