import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { EmptyState, PageHeader, Skeleton } from '../components';
import { BrandIcon, type BrandIconName } from '../brandIcons';
import { Icon } from '../icons';
import {
  api,
  formatAge,
  type OrcaAgent,
  type OrcaAgentConversation,
  type OrcaAgentEntry,
  type OrcaInstalledAgent,
  type OrcaProject,
  type OrcaWorkspaceSummary,
} from '../lib/api';
import { useAppSettings } from '../lib/appSettings';
import { useI18n } from '../lib/i18n';
import { MarkdownPreview } from '../lib/markdown';
import { useUI } from '../ui';
import { OrcaProjectModal, OrcaWorkspaceModal } from './OrcaWorkspaces';

type NavMode = 'explorer' | 'sessions';
type SessionFilter = 'all' | 'working' | 'done';

type Selection =
  | { kind: 'overview' }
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

type OrcaProjectFilter = { host: string; path: string };

function parseOrcaFilters(raw: string): OrcaProjectFilter[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      // Host ids can contain colons (ssh:..., runtime:...), so prefer the
      // separator that starts the path.
      let separator = -1;
      for (let index = 0; index < line.length; index += 1) {
        if (line[index] !== ':') continue;
        const rest = line.slice(index + 1);
        if (rest.startsWith('/') || rest.startsWith('~') || /^[A-Za-z]:[\\/]/.test(rest)) {
          separator = index;
          break;
        }
      }
      if (separator === -1) separator = line.indexOf(':');
      if (separator === -1) return { host: '*', path: line };
      return {
        host: line.slice(0, separator).trim() || '*',
        path: line.slice(separator + 1).trim(),
      };
    })
    .filter((filter) => filter.path);
}

function globRegExp(pattern: string): RegExp {
  let out = '';
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index] ?? '';
    if (char === '*') {
      // Path filters are user-facing globs: `*` should match across folders
      // too, so `local:*Hub*` and `local:~/Dev/*/Hub/*` both work.
      out += '.*';
      if (pattern[index + 1] === '*') index += 1;
    } else if (char === '?') {
      out += '[^/]';
    } else {
      out += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${out}$`, 'i');
}

function homeRelativePath(path: string): string {
  return path
    .replace(/^\/Users\/[^/]+/, '~')
    .replace(/^\/home\/[^/]+/, '~')
    .replace(/^\/root(?=\/|$)/, '~');
}

function orcaPathMatches(pattern: string, path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
  const candidate = pattern.trim().replace(/\\/g, '/');
  if (!candidate) return true;
  // `host:*` is the natural way to say "every project on this host".
  if (candidate === '*' || candidate === '**') return true;
  const regex = globRegExp(candidate);
  return (
    regex.test(normalized) ||
    regex.test(homeRelativePath(normalized)) ||
    (candidate.startsWith('~/') && regex.test(homeRelativePath(normalized)))
  );
}

function orcaHostMatches(pattern: string, project: OrcaProject): boolean {
  const candidates = [
    project.hostName,
    project.hostId,
    project.hostId.replace(/^runtime:/i, ''),
    project.environment ?? 'local',
  ].filter(Boolean);
  const regex = globRegExp(pattern.trim() || '*');
  return candidates.some((candidate) => regex.test(candidate));
}

function projectMatchesFilters(
  project: OrcaProject,
  filters: OrcaProjectFilter[],
): boolean {
  if (filters.length === 0) return true;
  return filters.some(
    (filter) =>
      orcaHostMatches(filter.host, project) &&
      (orcaPathMatches(filter.path, project.path) ||
        project.workspaces.some((workspace) =>
          orcaPathMatches(filter.path, workspace.path),
        )),
  );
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
  const { orcaProjectFilters, orcaShowToolCalls } = useAppSettings();
  const projectFilters = useMemo(
    () => parseOrcaFilters(orcaProjectFilters),
    [orcaProjectFilters],
  );
  const ui = useUI();
  const [searchParams, setSearchParams] = useSearchParams();
  const agentParam = searchParams.get('id');

  const [projects, setProjects] = useState<OrcaProject[]>([]);
  const [agents, setAgents] = useState<OrcaAgent[]>([]);
  const [installedAgents, setInstalledAgents] = useState<OrcaInstalledAgent[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [navMode, setNavMode] = useState<NavMode>('explorer');
  const [sessionFilter, setSessionFilter] = useState<SessionFilter>('all');
  const [search, setSearch] = useState('');
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(
    () => new Set(),
  );
  const [selection, setSelection] = useState<Selection>({ kind: 'overview' });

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
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [copiedMsgKey, setCopiedMsgKey] = useState<string | null>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const isNearBottomRef = useRef(true);

  // Workspace Hub inline actions
  const [launchAgentId, setLaunchAgentId] = useState('');
  const [launchPrompt, setLaunchPrompt] = useState('');
  const [launching, setLaunching] = useState(false);
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);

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
          res.agents.find((a) => a.isDefault)?.id ?? res.agents[0]?.id ?? '';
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

  const selectedAgent = useMemo(() => {
    if (selection.kind !== 'session') return null;
    return agents.find((a) => a.id === selection.agentId) ?? null;
  }, [selection, agents]);

  const selectedWorkspaceContext = useMemo(() => {
    if (selection.kind !== 'workspace') return null;
    const project = projects.find((p) => p.id === selection.projectId);
    const workspace = project?.workspaces.find(
      (w) => w.id === selection.workspaceId,
    );
    if (!project || !workspace) return null;
    return { project, workspace };
  }, [selection, projects]);

  // Reset inline note editor when workspace changes
  useEffect(() => {
    setEditingNote(false);
    setNoteDraft(selectedWorkspaceContext?.workspace.comment ?? '');
    setLaunchPrompt('');
  }, [selectedWorkspaceContext?.workspace.id]);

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

  const visibleProjects = useMemo(
    () => projects.filter((project) => projectMatchesFilters(project, projectFilters)),
    [projects, projectFilters],
  );
  const visibleProjectIds = useMemo(
    () => new Set(visibleProjects.map((project) => project.id)),
    [visibleProjects],
  );
  const visibleAgents = useMemo(() => {
    if (projectFilters.length === 0) return agents;
    return agents.filter((agent) => {
      const matched = findWorkspaceForAgent(agent);
      if (matched) return visibleProjectIds.has(matched.project.id);
      return projectFilters.some((filter) => {
        const hostRegex = globRegExp(filter.host.trim() || '*');
        const hosts = [
          agent.hostName,
          agent.hostId,
          agent.hostId.replace(/^runtime:/i, ''),
          agent.environment ?? 'local',
        ].filter(Boolean);
        return (
          hosts.some((host) => hostRegex.test(host)) &&
          orcaPathMatches(filter.path, agent.worktreePath)
        );
      });
    });
  }, [agents, projectFilters, findWorkspaceForAgent, visibleProjectIds]);

  // Stats
  const workingCount = useMemo(
    () => visibleAgents.filter((a) => a.state === 'working').length,
    [visibleAgents],
  );
  const doneCount = visibleAgents.length - workingCount;
  const totalWorkspaces = useMemo(
    () => visibleProjects.reduce((sum, p) => sum + p.workspaces.length, 0),
    [visibleProjects],
  );

  // Filtered sessions for Sessions Feed mode
  const filteredSessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...visibleAgents]
      .filter((agent) => {
        if (sessionFilter === 'working' && agent.state !== 'working') return false;
        if (sessionFilter === 'done' && agent.state === 'working') return false;
        if (!q) return true;
        return `${agentTitle(agent)} ${agent.agent} ${agent.repo} ${agent.workspace} ${agent.lastMessage ?? ''}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        const aW = a.state === 'working' ? 1 : 0;
        const bW = b.state === 'working' ? 1 : 0;
        if (aW !== bW) return bW - aW;
        return (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
      });
  }, [visibleAgents, sessionFilter, search]);

  // Filtered projects & workspaces for Explorer Tree mode
  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleProjects
      .map((project) => {
        const projectMatch = !q || project.displayName.toLowerCase().includes(q) || project.path.toLowerCase().includes(q);
        const matchingWorkspaces = project.workspaces.filter((ws) => {
          const wsAgents = workspaceAgentsMap.get(ws.id) ?? [];
          if (sessionFilter === 'working') {
            if (!wsAgents.some((a) => a.state === 'working')) return false;
          }
          if (!q || projectMatch) return true;
          const wsHit =
            ws.displayName.toLowerCase().includes(q) ||
            ws.branch.toLowerCase().includes(q) ||
            (ws.comment ?? '').toLowerCase().includes(q);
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
        if (sessionFilter === 'working') return workspaces.length > 0;
        if (!q) return true;
        return (
          workspaces.length > 0 ||
          project.displayName.toLowerCase().includes(q)
        );
      });
  }, [visibleProjects, search, sessionFilter, workspaceAgentsMap]);

  const recentSessions = useMemo(
    () =>
      [...visibleAgents]
        .sort((a, b) => {
          const aW = a.state === 'working' ? 1 : 0;
          const bW = b.state === 'working' ? 1 : 0;
          if (aW !== bW) return bW - aW;
          return (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
        })
        .slice(0, 6),
    [visibleAgents],
  );

  const groupedEntries = useMemo(
    () =>
      groupConversationEntries(conversation?.entries ?? [], orcaShowToolCalls),
    [conversation?.entries, orcaShowToolCalls],
  );

  // Actions
  const selectSession = (agent: OrcaAgent) => {
    setSelection({ kind: 'session', agentId: agent.id });
    if (agentParam) setSearchParams({}, { replace: true });
    if (window.matchMedia('(max-width: 900px)').matches) {
      setRailCollapsed(true);
    }
  };

  const selectWorkspace = (projectId: string, workspaceId: string) => {
    setSelection({ kind: 'workspace', projectId, workspaceId });
    if (agentParam) setSearchParams({}, { replace: true });
    if (window.matchMedia('(max-width: 900px)').matches) {
      setRailCollapsed(true);
    }
  };

  const toggleProjectCollapse = (projectId: string) => {
    setCollapsedProjects((current) => {
      const next = new Set(current);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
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
      ui.toast(t('Message sent', 'Mensaje enviado'), 'ok');
      window.setTimeout(() => {
        void loadConversation(
          selectedAgent.id,
          selectedAgent.environment,
          true,
        );
        void loadAgentsOnly();
      }, 750);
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

  const handleLaunchAgent = async (workspace: OrcaWorkspaceSummary) => {
    const available = installedAgents.filter(
      (item) => item.environment === workspace.environment,
    );
    const agent =
      available.find((item) => item.id === launchAgentId)?.id ??
      available[0]?.id ??
      '';
    if (!agent || launching) return;
    setLaunching(true);
    try {
      const res = await api.orca.launchAgent({
        worktreeId: workspace.id,
        agent,
        ...(launchPrompt.trim() ? { prompt: launchPrompt.trim() } : {}),
        surface: 'chat',
        environment: workspace.environment,
      });
      setLaunchPrompt('');
      ui.toast(t('Agent session launched', 'Sesión de agente iniciada'), 'ok');
      await loadAll(true);
      if (res.sessionId) {
        setSelection({ kind: 'session', agentId: res.sessionId });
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

  const handleUpdateStatus = async (
    workspace: OrcaWorkspaceSummary,
    nextStatus: string,
  ) => {
    if (savingMeta || workspace.workspaceStatus === nextStatus) return;
    setSavingMeta(true);
    try {
      await api.orca.updateWorkspace({
        id: workspace.id,
        workspaceStatus: nextStatus,
        environment: workspace.environment,
      });
      setProjects((prev) =>
        prev.map((p) => ({
          ...p,
          workspaces: p.workspaces.map((w) =>
            w.id === workspace.id ? { ...w, workspaceStatus: nextStatus } : w,
          ),
        })),
      );
      ui.toast(t('Status updated', 'Estado actualizado'), 'ok');
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not update status', 'No se pudo actualizar el estado'),
        'danger',
      );
    } finally {
      setSavingMeta(false);
    }
  };

  const handleSaveNote = async (workspace: OrcaWorkspaceSummary) => {
    if (savingMeta) return;
    setSavingMeta(true);
    try {
      const trimmed = noteDraft.trim();
      await api.orca.updateWorkspace({
        id: workspace.id,
        comment: trimmed,
        environment: workspace.environment,
      });
      setProjects((prev) =>
        prev.map((p) => ({
          ...p,
          workspaces: p.workspaces.map((w) =>
            w.id === workspace.id ? { ...w, comment: trimmed } : w,
          ),
        })),
      );
      setEditingNote(false);
      ui.toast(t('Note saved', 'Nota guardada'), 'ok');
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not save note', 'No se pudo guardar la nota'),
        'danger',
      );
    } finally {
      setSavingMeta(false);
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
        'Delete "{name}" and its folder? Uncommitted changes will be lost.',
        '¿Eliminar "{name}" y su carpeta? Los cambios sin commitear se van a perder.',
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
      setSelection({ kind: 'overview' });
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
    setWorkspaceModalProjectId(projectId ?? projects[0]?.id ?? null);
    setWorkspaceModalOpen(true);
  };

  const activeSessionWorkspace = useMemo(
    () => (selectedAgent ? findWorkspaceForAgent(selectedAgent) : null),
    [selectedAgent, findWorkspaceForAgent],
  );

  return (
    <div className="orca-page">
      <PageHeader
        icon="orca"
        title={t('Orca', 'Orca')}
        subtitle={
          loading
            ? t(
                'Projects, workspaces, and live agent sessions.',
                'Proyectos, workspaces y sesiones de agentes en vivo.',
              )
            : t(
                '{projects} projects · {workspaces} workspaces · {working} working',
                '{projects} proyectos · {workspaces} workspaces · {working} trabajando',
                {
                  projects: visibleProjects.length,
                  workspaces: totalWorkspaces,
                  working: workingCount,
                },
              )
        }
        actions={
          <div className="orca-header-actions">
            <button
              className="btn"
              type="button"
              onClick={() => setProjectModalMode('new')}
            >
              <Icon name="folder" width={13} height={13} />
              {t('Add project', 'Proyecto')}
            </button>
            <button
              className="btn btn-primary"
              type="button"
              onClick={() =>
                openNewWorkspaceModal(
                  selectedWorkspaceContext?.project.id ??
                    activeSessionWorkspace?.project.id ??
                    null,
                )
              }
              disabled={visibleProjects.length === 0}
            >
              <Icon name="plus" width={13} height={13} />
              {t('New workspace', 'Nuevo workspace')}
            </button>
            <button
              className="icon-btn"
              type="button"
              onClick={() => void loadAll(true)}
              disabled={loading || refreshing}
              title={t('Refresh Orca', 'Actualizar Orca')}
              aria-label={t('Refresh Orca', 'Actualizar Orca')}
            >
              <Icon
                name="refresh"
                width={14}
                height={14}
                className={loading || refreshing ? 'is-spinning' : undefined}
              />
            </button>
          </div>
        }
      />

      {error && <div className="alert orca-banner-alert">{error}</div>}

      <div className={`orca-shell${railCollapsed ? ' is-rail-collapsed' : ''}`}>
        {!railCollapsed && (
          <aside className="orca-rail" aria-label={t('Orca navigator', 'Navegador de Orca')}>
            <div className="orca-rail-top">
              <div className="orca-rail-mode-row">
                <div className="orca-mode-switch" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={navMode === 'explorer'}
                    className={navMode === 'explorer' ? 'is-active' : ''}
                    onClick={() => setNavMode('explorer')}
                  >
                    <Icon name="folder" width={12} height={12} />
                    {t('Explorer', 'Explorador')}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={navMode === 'sessions'}
                    className={navMode === 'sessions' ? 'is-active' : ''}
                    onClick={() => setNavMode('sessions')}
                  >
                    <Icon name="bot" width={12} height={12} />
                    {t('Chats', 'Chats')}
                    <span className="orca-mode-count">{visibleAgents.length}</span>
                  </button>
                </div>

                <button
                  type="button"
                  className="icon-btn orca-rail-collapse-btn"
                  onClick={() => setRailCollapsed(true)}
                  title={t('Hide sidebar', 'Ocultar panel lateral')}
                  aria-label={t('Hide sidebar', 'Ocultar panel lateral')}
                >
                  <Icon name="sidebar" width={13} height={13} />
                </button>
              </div>

              <div className="orca-rail-search">
                <Icon name="search" width={13} height={13} />
                <input
                  value={search}
                  placeholder={
                    navMode === 'explorer'
                      ? t('Filter projects, branches, chats…', 'Filtrar proyectos, ramas, chats…')
                      : t('Search conversations…', 'Buscar conversaciones…')
                  }
                  aria-label={t('Search Orca', 'Buscar en Orca')}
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

              <div className="orca-rail-filters">
                <button
                  type="button"
                  className={`orca-filter-pill${
                    selection.kind === 'overview' && sessionFilter === 'all' && !search
                      ? ' is-home'
                      : ''
                  }${sessionFilter === 'all' ? ' is-active' : ''}`}
                  onClick={() => setSessionFilter('all')}
                >
                  {t('All', 'Todos')}
                  <span>{visibleAgents.length}</span>
                </button>
                <button
                  type="button"
                  className={`orca-filter-pill${sessionFilter === 'working' ? ' is-active' : ''}`}
                  onClick={() => setSessionFilter('working')}
                >
                  <span className="orca-dot-inline is-working" />
                  {t('Working', 'Activos')}
                  <span>{workingCount}</span>
                </button>
                {navMode === 'sessions' && (
                  <button
                    type="button"
                    className={`orca-filter-pill${sessionFilter === 'done' ? ' is-active' : ''}`}
                    onClick={() => setSessionFilter('done')}
                  >
                    {t('Idle', 'Listos')}
                    <span>{doneCount}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="orca-rail-scroll">
              {loading ? (
                <div className="orca-rail-skeleton">
                  <Skeleton lines={2} />
                  <Skeleton lines={2} />
                  <Skeleton lines={2} />
                </div>
              ) : navMode === 'explorer' ? (
                <>
                  <button
                    type="button"
                    className={`orca-overview-link${
                      selection.kind === 'overview' ? ' is-selected' : ''
                    }`}
                    onClick={() => setSelection({ kind: 'overview' })}
                  >
                    <Icon name="orca" width={13} height={13} />
                    <span>{t('Overview', 'Resumen general')}</span>
                    {workingCount > 0 && (
                      <span className="orca-live-pill">
                        {workingCount} {t('active', 'activo')}
                      </span>
                    )}
                  </button>

                  {filteredProjects.length === 0 ? (
                    <div className="orca-rail-empty">
                      {projects.length === 0
                        ? t('No projects in Orca yet.', 'Todavía no hay proyectos en Orca.')
                        : t('No matching projects or workspaces.', 'Sin coincidencias.')}
                    </div>
                  ) : (
                    <div className="orca-tree">
                      {filteredProjects.map(({ project, workspaces }) => {
                        const collapsed =
                          !search.trim() && collapsedProjects.has(project.id);
                        return (
                          <div className="orca-tree-project" key={project.id}>
                            <div className="orca-tree-project-row">
                              <button
                                type="button"
                                className="orca-tree-project-toggle"
                                onClick={() => toggleProjectCollapse(project.id)}
                                aria-expanded={!collapsed}
                              >
                                <Icon
                                  name={collapsed ? 'chevron-right' : 'chevron-down'}
                                  width={11}
                                  height={11}
                                />
                                <span className="orca-tree-project-name">
                                  {project.displayName}
                                </span>
                                <span className="orca-host-chip" title={project.hostId}>
                                  {project.hostName}
                                </span>
                                <span className="orca-tree-project-count">
                                  {workspaces.length}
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
                            </div>

                            {!collapsed && (
                              <div className="orca-tree-workspaces">
                                {workspaces.length === 0 ? (
                                  <div className="orca-tree-ws-empty">
                                    {t('No workspaces', 'Sin workspaces')}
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
                                    const showChildSessions =
                                      wsAgents.length > 0 &&
                                      (isWsSelected ||
                                        hasSelectedSession ||
                                        wsWorking ||
                                        Boolean(search.trim()));

                                    return (
                                      <div className="orca-tree-ws-block" key={ws.id}>
                                        <button
                                          type="button"
                                          className={`orca-tree-ws-row${
                                            isWsSelected ? ' is-selected' : ''
                                          }${hasSelectedSession ? ' is-ancestor' : ''}`}
                                          onClick={() =>
                                            selectWorkspace(project.id, ws.id)
                                          }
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
                                        </button>

                                        {showChildSessions && (
                                          <div className="orca-tree-sessions">
                                            {wsAgents.map((agent) => {
                                              const isSessSelected =
                                                selection.kind === 'session' &&
                                                selection.agentId === agent.id;
                                              const tone = stateTone(agent.state);
                                              return (
                                                <button
                                                  key={agent.id}
                                                  type="button"
                                                  className={`orca-tree-session-row${
                                                    isSessSelected ? ' is-selected' : ''
                                                  }`}
                                                  onClick={() => selectSession(agent)}
                                                >
                                                  <span
                                                    className={`orca-status-dot sm ${tone}`}
                                                  />
                                                  <span className="orca-tree-session-title">
                                                    {agentTitle(agent)}
                                                  </span>
                                                  <ProviderBadge agent={agent.agent} />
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
                        );
                      })}
                    </div>
                  )}
                </>
              ) : filteredSessions.length === 0 ? (
                <div className="orca-rail-empty">
                  {agents.length === 0
                    ? t('No agent sessions found.', 'No se encontraron chats de agentes.')
                    : t('No sessions match this filter.', 'Ningún chat coincide con el filtro.')}
                </div>
              ) : (
                <div className="orca-feed-list">
                  {filteredSessions.map((agent) => {
                    const isSelected =
                      selection.kind === 'session' && selection.agentId === agent.id;
                    const tone = stateTone(agent.state);
                    const preview = stripMarkdown(agent.lastMessage);
                    return (
                      <button
                        key={agent.id}
                        type="button"
                        className={`orca-feed-item${isSelected ? ' is-selected' : ''}`}
                        onClick={() => selectSession(agent)}
                      >
                        <div className="orca-feed-item-head">
                          <span className={`orca-status-dot ${tone}`} />
                          <strong className="orca-feed-item-title">
                            {agentTitle(agent)}
                          </strong>
                          <span className="orca-feed-item-time">
                            {relativeTime(agent.updatedAt, t)}
                          </span>
                        </div>
                        <p className="orca-feed-item-preview">
                          {preview || t('No messages yet.', 'Sin mensajes todavía.')}
                        </p>
                        <div className="orca-feed-item-foot">
                          <ProviderBadge agent={agent.agent} />
                          {(agent.repo || agent.workspace) && (
                            <span className="orca-feed-item-loc">
                              {agent.repo}
                              {agent.workspace && agent.workspace !== agent.repo
                                ? ` / ${agent.workspace}`
                                : ''}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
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
                      <button
                        type="button"
                        className="orca-breadcrumb-btn"
                        onClick={() => setSelection({ kind: 'overview' })}
                      >
                        <Icon name="chevron-left" width={12} height={12} />
                        <span>
                          {selectedAgent.repo || t('Overview', 'Resumen')}
                          {selectedAgent.workspace
                            ? ` / ${selectedAgent.workspace}`
                            : ''}
                        </span>
                      </button>
                    )}

                    <ProviderBadge agent={selectedAgent.agent} />

                    <span
                      className={`orca-state-pill ${stateTone(selectedAgent.state)}`}
                    >
                      <span
                        className={`orca-status-dot sm ${stateTone(selectedAgent.state)}`}
                      />
                      {stateLabel(selectedAgent.state, t)}
                    </span>
                  </div>
                  <h2 className="orca-stage-title">{agentTitle(selectedAgent)}</h2>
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
                              'Showing the latest 100 entries',
                              'Mostrando las últimas 100 entradas',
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
                                <ProviderBadge agent={selectedAgent.agent} />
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
                                <MarkdownPreview content={item.entry.text} />
                              </div>
                            </article>
                          );
                        })}
                        {selectedAgent.state === 'working' && (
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
                        ? t('Message agent…', 'Escribile al agente…')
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
                      {t(
                        'Enter to send · Shift+Enter for new line',
                        'Enter para enviar · Shift+Enter nueva línea',
                      )}
                    </span>
                    <button
                      className="btn btn-primary orca-send-btn"
                      type="submit"
                      disabled={
                        sending || !draft.trim() || selectedAgent.kind !== 'chat'
                      }
                    >
                      <Icon name="send" width={13} height={13} />
                      {sending ? t('Sending…', 'Enviando…') : t('Send', 'Enviar')}
                    </button>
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
                      <div className="orca-breadcrumb-row">
                        <button
                          type="button"
                          className="orca-breadcrumb-btn"
                          onClick={() => setSelection({ kind: 'overview' })}
                        >
                          <Icon name="orca" width={12} height={12} />
                          <span>{project.displayName}</span>
                        </button>
                        <span className="badge badge-neutral">{project.kind}</span>
                        <span className="orca-host-chip" title={project.hostId}>
                          {project.hostName}
                        </span>
                        {workspace.isMainWorktree && (
                          <span className="badge badge-neutral">
                            {t('main checkout', 'principal')}
                          </span>
                        )}
                      </div>
                      <h2 className="orca-stage-title">{workspace.displayName}</h2>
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
                          className="icon-btn orca-danger-icon"
                          onClick={() => void handleDeleteWorkspace(workspace)}
                          title={t('Delete workspace', 'Eliminar workspace')}
                          aria-label={t('Delete workspace', 'Eliminar workspace')}
                        >
                          <Icon name="trash" width={13} height={13} />
                        </button>
                      )}
                    </div>
                  </header>

                  <div className="orca-ws-hub-scroll">
                    <div className="orca-ws-hub-inner">
                      {/* Metadata bar */}
                      <section className="orca-ws-meta-card">
                        <div className="orca-ws-meta-grid">
                          <div className="orca-ws-meta-item">
                            <span className="orca-meta-label">
                              {t('Branch', 'Branch')}
                            </span>
                            <button
                              type="button"
                              className="orca-branch-chip"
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
                          </div>

                          <div className="orca-ws-meta-item">
                            <span className="orca-meta-label">
                              {t('Status', 'Estado')}
                            </span>
                            <div className="orca-status-pills" role="group">
                              {WORKSPACE_STATUSES.map((st) => {
                                const active =
                                  (workspace.workspaceStatus || 'in-progress') ===
                                  st.id;
                                return (
                                  <button
                                    key={st.id}
                                    type="button"
                                    disabled={savingMeta}
                                    className={`orca-status-option ${workspaceStatusTone(
                                      st.id,
                                    )}${active ? ' is-active' : ''}`}
                                    onClick={() =>
                                      void handleUpdateStatus(workspace, st.id)
                                    }
                                  >
                                    {t(st.en, st.es)}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>

                        <div className="orca-ws-meta-path-row">
                          <Icon name="folder" width={12} height={12} />
                          <code>{compactPath(workspace.path)}</code>
                          {workspace.lastActivityAt && (
                            <span className="orca-ws-meta-age">
                              {t('Active {age}', 'Activo {age}', {
                                age: relativeTime(workspace.lastActivityAt, t),
                              })}
                            </span>
                          )}
                        </div>

                        {workspace.linkedPrs && workspace.linkedPrs.length > 0 && (
                          <div className="orca-ws-prs-row">
                            <span className="orca-meta-label">
                              {t('Linked PRs', 'PRs vinculados')}
                            </span>
                            <div className="orca-pr-chips">
                              {workspace.linkedPrs.map((pr) => (
                                <a
                                  key={pr.url}
                                  href={pr.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="orca-pr-chip"
                                >
                                  <Icon name="github" width={12} height={12} />
                                  <span>
                                    {pr.repo} #{pr.number}
                                  </span>
                                  <Icon name="external" width={10} height={10} />
                                </a>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="orca-ws-note-row">
                          {editingNote ? (
                            <form
                              className="orca-note-editor"
                              onSubmit={(event) => {
                                event.preventDefault();
                                void handleSaveNote(workspace);
                              }}
                            >
                              <input
                                autoFocus
                                value={noteDraft}
                                placeholder={t(
                                  'Add a short status note for this workspace…',
                                  'Agregá una nota corta sobre este workspace…',
                                )}
                                onChange={(event) =>
                                  setNoteDraft(event.target.value)
                                }
                                onKeyDown={(event) => {
                                  if (event.key === 'Escape') {
                                    setEditingNote(false);
                                    setNoteDraft(workspace.comment ?? '');
                                  }
                                }}
                              />
                              <button
                                type="button"
                                className="btn"
                                disabled={savingMeta}
                                onClick={() => {
                                  setEditingNote(false);
                                  setNoteDraft(workspace.comment ?? '');
                                }}
                              >
                                {t('Cancel', 'Cancelar')}
                              </button>
                              <button
                                type="submit"
                                className="btn btn-primary"
                                disabled={savingMeta}
                              >
                                {t('Save', 'Guardar')}
                              </button>
                            </form>
                          ) : (
                            <button
                              type="button"
                              className={`orca-note-display${
                                workspace.comment ? '' : ' is-empty'
                              }`}
                              onClick={() => {
                                setNoteDraft(workspace.comment ?? '');
                                setEditingNote(true);
                              }}
                            >
                              <Icon name="note" width={12} height={12} />
                              <span>
                                {workspace.comment ||
                                  t(
                                    'Add a workspace note…',
                                    'Agregar una nota del workspace…',
                                  )}
                              </span>
                              <Icon
                                name="edit"
                                width={11}
                                height={11}
                                className="orca-note-edit-icon"
                              />
                            </button>
                          )}
                        </div>
                      </section>

                      {/* Launch new agent bar */}
                      {availableAgents.length > 0 && (
                        <section className="orca-launch-card">
                          <div className="orca-section-head">
                            <strong>
                              <Icon name="sparkles" width={13} height={13} />
                              {t('Launch new agent chat', 'Iniciar nuevo chat de agente')}
                            </strong>
                            <span className="muted">
                              {t(
                                'Starts a fresh session inside {name}',
                                'Abre una sesión nueva dentro de {name}',
                                { name: workspace.displayName },
                              )}
                            </span>
                          </div>
                          <form
                            className="orca-launch-form"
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
                              disabled={launching || !activeLaunchAgent}
                            >
                              <Icon name="play" width={12} height={12} />
                              {launching
                                ? t('Launching…', 'Iniciando…')
                                : t('Launch', 'Iniciar')}
                            </button>
                          </form>
                        </section>
                      )}

                      {/* Workspace sessions */}
                      <section className="orca-ws-sessions-section">
                        <div className="orca-section-head">
                          <strong>
                            {t('Agent sessions', 'Sesiones de agentes')}
                            <span className="orca-section-count">
                              {wsAgents.length}
                            </span>
                          </strong>
                          {wsWorking > 0 && (
                            <span className="orca-live-pill">
                              {wsWorking} {t('working now', 'trabajando')}
                            </span>
                          )}
                        </div>

                        {wsAgents.length === 0 ? (
                          <div className="orca-ws-sessions-empty">
                            <Icon name="bot" width={18} height={18} />
                            <span>
                              {t(
                                'No agent chats in this workspace yet. Launch one above to get started.',
                                'Todavía no hay chats en este workspace. Iniciá uno arriba para empezar.',
                              )}
                            </span>
                          </div>
                        ) : (
                          <div className="orca-session-cards">
                            {wsAgents.map((agent) => {
                              const tone = stateTone(agent.state);
                              const preview = stripMarkdown(agent.lastMessage);
                              return (
                                <button
                                  key={agent.id}
                                  type="button"
                                  className="orca-session-card"
                                  onClick={() => selectSession(agent)}
                                >
                                  <div className="orca-session-card-top">
                                    <span className={`orca-status-dot ${tone}`} />
                                    <strong>{agentTitle(agent)}</strong>
                                    <ProviderBadge agent={agent.agent} />
                                    <span className="orca-session-card-time">
                                      {relativeTime(agent.updatedAt, t)}
                                    </span>
                                    <Icon
                                      name="chevron-right"
                                      width={13}
                                      height={13}
                                      className="orca-session-card-arrow"
                                    />
                                  </div>
                                  {preview && (
                                    <p className="orca-session-card-preview">
                                      {preview}
                                    </p>
                                  )}
                                </button>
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
          ) : (
            /* Overview Dashboard */
            <div className="orca-overview">
              <div className="orca-overview-inner">
                {loading ? (
                  <div className="orca-overview-skeleton">
                    <Skeleton lines={4} />
                    <Skeleton lines={6} />
                  </div>
                ) : projects.length === 0 && agents.length === 0 ? (
                  <div className="orca-overview-empty">
                    <EmptyState
                      icon="orca"
                      title={t('Welcome to Orca', 'Bienvenido a Orca')}
                      description={t(
                        'Create a project or import a local folder to manage Git worktrees and AI agent sessions from here.',
                        'Creá un proyecto o importá una carpeta local para gestionar worktrees Git y sesiones de agentes desde acá.',
                      )}
                      action={
                        <div className="orca-empty-actions">
                          <button
                            className="btn btn-primary"
                            type="button"
                            onClick={() => setProjectModalMode('new')}
                          >
                            <Icon name="plus" width={13} height={13} />
                            {t('New project', 'Nuevo proyecto')}
                          </button>
                          <button
                            className="btn"
                            type="button"
                            onClick={() => setProjectModalMode('existing')}
                          >
                            <Icon name="folder" width={13} height={13} />
                            {t('Import folder', 'Importar carpeta')}
                          </button>
                        </div>
                      }
                    />
                  </div>
                ) : visibleProjects.length === 0 && visibleAgents.length === 0 ? (
                  <div className="orca-overview-empty">
                    <EmptyState
                      icon="orca"
                      title={t(
                        'No matching hosts or projects',
                        'No hay hosts o proyectos que coincidan',
                      )}
                      description={t(
                        'Adjust the Orca host and project filters in Settings to show more workspaces.',
                        'Ajustá los filtros de host y proyecto de Orca en Configuración para mostrar más workspaces.',
                      )}
                      action={
                        <Link className="btn" to="/settings">
                          <Icon name="settings" width={13} height={13} />
                          {t('Open settings', 'Abrir configuración')}
                        </Link>
                      }
                    />
                  </div>
                ) : (
                  <>
                    {/* KPI Strip */}
                    <div className="orca-kpi-grid">
                      <button
                        type="button"
                        className={`orca-kpi-card${
                          workingCount > 0 ? ' is-working' : ''
                        }`}
                        onClick={() => {
                          setNavMode('sessions');
                          setSessionFilter('working');
                        }}
                      >
                        <span className="orca-kpi-label">
                          <span
                            className={`orca-status-dot sm ${
                              workingCount > 0 ? 'is-working' : 'is-done'
                            }`}
                          />
                          {t('Working now', 'Trabajando ahora')}
                        </span>
                        <strong className="orca-kpi-value">{workingCount}</strong>
                      </button>

                      <button
                        type="button"
                        className="orca-kpi-card"
                        onClick={() => {
                          setNavMode('sessions');
                          setSessionFilter('all');
                        }}
                      >
                        <span className="orca-kpi-label">
                          <Icon name="bot" width={12} height={12} />
                          {t('Agent chats', 'Chats de agentes')}
                        </span>
                        <strong className="orca-kpi-value">{visibleAgents.length}</strong>
                      </button>

                      <div className="orca-kpi-card is-static">
                        <span className="orca-kpi-label">
                          <Icon name="folder" width={12} height={12} />
                          {t('Projects', 'Proyectos')}
                        </span>
                        <strong className="orca-kpi-value">{visibleProjects.length}</strong>
                      </div>

                      <div className="orca-kpi-card is-static">
                        <span className="orca-kpi-label">
                          <Icon name="branch" width={12} height={12} />
                          {t('Workspaces', 'Workspaces')}
                        </span>
                        <strong className="orca-kpi-value">{totalWorkspaces}</strong>
                      </div>
                    </div>

                    {/* Active & Recent Sessions */}
                    {recentSessions.length > 0 && (
                      <section className="orca-overview-section">
                        <div className="orca-section-head">
                          <strong>
                            {t('Active & recent chats', 'Chats activos y recientes')}
                          </strong>
                          <button
                            type="button"
                            className="orca-link-btn"
                            onClick={() => {
                              setNavMode('sessions');
                              setSessionFilter('all');
                            }}
                          >
                            {t('View all ({count})', 'Ver todos ({count})', {
                              count: visibleAgents.length,
                            })}
                          </button>
                        </div>

                        <div className="orca-recent-grid">
                          {recentSessions.map((agent) => {
                            const tone = stateTone(agent.state);
                            const preview = stripMarkdown(agent.lastMessage);
                            return (
                              <button
                                key={agent.id}
                                type="button"
                                className={`orca-recent-card${
                                  agent.state === 'working' ? ' is-working' : ''
                                }`}
                                onClick={() => selectSession(agent)}
                              >
                                <div className="orca-recent-card-top">
                                  <span className={`orca-status-dot ${tone}`} />
                                  <span className="orca-recent-card-loc">
                                    {agent.repo}
                                    {agent.workspace &&
                                    agent.workspace !== agent.repo
                                      ? ` / ${agent.workspace}`
                                      : ''}
                                  </span>
                                  <span className="orca-recent-card-time">
                                    {relativeTime(agent.updatedAt, t)}
                                  </span>
                                </div>
                                <strong className="orca-recent-card-title">
                                  {agentTitle(agent)}
                                </strong>
                                <p className="orca-recent-card-preview">
                                  {preview ||
                                    t('No messages yet.', 'Sin mensajes todavía.')}
                                </p>
                                <div className="orca-recent-card-foot">
                                  <ProviderBadge agent={agent.agent} />
                                  <span className="orca-recent-card-cta">
                                    {t('Open chat', 'Abrir chat')} →
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </section>
                    )}

                    {/* Projects grid */}
                    {visibleProjects.length > 0 && (
                      <section className="orca-overview-section">
                        <div className="orca-section-head">
                          <strong>{t('Projects', 'Proyectos')}</strong>
                          <button
                            type="button"
                            className="orca-link-btn"
                            onClick={() => setProjectModalMode('new')}
                          >
                            + {t('Add project', 'Agregar proyecto')}
                          </button>
                        </div>

                        <div className="orca-projects-grid">
                          {visibleProjects.map((project) => (
                            <div className="orca-project-card" key={project.id}>
                              <div className="orca-project-card-head">
                                <div className="orca-project-card-title">
                                  <strong>{project.displayName}</strong>
                                  <span>{compactPath(project.path)}</span>
                                </div>
                                <span className="orca-host-chip" title={project.hostId}>
                                  {project.hostName}
                                </span>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  onClick={() => openNewWorkspaceModal(project.id)}
                                  title={t('New workspace', 'Nuevo workspace')}
                                  aria-label={t('New workspace', 'Nuevo workspace')}
                                >
                                  <Icon name="plus" width={13} height={13} />
                                </button>
                              </div>
                              <div className="orca-project-card-ws-list">
                                {project.workspaces.map((ws) => {
                                  const wsAgents =
                                    workspaceAgentsMap.get(ws.id) ?? [];
                                  const wsWorking = wsAgents.some(
                                    (a) => a.state === 'working',
                                  );
                                  return (
                                    <button
                                      key={ws.id}
                                      type="button"
                                      className="orca-ws-pill-btn"
                                      onClick={() =>
                                        selectWorkspace(project.id, ws.id)
                                      }
                                    >
                                      <span
                                        className={`orca-status-dot sm ${
                                          wsWorking
                                            ? 'is-working'
                                            : workspaceStatusTone(
                                                ws.workspaceStatus,
                                              )
                                        }`}
                                      />
                                      <span className="orca-ws-pill-name">
                                        {ws.displayName}
                                      </span>
                                      {wsAgents.length > 0 && (
                                        <span className="orca-ws-pill-count">
                                          {wsAgents.length}
                                        </span>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {projectModalMode && (
        <OrcaProjectModal
          initialMode={projectModalMode}
          projects={projects}
          onClose={() => setProjectModalMode(null)}
          onCreated={() => {
            void loadAll(true);
          }}
        />
      )}

      {workspaceModalOpen && (
        <OrcaWorkspaceModal
          projects={projects}
          initialProjectId={workspaceModalProjectId}
          onClose={() => setWorkspaceModalOpen(false)}
          onCreated={async (workspaceId, projectId) => {
            await loadAll(true);
            if (workspaceId) {
              setSelection({ kind: 'workspace', projectId, workspaceId });
            }
          }}
        />
      )}
    </div>
  );
}
