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
  type OrcaAgentEntry,
  type OrcaAgentModel,
  type OrcaInstalledAgent,
  type OrcaProject,
  type OrcaWorkspaceSummary,
} from '../lib/api';
import { useAppSettings } from '../lib/appSettings';
import { useI18n } from '../lib/i18n';
import { AgentMessageContent } from '../AgentMessage';
import {
  parseOrcaFilters,
  projectMatchesFilters,
} from '../lib/orcaFilters';
import {
  activeProfileId,
  profileStorageKey,
  rememberOrcaSession,
} from '../lib/profile';
import { useSetViewContext, type ViewContext } from '../lib/viewContext';
import { useUI } from '../ui';
import { OrcaProjectModal, OrcaWorkspaceModal } from './OrcaWorkspaces';

const COLLAPSED_PROJECTS_KEY = profileStorageKey('xj-orca-collapsed-projects');
const PROJECT_ORDER_KEY = profileStorageKey('xj-orca-project-order');
const ARCHIVED_PROJECTS_KEY = profileStorageKey('xj-orca-archived-projects');
const ARCHIVED_COLLAPSED_KEY = profileStorageKey('xj-orca-archived-collapsed');
const PROJECTS_CACHE_KEY = profileStorageKey('xj-orca-projects-cache-v1');
const AGENTS_CACHE_KEY = profileStorageKey('xj-orca-agents-cache-v1');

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


type Selection =
  | { kind: 'none' }
  | { kind: 'workspace'; projectId: string; workspaceId: string }
  | { kind: 'session'; agentId: string };

type GroupedEntry =
  | { kind: 'message'; entry: OrcaAgentEntry; key: string }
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
    return { label: 'Antigravity', brand: 'antigravity', tone: 'provider-antigravity' };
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
  return { label: agent || 'agent', brand: null, tone: 'provider-default' };
}

function ProviderBadge({ agent }: { agent: string }) {
  const meta = providerMeta(agent);
  return (
    <span
      className={`orca-provider-tag ${meta.tone}`}
      title={meta.label}
      aria-label={meta.label}
    >
      {meta.brand ? (
        <BrandIcon name={meta.brand} width={14} height={14} />
      ) : (
        <Icon name="bot" width={13} height={13} />
      )}
    </span>
  );
}

function stateTone(state: string): 'is-working' | 'is-error' | 'is-done' {
  const value = state.toLowerCase();
  if (value === 'working' || value === 'running') return 'is-working';
  if (value.includes('error') || value.includes('fail') || value.includes('block')) {
    return 'is-error';
  }
  return 'is-done';
}

function stateLabel(
  state: string,
  t: ReturnType<typeof useI18n>['t'],
): string {
  const value = state.toLowerCase();
  if (value === 'working' || value === 'running') return t('Working', 'Trabajando');
  if (value === 'done' || value === 'idle') return t('Idle', 'Listo');
  if (value.includes('error') || value.includes('fail')) return t('Error', 'Error');
  return state || t('Idle', 'Listo');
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

  const uniqueNames = useMemo(() => {
    const names: string[] = [];
    for (const item of items) {
      const name = item.name || t('tool', 'herramienta');
      if (!names.includes(name)) names.push(name);
    }
    return names;
  }, [items, t]);

  const hasRunning = items.some((item) =>
    ['running', 'pending', 'working', 'in_progress'].includes(
      item.state.toLowerCase(),
    ),
  );
  const hasError = items.some((item) =>
    ['error', 'failed'].includes(item.state.toLowerCase()),
  );

  const summary =
    uniqueNames.length <= 3
      ? uniqueNames.join(', ')
      : `${uniqueNames.slice(0, 3).join(', ')} +${uniqueNames.length - 3}`;

  return (
    <div className={`orca-tool-group${expanded ? ' is-open' : ''}`}>
      <button
        type="button"
        className="orca-tool-group-toggle"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
      >
        <Icon
          name={expanded ? 'chevron-down' : 'chevron-right'}
          width={12}
          height={12}
        />
        <Icon name="terminal" width={12} height={12} />
        <span className="orca-tool-group-count">
          {items.length === 1
            ? t('1 tool call', '1 llamada a herramienta')
            : t('{count} tool calls', '{count} llamadas a herramientas', {
                count: items.length,
              })}
        </span>
        <span className="orca-tool-group-summary">{summary}</span>
        {hasRunning ? (
          <span className="orca-pill-mini is-working">
            {t('running', 'en curso')}
          </span>
        ) : hasError ? (
          <span className="orca-pill-mini is-error">{t('error', 'error')}</span>
        ) : null}
      </button>

      {expanded && (
        <div className="orca-tool-group-list">
          {items.map((item, idx) => (
            <div className="orca-tool-item" key={`${item.name}-${idx}`}>
              <Icon name="code" width={11} height={11} />
              <span className="orca-tool-item-name">
                {item.name || t('Tool call', 'Herramienta')}
              </span>
              {item.state && (
                <span className={`orca-tool-item-state ${stateTone(item.state)}`}>
                  {item.state}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Orca() {
  const { t } = useI18n();
  const { opencodeModel, orcaProjectFilters, orcaShowToolCalls } = useAppSettings();
  const projectFilters = useMemo(
    () => parseOrcaFilters(orcaProjectFilters),
    [orcaProjectFilters],
  );
  const ui = useUI();
  const [searchParams, setSearchParams] = useSearchParams();
  const agentParam = searchParams.get('id');

  const [projects, setProjects] = useState<OrcaProject[]>(readCachedProjects);
  const [agents, setAgents] = useState<OrcaAgent[]>(readCachedAgents);
  const [installedAgents, setInstalledAgents] = useState<OrcaInstalledAgent[]>([]);
  const [loading, setLoading] = useState(true);
  const [, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [railCollapsed, setRailCollapsed] = useState(false);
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
      localStorage.setItem(ARCHIVED_COLLAPSED_KEY, archivedCollapsed ? '1' : '0');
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
  const [selection, setSelection] = useState<Selection>({ kind: 'none' });

  // Modals
  const [projectModalMode, setProjectModalMode] = useState<
    'new' | 'existing' | null
  >(null);
  const [workspaceModalProjectId, setWorkspaceModalProjectId] = useState<
    string | null
  >(null);
  const [workspaceModalOpen, setWorkspaceModalOpen] = useState(false);

  // Conversation state
  const [conversation, setConversation] = useState<OrcaAgentConversation | null>(
    null,
  );
  const [conversationLoading, setConversationLoading] = useState(false);
  const [conversationError, setConversationError] = useState<string | null>(null);
  const [expandAllTools, setExpandAllTools] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [closingAgentId, setClosingAgentId] = useState<string | null>(null);
  const [queueBusyId, setQueueBusyId] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [copiedMsgKey, setCopiedMsgKey] = useState<string | null>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const isNearBottomRef = useRef(true);

  // Workspace Hub inline actions
  const [launchAgentId, setLaunchAgentId] = useState('');
  const [launchModelId, setLaunchModelId] = useState('');
  const [launchModels, setLaunchModels] = useState<OrcaAgentModel[]>([]);
  const [launchModelsLoading, setLaunchModelsLoading] = useState(false);
  const [launchPrompt, setLaunchPrompt] = useState('');
  const [launching, setLaunching] = useState(false);

  useEffect(() => {
    writeCachedProjects(projects);
  }, [projects]);

  useEffect(() => {
    writeCachedAgents(agents);
  }, [agents]);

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
            : t('Could not load Orca data', 'No se pudieron cargar los datos de Orca'),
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
        setInstalledAgents(res.agents);
        const preferred =
          res.agents.find((a) => a.isDefault)?.id ??
          res.agents.find((a) =>
            ['opencode', 'antigravity', 'copilot', 'claude', 'codex', 'hermes'].includes(
              a.id,
            ),
          )?.id ??
          res.agents[0]?.id ??
          '';
        setLaunchAgentId((cur) => cur || preferred);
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
            workspace.displayName.toLowerCase() === agent.workspace.toLowerCase()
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

  const selectedAgent = useMemo(() => {
    if (selection.kind !== 'session') return null;
    return agents.find((a) => a.id === selection.agentId) ?? null;
  }, [selection, agents]);

  const isAgentWorking =
    conversation?.runtime?.working === true ||
    (conversation?.runtime?.working === undefined &&
      selectedAgent?.state === 'working');
  const queuedMessages = conversation?.runtime?.queuedMessages ?? [];
  const queuePaused = conversation?.runtime?.queuePaused === true;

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

  // Reset the inline launch prompt when the workspace changes.
  useEffect(() => {
    setLaunchPrompt('');
  }, [selectedWorkspaceContext?.workspace.id]);

  const selectedWorkspaceId = selectedWorkspaceContext?.workspace.id ?? null;
  const selectedWorkspaceEnvironment =
    selectedWorkspaceContext?.workspace.environment ?? null;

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
    setLaunchModelsLoading(true);
    api.orca
      .agentModels(agent, selectedWorkspaceId, selectedWorkspaceEnvironment)
      .then((result) => {
        if (!alive) return;
        const configured = opencodeModel.split('#')[0];
        const preferred =
          result.models.find((model) => model.id === opencodeModel) ??
          result.models.find(
            (model) => model.id.split('#')[0] === configured,
          ) ??
          result.models.find((model) => model.isDefault) ??
          result.models[0];
        if (preferred) {
          setLaunchModels([
            preferred,
            ...result.models.filter((model) => model.id !== preferred.id),
          ]);
          setLaunchModelId(preferred.id);
        } else {
          setLaunchModels([]);
          setLaunchModelId('');
        }
      })
      .catch(() => {
        if (!alive) return;
        setLaunchModels([]);
        setLaunchModelId('');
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

  // Load conversation when a session is selected
  const selectedAgentId = selectedAgent?.id ?? null;

  const loadConversation = useCallback(
    async (id: string, environment: string | null, silent = false) => {
      if (!silent) setConversationLoading(true);
      try {
        const result = await api.agents.messages(id, 100, environment);
        setConversation(result.conversation);
        setConversationError(result.error ?? null);
      } catch (err) {
        setConversationError(
          err instanceof Error
            ? err.message
            : t('Could not load the conversation', 'No se pudo cargar la conversación'),
        );
      } finally {
        if (!silent) setConversationLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    if (!selectedAgentId) {
      setConversation(null);
      setConversationError(null);
      return;
    }
    const environment = selectedAgent?.environment ?? null;
    setConversation(null);
    setConversationError(null);
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
    void loadConversation(selectedAgentId, environment, false);
    const timer = window.setInterval(
      () => void loadConversation(selectedAgentId, environment, true),
      4_000,
    );
    return () => window.clearInterval(timer);
  }, [selectedAgentId, selectedAgent?.environment, loadConversation]);

  // Smart scroll: only jump to bottom when already near bottom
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

  // Auto-resize composer textarea
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(150, Math.max(40, el.scrollHeight))}px`;
  }, [draft, selectedAgentId]);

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

  // Stats

  // Filtered projects & workspaces for Explorer Tree mode
  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleProjects
      .map((project) => {
        const projectMatch = !q || project.displayName.toLowerCase().includes(q) || project.path.toLowerCase().includes(q);
        const matchingWorkspaces = project.workspaces
          .filter((ws) => !ws.isMainWorktree)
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
          });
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

  const toggleProjectArchived = async (
    projectId: string,
    projectName: string,
  ) => {
    const archiving = !archivedProjects.has(projectId);
    if (archiving) {
      const confirmed = await ui.confirm({
        title: t('Archive project', 'Archivar proyecto'),
        message: t(
          'Archive "{name}"? It will move to the bottom of the project list.',
          '¿Archivar "{name}"? Se va a mover al final de la lista de proyectos.',
          { name: projectName },
        ),
        confirmLabel: t('Archive', 'Archivar'),
        cancelLabel: t('Cancel', 'Cancelar'),
      });
      if (!confirmed) return;
    }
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

  const copyText = async (value: string, label: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      ui.toast(t('{label} copied', '{label} copiado', { label }), 'ok');
    } catch {
      ui.toast(
        t('Could not copy {label}', 'No se pudo copiar {label}', { label }),
        'danger',
      );
    }
  };

  const sendMessage = async () => {
    const text = draft.trim();
    if (!text || !selectedAgent || selectedAgent.kind !== 'chat' || sending) {
      return;
    }
    setSending(true);
    try {
      const result = await api.agents.send(
        selectedAgent.id,
        text,
        selectedAgent.environment,
      );
      if (!result.sent) {
        throw new Error(
          result.error ||
            t('Could not send the message', 'No se pudo enviar el mensaje'),
        );
      }
      setDraft('');
      isNearBottomRef.current = true;
      const queued = result.delivery === 'admitted_queued';
      ui.toast(
        queued
          ? t('Message queued', 'Mensaje encolado')
          : t('Message sent', 'Mensaje enviado'),
        'ok',
      );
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
      ui.toast(t('Agent stopped', 'Agente detenido'), 'ok');
      setAgents((current) =>
        current.map((item) =>
          item.id === selectedAgent.id ? { ...item, state: 'done' } : item,
        ),
      );
      setConversation((current) =>
        current?.runtime
          ? {
              ...current,
              runtime: { ...current.runtime, working: false },
            }
          : current,
      );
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
    projectId: string,
    workspaceId: string,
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
        applyWorkspaceSelection(projectId, workspaceId);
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
            t('Could not send the queued message', 'No se pudo enviar el mensaje encolado'),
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
          : t('Could not send the queued message', 'No se pudo enviar el mensaje encolado'),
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
            t('Could not remove the queued message', 'No se pudo quitar el mensaje encolado'),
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
          : t('Could not remove the queued message', 'No se pudo quitar el mensaje encolado'),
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

  return (
    <div className="orca-page">

      {error && <div className="alert orca-banner-alert">{error}</div>}

      <div className={`orca-shell${railCollapsed ? ' is-rail-collapsed' : ''}`}>
        {!railCollapsed && (
          <aside className="orca-rail" aria-label={t('Agents navigator', 'Navegador de agentes')}>
            <div className="orca-rail-top">
              <div className="orca-rail-search">
                <Icon name="search" width={13} height={13} />
                <input
                  value={search}
                  placeholder={t(
                    'Filter projects, branches, chats…',
                    'Filtrar proyectos, ramas, chats…',
                  )}
                  aria-label={t('Search agents', 'Buscar agentes')}
                  onChange={(event) => setSearch(event.target.value)}
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label={t('Clear search', 'Limpiar búsqueda')}
                  >
                    <Icon name="x" width={11} height={11} />
                  </button>
                )}
              </div>

            </div>

            <div className="orca-rail-scroll">
              {loading && projects.length === 0 ? (
                <div className="orca-rail-skeleton">
                  <Skeleton lines={2} />
                  <Skeleton lines={2} />
                  <Skeleton lines={2} />
                </div>
              ) : (
                <>
                  {displayProjects.length === 0 ? (
                    <div className="orca-rail-empty">
                      {projects.length === 0
                        ? t('No projects yet.', 'Todavía no hay proyectos.')
                        : t('No matching projects or workspaces.', 'Sin coincidencias.')}
                    </div>
                  ) : (
                    <div
                      className={`orca-tree${
                        archivedCount > 0 ? ' has-archived' : ''
                      }`}
                    >
                      {displayProjects.map(({ project, workspaces }, index) => {
                        const archived = archivedProjects.has(project.id);
                        const collapsed =
                          !search.trim() && collapsedProjects.has(project.id);
                        const mainWorkspace = project.workspaces.find(
                          (workspace) => workspace.isMainWorktree,
                        );
                        const isMainSelected =
                          selection.kind === 'workspace' &&
                          selection.projectId === project.id &&
                          mainWorkspace?.id === selection.workspaceId;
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
                                title={
                                  archivedCollapsed
                                    ? t('Expand archived projects', 'Expandir archivados')
                                    : t('Collapse archived projects', 'Colapsar archivados')
                                }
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
                                if (!draggedProjectId || draggedProjectId === project.id) {
                                  return;
                                }
                                const rect = event.currentTarget.getBoundingClientRect();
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
                                  event.dataTransfer.setData('text/plain', project.id);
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
                                title={
                                  collapsed
                                    ? t('Expand project', 'Expandir proyecto')
                                    : t('Collapse project', 'Colapsar proyecto')
                                }
                              >
                                <Icon
                                  name={collapsed ? 'chevron-right' : 'chevron-down'}
                                  width={11}
                                  height={11}
                                />
                              </button>
                              <button
                                type="button"
                                className={`orca-tree-project-open${
                                  isMainSelected ? ' is-selected' : ''
                                }`}
                                onClick={() => selectProjectMainWorkspace(project)}
                                title={t(
                                  'Open main workspace',
                                  'Abrir workspace principal',
                                )}
                              >
                                <span className="orca-tree-project-name">
                                  {project.displayName}
                                </span>
                                <span className="orca-host-chip" title={project.hostId}>
                                  {project.hostName}
                                </span>
                              </button>
                              <button
                                type="button"
                                className="orca-tree-add-btn"
                                onClick={() => openNewWorkspaceModal(project.id)}
                                title={t('New workspace in {name}', 'Nuevo workspace en {name}', {
                                  name: project.displayName,
                                })}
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
                                  void toggleProjectArchived(
                                    project.id,
                                    project.displayName,
                                  );
                                }}
                                title={
                                  archived
                                    ? t('Unarchive project', 'Desarchivar proyecto')
                                    : t('Archive project', 'Archivar proyecto')
                                }
                                aria-label={
                                  archived
                                    ? t('Unarchive project', 'Desarchivar proyecto')
                                    : t('Archive project', 'Archivar proyecto')
                                }
                              >
                                <Icon
                                  name={archived ? 'archive-restore' : 'archive'}
                                  width={12}
                                  height={12}
                                />
                              </button>
                            </div>

                            {!collapsed && (
                              <div className="orca-tree-workspaces">
                                {workspaces.length === 0 ? (
                                  <div className="orca-tree-ws-empty">
                                    {t(
                                      'No additional workspaces',
                                      'Sin workspaces adicionales',
                                    )}
                                  </div>
                                ) : (
                                  workspaces.map((ws) => {
                                    const wsAgents = workspaceAgentsMap.get(ws.id) ?? [];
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
                                    return (
                                      <div className="orca-tree-ws-block" key={ws.id}>
                                        <div
                                          role="button"
                                          tabIndex={0}
                                          className={`orca-tree-ws-row${
                                            isWsSelected ? ' is-selected' : ''
                                          }${hasSelectedSession ? ' is-ancestor' : ''}`}
                                          onClick={() =>
                                            selectWorkspace(project.id, ws.id)
                                          }
                                          onKeyDown={(event) => {
                                            if (
                                              event.key === 'Enter' ||
                                              event.key === ' '
                                            ) {
                                              event.preventDefault();
                                              selectWorkspace(project.id, ws.id);
                                            }
                                          }}
                                        >
                                          <span
                                            className={`orca-status-dot ${
                                              wsWorking
                                                ? 'is-working'
                                                : workspaceStatusTone(ws.workspaceStatus)
                                            }`}
                                            title={
                                              wsWorking
                                                ? t('Agent working', 'Agente trabajando')
                                                : workspaceStatusLabel(
                                                    ws.workspaceStatus,
                                                    t,
                                                  )
                                            }
                                          />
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
                                            {ws.linkedPrs && ws.linkedPrs.length > 0 && (
                                              <span className="orca-mini-pr">
                                                #{ws.linkedPrs[0]?.number}
                                              </span>
                                            )}
                                            {wsAgents.length > 0 && (
                                              <span
                                                className={`orca-mini-count${
                                                  wsWorking ? ' is-working' : ''
                                                }`}
                                              >
                                                {wsAgents.length}
                                              </span>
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
                </>
              )}
            </div>

            <div className="orca-rail-footer">
              <button
                type="button"
                className="orca-rail-foot-btn"
                onClick={() => setProjectModalMode('new')}
              >
                <Icon name="plus" width={12} height={12} />
                {t('New project', 'Nuevo proyecto')}
              </button>
              <button
                type="button"
                className="orca-rail-foot-btn"
                onClick={() => setProjectModalMode('existing')}
              >
                <Icon name="folder" width={12} height={12} />
                {t('Import folder', 'Importar')}
              </button>
            </div>
          </aside>
        )}

        <section className="orca-stage">
          {railCollapsed && (
            <div className="orca-stage-expand-bar">
              <button
                type="button"
                className="btn orca-stage-expand-btn"
                onClick={() => setRailCollapsed(false)}
              >
                <Icon name="sidebar" width={13} height={13} />
                {t('Show navigator', 'Mostrar navegador')}
              </button>
            </div>
          )}

          {selection.kind === 'session' && selectedAgent ? (
            <div className="orca-chat-view">
              <header className="orca-stage-head">
                <div className="orca-stage-head-main">
                  <div className="orca-breadcrumb-row">
                    {activeSessionWorkspace ? (
                      <button
                        type="button"
                        className="orca-breadcrumb-btn"
                        onClick={() =>
                          selectWorkspace(
                            activeSessionWorkspace.project.id,
                            activeSessionWorkspace.workspace.id,
                          )
                        }
                      >
                        <Icon name="chevron-left" width={12} height={12} />
                        <span>
                          {activeSessionWorkspace.project.displayName} /{' '}
                          {activeSessionWorkspace.workspace.displayName}
                        </span>
                      </button>
                    ) : (
                      <span className="orca-breadcrumb-btn">
                        <span>
                          {selectedAgent.repo || t('Agent', 'Agente')}
                          {selectedAgent.workspace
                            ? ` / ${selectedAgent.workspace}`
                            : ''}
                        </span>
                      </span>
                    )}

                    <ProviderBadge agent={selectedAgent.agent} />
                    {selectedAgent.model && (
                      <span
                        className="orca-agent-model"
                        title={selectedAgent.model}
                      >
                        {modelLabel(selectedAgent.model)}
                      </span>
                    )}

                    <span
                      className={`orca-state-pill ${stateTone(selectedAgent.state)}`}
                    >
                      <span
                        className={`orca-status-dot sm ${stateTone(selectedAgent.state)}`}
                      />
                      {stateLabel(selectedAgent.state, t)}
                    </span>
                  </div>
                  <div className="orca-stage-title-row">
                    <h2 className="orca-stage-title">
                      {agentTitle(selectedAgent)}
                    </h2>
                    {selectedAgent.kind === 'chat' && (
                      <button
                        type="button"
                        className="icon-btn orca-title-edit"
                        onClick={() => void renameAgent(selectedAgent)}
                        title={t('Rename session', 'Renombrar sesión')}
                        aria-label={t('Rename session', 'Renombrar sesión')}
                      >
                        <Icon name="edit" width={12} height={12} />
                      </button>
                    )}
                  </div>
                </div>

                <div className="orca-stage-actions">
                  {orcaShowToolCalls && (
                    <button
                      className={`icon-btn${expandAllTools ? ' is-active' : ''}`}
                      type="button"
                      title={
                        expandAllTools
                          ? t('Collapse tool calls', 'Contraer herramientas')
                          : t('Expand all tool calls', 'Expandir herramientas')
                      }
                      aria-label={t('Toggle tool calls', 'Alternar herramientas')}
                      onClick={() => setExpandAllTools((value) => !value)}
                    >
                      <Icon name="terminal" width={13} height={13} />
                    </button>
                  )}
                  <button
                    className="icon-btn"
                    type="button"
                    title={t('Refresh conversation', 'Actualizar conversación')}
                    aria-label={t('Refresh conversation', 'Actualizar conversación')}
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
                      className={conversationLoading ? 'is-spinning' : undefined}
                    />
                  </button>
                  <button
                    className="icon-btn"
                    type="button"
                    title={t('Copy session ID', 'Copiar ID de sesión')}
                    aria-label={t('Copy session ID', 'Copiar ID de sesión')}
                    onClick={() =>
                      void copyText(
                        selectedAgent.id,
                        t('Session ID', 'ID de sesión'),
                      )
                    }
                  >
                    <Icon name="copy" width={13} height={13} />
                  </button>
                  {selectedAgent.worktreePath && (
                    <a
                      className="icon-btn"
                      href={vscodeHref(selectedAgent.worktreePath)}
                      title={t('Open in VS Code', 'Abrir en VS Code')}
                      aria-label={t('Open in VS Code', 'Abrir en VS Code')}
                    >
                      <Icon name="code" width={13} height={13} />
                    </a>
                  )}
                </div>
              </header>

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
                      </div>
                    ) : conversationError ? (
                      <div className="alert">{conversationError}</div>
                    ) : groupedEntries.length > 0 ? (
                      <>
                        {conversation?.limited && (
                          <div className="orca-chat-limited-pill">
                            {t(
                              'Showing partial history',
                              'Mostrando historial parcial',
                            )}
                          </div>
                        )}
                        {groupedEntries.map((item) => {
                          if (item.kind === 'tool-group') {
                            return (
                              <ToolCallGroup
                                key={item.key}
                                items={item.items}
                                defaultExpanded={expandAllTools}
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
                          if (isUser) {
                            return (
                              <div className="orca-msg-user-wrap" key={item.key}>
                                <div className="orca-msg-user">
                                  <p>{item.entry.text}</p>
                                </div>
                              </div>
                            );
                          }
                          const isCopied = copiedMsgKey === item.key;
                          return (
                            <article className="orca-msg-assistant" key={item.key}>
                              <div className="orca-msg-assistant-head">
                                <button
                                  type="button"
                                  className="orca-msg-copy-btn"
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
                                  agentId={selectedAgent.id}
                                  environment={selectedAgent.environment}
                                />
                              </div>
                            </article>
                          );
                        })}
                        {isAgentWorking && (
                          <div className="orca-working-indicator">
                            <span className="orca-status-dot is-working" />
                            <ProviderBadge agent={selectedAgent.agent} />
                            <span>{t('is working…', 'está trabajando…')}</span>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="orca-chat-empty">
                        <Icon name="bot" width={22} height={22} />
                        <strong>{t('No messages yet', 'Sin mensajes todavía')}</strong>
                        <p>
                          {t(
                            'Send a message below to start working with this agent.',
                            'Mandá un mensaje abajo para empezar a trabajar con este agente.',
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

              {(queuedMessages.length > 0 || queuePaused) && (
                <div className="orca-queue">
                  <div className="orca-queue-head">
                    <div className="orca-queue-title">
                      <Icon name="clock" width={12} height={12} />
                      <span>{t('Queued messages', 'Mensajes en cola')}</span>
                      <span className="orca-queue-count">
                        {queuedMessages.length}
                      </span>
                    </div>
                    {queuePaused && (
                      <button
                        type="button"
                        className="orca-queue-resume"
                        onClick={() => void resumeQueue()}
                        disabled={queueBusyId !== null}
                      >
                        {t('Resume queue', 'Reanudar cola')}
                      </button>
                    )}
                  </div>
                  {queuedMessages.map((message) => (
                    <div className="orca-queue-item" key={message.messageId}>
                      <span className="orca-queue-text">
                        {message.text ||
                          (message.kind === 'command'
                            ? t('Command', 'Comando')
                            : t('Queued message', 'Mensaje encolado'))}
                      </span>
                      <div className="orca-queue-actions">
                        <button
                          type="button"
                          className="orca-queue-action"
                          onClick={() => void sendQueuedNow(message.messageId)}
                          disabled={queueBusyId !== null}
                          title={t('Send now', 'Enviar ahora')}
                        >
                          <Icon name="send" width={11} height={11} />
                          {t('Send now', 'Enviar ahora')}
                        </button>
                        <button
                          type="button"
                          className="icon-btn orca-queue-remove"
                          onClick={() => void removeQueued(message.messageId)}
                          disabled={queueBusyId !== null}
                          title={t('Remove from queue', 'Quitar de la cola')}
                          aria-label={t('Remove from queue', 'Quitar de la cola')}
                        >
                          <Icon name="trash" width={12} height={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <form
                className="orca-composer-wrap"
                onSubmit={(event) => {
                  event.preventDefault();
                  void sendMessage();
                }}
              >
                <div className="orca-composer-box">
                  <textarea
                    ref={composerRef}
                    rows={1}
                    value={draft}
                    disabled={sending || selectedAgent.kind !== 'chat'}
                    placeholder={
                      selectedAgent.kind === 'chat'
                        ? isAgentWorking
                          ? t(
                              'Message agent… It will be queued.',
                              'Escribile al agente… Se encolará.',
                            )
                          : t('Message agent…', 'Escribile al agente…')
                        : t(
                            'This terminal agent does not accept chat messages.',
                            'Este agente de terminal no acepta mensajes de chat.',
                          )
                    }
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault();
                        void sendMessage();
                      }
                    }}
                  />
                  <div className="orca-composer-foot">
                    <span className="orca-composer-hint">
                      {isAgentWorking
                        ? t(
                            'Agent working · new messages are queued',
                            'Agente trabajando · los mensajes se encolan',
                          )
                        : t(
                            'Enter to send · Shift+Enter for new line',
                            'Enter para enviar · Shift+Enter nueva línea',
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
                          <Icon name="stop" width={11} height={11} />
                          {stopping
                            ? t('Stopping…', 'Deteniendo…')
                            : t('Stop', 'Detener')}
                        </button>
                      )}
                      <button
                        className="btn btn-primary orca-send-btn"
                        type="submit"
                        disabled={
                          sending || !draft.trim() || selectedAgent.kind !== 'chat'
                        }
                      >
                        <Icon name="send" width={13} height={13} />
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
          ) : selection.kind === 'workspace' && selectedWorkspaceContext ? (
            (() => {
              const { project, workspace } = selectedWorkspaceContext;
              const wsAgents = workspaceAgentsMap.get(workspace.id) ?? [];
              const wsWorking = wsAgents.filter((a) => a.state === 'working').length;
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
                    <div className="orca-stage-head-main">
                      <h2 className="orca-stage-title">{workspace.displayName}</h2>
                      <div className="orca-stage-sub">
                        <button
                          type="button"
                          className="orca-inline-link"
                          onClick={() =>
                            workspace.branch &&
                            void copyText(workspace.branch, 'Branch')
                          }
                          title={t('Copy branch name', 'Copiar nombre del branch')}
                        >
                          <Icon name="branch" width={12} height={12} />
                          <span>
                            {workspace.branch ||
                              t('detached HEAD', 'HEAD separado')}
                          </span>
                        </button>
                        <span className="orca-inline-sep">·</span>
                        <button
                          type="button"
                          className="orca-inline-link"
                          onClick={() =>
                            void copyText(
                              workspace.path,
                              t('Workspace path', 'Ruta del workspace'),
                            )
                          }
                          title={t('Copy path', 'Copiar ruta')}
                        >
                          <Icon name="folder" width={12} height={12} />
                          <span className="orca-mono">
                            {compactPath(workspace.path)}
                          </span>
                        </button>
                        {workspace.lastActivityAt && (
                          <>
                            <span className="orca-inline-sep">·</span>
                            <span className="orca-inline-muted">
                              {t('Active {age}', 'Activo {age}', {
                                age: relativeTime(workspace.lastActivityAt, t),
                              })}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="orca-stage-actions">
                      <button
                        type="button"
                        className="btn"
                        onClick={() => void handleActivateWorkspace(workspace)}
                        title={t('Open workspace in Orca app', 'Abrir workspace en Orca')}
                      >
                        <Icon name="orca" width={13} height={13} />
                        {t('Open in Orca', 'Abrir en Orca')}
                      </button>
                      <a
                        className="btn"
                        href={vscodeHref(workspace.path)}
                        title={t('Open folder in VS Code', 'Abrir carpeta en VS Code')}
                      >
                        <Icon name="code" width={13} height={13} />
                        VS Code
                      </a>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() =>
                          void copyText(
                            workspace.path,
                            t('Workspace path', 'Ruta del workspace'),
                          )
                        }
                        title={t('Copy path', 'Copiar ruta')}
                        aria-label={t('Copy path', 'Copiar ruta')}
                      >
                        <Icon name="copy" width={13} height={13} />
                      </button>
                      {!workspace.isMainWorktree && (
                        <button
                          type="button"
                          className="btn orca-danger-btn"
                          onClick={() => void handleDeleteWorkspace(workspace)}
                          title={t('Delete workspace', 'Eliminar workspace')}
                          aria-label={t('Delete workspace', 'Eliminar workspace')}
                        >
                          <Icon name="trash" width={13} height={13} />
                          {t('Delete', 'Eliminar')}
                        </button>
                      )}
                    </div>
                  </header>

                  <div className="orca-ws-hub-scroll">
                    <div className="orca-ws-hub-inner">
                      {workspace.linkedPrs && workspace.linkedPrs.length > 0 && (
                        <div className="orca-ws-meta-line">
                          {workspace.linkedPrs.map((pr) => (
                            <a
                              key={pr.url}
                              href={pr.url}
                              target="_blank"
                              rel="noreferrer"
                              className="orca-pr-chip"
                            >
                              <Icon name="github" width={12} height={12} />
                              <span>#{pr.number}</span>
                              <Icon name="external" width={10} height={10} />
                            </a>
                          ))}
                        </div>
                      )}

                      {/* Launch new agent bar */}
                      {availableAgents.length > 0 && (
                        <section className="orca-launch-card">
                          <div className="orca-section-head">
                            <strong>
                              <Icon name="sparkles" width={13} height={13} />
                              {t('New chat', 'Nuevo chat')}
                            </strong>
                            <span className="muted">
                              {t('Choose agent and model', 'Elegí agente y modelo')}
                            </span>
                          </div>
                          <form
                            className={`orca-launch-form${
                              launchModels.length > 0 ? ' has-model' : ''
                            }`}
                            onSubmit={(event) => {
                              event.preventDefault();
                              void handleLaunchAgent(workspace);
                            }}
                          >
                            <select
                              value={activeLaunchAgent}
                              disabled={launching}
                              aria-label={t('Choose agent', 'Elegir agente')}
                              onChange={(event) =>
                                setLaunchAgentId(event.target.value)
                              }
                            >
                              {availableAgents.map((item) => (
                                <option key={item.id} value={item.id}>
                                  {item.name}
                                </option>
                              ))}
                            </select>
                            {launchModels.length > 0 && (
                              <select
                                value={launchModelId}
                                disabled={launching || launchModelsLoading}
                                aria-label={t('Choose model', 'Elegir modelo')}
                                onChange={(event) =>
                                  setLaunchModelId(event.target.value)
                                }
                              >
                                {launchModels.map((model) => (
                                  <option key={model.id} value={model.id}>
                                    {model.label}
                                  </option>
                                ))}
                              </select>
                            )}
                            <input
                              value={launchPrompt}
                              disabled={launching}
                              placeholder={t(
                                'Optional prompt (e.g. "Review the failing tests")…',
                                'Prompt opcional (ej. "Revisá los tests que fallan")…',
                              )}
                              onChange={(event) =>
                                setLaunchPrompt(event.target.value)
                              }
                            />
                            <button
                              type="submit"
                              className="btn btn-primary"
                              disabled={
                                launching ||
                                launchModelsLoading ||
                                !activeLaunchAgent
                              }
                            >
                              <Icon name="play" width={12} height={12} />
                              {launching
                                ? t('Launching…', 'Iniciando…')
                                : t('Launch', 'Iniciar')}
                            </button>
                          </form>
                          {!launchModelsLoading &&
                            launchModels.length === 0 &&
                            activeLaunchAgent !== 'opencode2' && (
                              <p className="orca-launch-note">
                                {t(
                                  'This agent does not accept a model from the launch CLI. Pick the model inside Orca.',
                                  'Este agente no acepta elegir el modelo desde el CLI. Elegilo dentro de Orca.',
                                )}
                              </p>
                            )}
                        </section>
                      )}

                      {/* Workspace sessions */}
                      <section className="orca-ws-sessions-section">
                        <div className="orca-section-head">
                          <strong>
                            {t('Sessions', 'Sesiones')}
                            <span className="orca-section-count">
                              {wsAgents.length}
                            </span>
                          </strong>
                          {wsWorking > 0 && (
                            <span className="orca-live-pill">
                              <span
                                className="orca-live-pill-dot"
                                aria-hidden
                              />
                              {wsWorking} {t('working now', 'trabajando')}
                            </span>
                          )}
                        </div>

                        {wsAgents.length === 0 ? (
                          <div className="orca-ws-sessions-empty">
                            <Icon name="bot" width={18} height={18} />
                            <span>
                              {t(
                                'No chats yet. Launch one above.',
                                'Todavía no hay chats. Iniciá uno arriba.',
                              )}
                            </span>
                          </div>
                        ) : (
                          <div className="orca-session-list">
                            {wsAgents.map((agent) => {
                              const tone = stateTone(agent.state);
                              const preview = stripMarkdown(agent.lastMessage);
                              return (
                                <div className="orca-session-item" key={agent.id}>
                                  <button
                                    type="button"
                                    className="orca-session-row"
                                    onClick={() => selectSession(agent)}
                                  >
                                    <span className={`orca-status-dot sm ${tone}`} />
                                    <ProviderBadge agent={agent.agent} />
                                    <span className="orca-session-main">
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
                                      {preview && (
                                        <span className="orca-session-preview">
                                          {preview}
                                        </span>
                                      )}
                                    </span>
                                    <span className="orca-session-time">
                                      {relativeTime(agent.updatedAt, t)}
                                    </span>
                                    <Icon
                                      name="chevron-right"
                                      width={13}
                                      height={13}
                                      className="orca-session-arrow"
                                    />
                                  </button>
                                  {agent.kind === 'chat' && (
                                    <button
                                      type="button"
                                      className="orca-session-rename"
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        void renameAgent(agent);
                                      }}
                                      title={t('Rename session', 'Renombrar sesión')}
                                      aria-label={t(
                                        'Rename session',
                                        'Renombrar sesión',
                                      )}
                                    >
                                      <Icon name="edit" width={11} height={11} />
                                    </button>
                                  )}
                                  {agent.kind === 'chat' && (
                                    <button
                                      type="button"
                                      className="orca-session-close"
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        void closeAgent(
                                          agent,
                                          project.id,
                                          workspace.id,
                                        );
                                      }}
                                      disabled={closingAgentId === agent.id}
                                      title={t('Close session', 'Cerrar sesión')}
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
          ) : null}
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
