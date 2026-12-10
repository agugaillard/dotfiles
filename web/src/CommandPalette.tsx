import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MOD_SYMBOL } from './App';
import { useNotifications } from './Notifications';
import { Icon, type IconName } from './icons';
import {
  api,
  pullRequestLabel,
  type GlobalSearchIndex,
  type HomeAnalysis,
  type JiraOverview,
  type OrcaAgent,
  type SettingsProfile,
  type Task,
} from './lib/api';
import { useAppSettings } from './lib/appSettings';
import { useI18n } from './lib/i18n';
import { activateProfile, activeProfileId, profileStorageKey } from './lib/profile';
import { storeReview } from './pages/Github';
import { useTheme } from './theme';

type CommandCategory =
  | 'Recent'
  | 'Tasks'
  | 'Orca'
  | 'Tickets & PRs'
  | 'Services'
  | 'Data & APIs'
  | 'Navigation'
  | 'Workspace & Theme'
  | 'Settings';

const CATEGORY_ES: Record<CommandCategory, string> = {
  Recent: 'Recientes',
  Tasks: 'Tareas',
  Orca: 'Orca',
  'Tickets & PRs': 'Tickets y PRs',
  Services: 'Servicios',
  'Data & APIs': 'Datos y APIs',
  Navigation: 'Navegación',
  'Workspace & Theme': 'Espacio de trabajo y tema',
  Settings: 'Configuración',
};

type Command = {
  id: string;
  category: CommandCategory;
  label: string;
  subtitle?: string;
  hint: string;
  shortcut?: string;
  searchText: string;
  icon: IconName;
  trackRecent?: boolean;
  run: () => void;
};

const RECENT_KEY = profileStorageKey('xj-palette-recent');

function readRecentIds(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string').slice(0, 5)
      : [];
  } catch {
    return [];
  }
}

function recordRecentId(id: string): void {
  try {
    const next = [id, ...readRecentIds().filter((item) => item !== id)].slice(0, 5);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // ignore storage failures
  }
}

type CachedHomeSnapshot = {
  overview?: JiraOverview;
  analysis?: HomeAnalysis;
};

function readCachedHome(): CachedHomeSnapshot | null {
  try {
    const raw = localStorage.getItem(profileStorageKey('xj-home-snapshot-v2'));
    if (!raw) return null;
    return JSON.parse(raw) as CachedHomeSnapshot;
  } catch {
    return null;
  }
}

export default function CommandPalette({
  open,
  onClose,
  onToggleSidebar,
  onToggleChat,
  onToggleAgentsSidebar,
  agentsSidebarOpen = true,
  onOpenShortcuts,
  profiles = [],
}: {
  open: boolean;
  onClose: () => void;
  onToggleSidebar?: () => void;
  onToggleChat?: () => void;
  onToggleAgentsSidebar?: () => void;
  agentsSidebarOpen?: boolean;
  onOpenShortcuts?: () => void;
  profiles?: SettingsProfile[];
}) {
  const navigate = useNavigate();
  const { mode, setMode } = useTheme();
  const { t } = useI18n();
  const { tasksEnabled, ready: settingsReady } = useAppSettings();
  const { setOpen: setNotificationsOpen, unreadCount } = useNotifications();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [index, setIndex] = useState<GlobalSearchIndex | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [agents, setAgents] = useState<OrcaAgent[]>([]);
  const [recentIds, setRecentIds] = useState<string[]>(() => readRecentIds());
  const inputRef = useRef<HTMLInputElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (!open) return;
    setRecentIds(readRecentIds());
    let alive = true;
    api
      .search()
      .then((data) => {
        if (alive) setIndex(data);
      })
      .catch(() => {
        // fallback to static commands if backend is unreachable
      });
    api.tasks
      .list()
      .then((list) => {
        if (alive) setTasks(list);
      })
      .catch(() => {
        // optional
      });
    api.agents
      .list()
      .then((result) => {
        if (alive) setAgents(result.agents);
      })
      .catch(() => {
        // optional
      });
    return () => {
      alive = false;
    };
  }, [open]);

  const staticCommands = useMemo<Command[]>(() => {
    const go = (
      path: string,
      label: string,
      icon: IconName,
      keywords = '',
      category: CommandCategory = 'Navigation',
    ): Command => ({
      id: `nav-${path}`,
      category,
      label,
      hint: t('Section', 'Sección'),
      trackRecent: true,
      searchText: `${label} ${path} ${keywords} go to navigate ir a navegar`.toLowerCase(),
      icon,
      run: () => {
        navigate(path);
        onClose();
      },
    });

    const commands: Command[] = ([
      go(
        '/',
        t('Home', 'Inicio'),
        'home',
        'overview tickets focus calendar resumen tickets calendario',
      ),
      go(
        '/orca',
        t('Orca', 'Orca'),
        'orca',
        'agents orca codex copilot opencode sesiones agentes workspaces proyectos',
      ),
      go(
        '/tasks',
        t('Tasks & Dashboards', 'Tareas y tableros'),
        'check',
        'boards workspace blocks tableros bloques',
      ),
      go(
        '/automations',
        t('Automations', 'Automatizaciones'),
        'clock',
        'schedules cron jobs tareas programadas automatizaciones',
      ),
      go(
        '/github',
        t('Git · PRs & Actions', 'Git · PRs y Actions'),
        'git',
        'pull requests review ci revisiones',
      ),
      go(
        '/jira',
        t('Jira Issues', 'Issues de Jira'),
        'jira',
        'sprint backlog assigned sprint asignados',
      ),
      go(
        '/services',
        t('Service Catalog', 'Catálogo de servicios'),
        'catalog',
        'repos runbooks links enlaces',
      ),
      go(
        '/docker',
        t('Docker Containers', 'Contenedores Docker'),
        'docker',
        'compose images volumes imágenes volúmenes',
      ),
      go(
        '/kubernetes',
        t('Kubernetes Cluster', 'Clúster de Kubernetes'),
        'kubernetes',
        'pods deployments tunnels k8s pods despliegues túneles',
      ),
      go(
        '/aws',
        t('AWS Cloud', 'AWS Cloud'),
        'aws',
        'ec2 lambda s3 cloudwatch',
      ),
      go(
        '/sql',
        t('SQL Workbench', 'Banco de trabajo SQL'),
        'database',
        'postgres mysql sqlite query consulta',
      ),
      go(
        '/redis',
        t('Redis Inspector', 'Inspector de Redis'),
        'redis',
        'cache keys ttl console claves consola',
      ),
      go(
        '/http',
        t('HTTP Client', 'Cliente HTTP'),
        'http',
        'rest api curl environments entornos',
      ),
    ] as Command[]).filter(
      (command) =>
        (settingsReady && tasksEnabled) || command.id !== 'nav-/tasks',
    );

    if (onToggleAgentsSidebar) {
      commands.push({
        id: 'action-agents-sidebar',
        category: 'Workspace & Theme',
        label: t(
          'Toggle Orca agents & chats',
          'Mostrar u ocultar agentes y chats de Orca',
        ),
        hint: agentsSidebarOpen ? t('Visible', 'Visible') : t('Hidden', 'Oculto'),
        shortcut: `${MOD_SYMBOL}I`,
        searchText:
          'orca agents chats sessions sidebar panel agentes chats sesiones barra lateral',
        icon: 'orca',
        run: () => {
          onClose();
          onToggleAgentsSidebar();
        },
      });
    }

    if (onToggleChat) {
      commands.push({
        id: 'action-opencode',
        category: 'Workspace & Theme',
        label: t('Toggle OpenCode AI Assistant', 'Mostrar u ocultar el asistente OpenCode AI'),
        hint: t('AI Chat', 'Chat AI'),
        searchText: 'opencode ai chat assistant ask prompt asistente preguntar',
        icon: 'sparkles',
        run: () => {
          onClose();
          onToggleChat();
        },
      });
    }

    if (onToggleSidebar) {
      commands.push({
        id: 'action-sidebar',
        category: 'Workspace & Theme',
        label: t('Toggle Sidebar Collapse', 'Contraer o expandir la barra lateral'),
        hint: t('Layout', 'Diseño'),
        shortcut: `${MOD_SYMBOL}B`,
        searchText: 'toggle sidebar collapse expand navigation layout barra lateral contraer expandir',
        icon: 'sidebar',
        run: () => {
          onToggleSidebar();
          onClose();
        },
      });
    }

    commands.push({
      id: 'action-notifications',
      category: 'Workspace & Theme',
      label: t('Open notifications', 'Abrir notificaciones'),
      hint:
        unreadCount > 0
          ? t('{count} unread', '{count} sin leer', { count: unreadCount })
          : t('Inbox', 'Bandeja'),
      searchText: 'notifications alerts inbox notificaciones alertas bandeja',
      icon: 'bell',
      run: () => {
        onClose();
        setNotificationsOpen(true);
      },
    });

    if (onOpenShortcuts) {
      commands.push({
        id: 'action-shortcuts',
        category: 'Workspace & Theme',
        label: t('Keyboard Shortcuts Reference', 'Referencia de atajos de teclado'),
        hint: t('Help', 'Ayuda'),
        shortcut: '?',
        searchText: 'keyboard shortcuts hotkeys help cheatsheet atajos teclado ayuda',
        icon: 'keyboard',
        run: () => {
          onClose();
          onOpenShortcuts();
        },
      });
    }

    for (const profile of profiles) {
      if (profile.id === activeProfileId) continue;
      commands.push({
        id: `profile-${profile.id}`,
        category: 'Workspace & Theme',
        label: t('Switch profile to {name}', 'Cambiar el perfil a {name}', {
          name: profile.name,
        }),
        subtitle: profile.isWork ? t('Work', 'Trabajo') : t('Personal', 'Personal'),
        hint: t('Profile', 'Perfil'),
        searchText: `switch profile cambiar perfil ${profile.name} ${
          profile.isWork ? 'trabajo work' : 'personal'
        }`.toLowerCase(),
        icon: profile.isWork ? 'briefcase' : 'user',
        run: () => {
          onClose();
          activateProfile(profile.id);
        },
      });
    }

    commands.push(
      {
        id: 'theme-dark',
        category: 'Workspace & Theme',
        label: t('Use Dark Theme', 'Usar tema oscuro'),
        hint: mode === 'dark' ? t('Current', 'Actual') : t('Theme', 'Tema'),
        searchText: 'use dark theme appearance carbon night tema oscuro',
        icon: 'moon',
        run: () => {
          setMode('dark');
          onClose();
        },
      },
      {
        id: 'theme-light',
        category: 'Workspace & Theme',
        label: t('Use Light Theme', 'Usar tema claro'),
        hint: mode === 'light' ? t('Current', 'Actual') : t('Theme', 'Tema'),
        searchText: 'use light theme appearance alabaster day tema claro',
        icon: 'sun',
        run: () => {
          setMode('light');
          onClose();
        },
      },
      {
        id: 'reload',
        category: 'Workspace & Theme',
        label: t('Reload Dashboard', 'Recargar el dashboard'),
        hint: t('Action', 'Acción'),
        searchText: 'reload refresh dashboard action recargar actualizar',
        icon: 'refresh',
        run: () => window.location.reload(),
      },
    );

    commands.push(
      go(
        '/settings',
        t('Settings & Connections', 'Configuración y conexiones'),
        'settings',
        'profiles tokens prompts perfiles',
        'Settings',
      ),
    );

    return commands;
  }, [
    navigate,
    onClose,
    setMode,
    mode,
    onToggleChat,
    onToggleAgentsSidebar,
    agentsSidebarOpen,
    onToggleSidebar,
    onOpenShortcuts,
    profiles,
    t,
    tasksEnabled,
    settingsReady,
    unreadCount,
    setNotificationsOpen,
  ]);

  const dynamicCommands = useMemo<Command[]>(() => {
    const list: Command[] = [];

    if (settingsReady && tasksEnabled) {
    for (const task of tasks) {
      const assoc = [...task.jiraTickets, ...task.prs].join(' · ');
      list.push({
        id: `task-${task.id}`,
        category: 'Tasks',
        label: task.title,
        subtitle: assoc || undefined,
        hint: t('Task', 'Tarea'),
        trackRecent: true,
        searchText: `${task.title} ${task.jiraTickets.join(' ')} ${task.prs.join(' ')} task dashboard tarea tablero`.toLowerCase(),
        icon: 'check',
        run: () => {
          try {
            sessionStorage.setItem(profileStorageKey('xj-tasks-selected'), String(task.id));
          } catch {
            // ignore
          }
          navigate('/tasks');
          onClose();
        },
      });
    }
    }

    for (const agent of agents) {
      const label = agent.title || agent.workspace || agent.repo || agent.agent;
      const subtitle = [agent.agent, agent.repo, agent.workspace]
        .filter(Boolean)
        .join(' · ');
      list.push({
        id: `agent-${agent.id}`,
        category: 'Orca',
        label,
        subtitle: subtitle || undefined,
        hint: t('Agent', 'Agente'),
        trackRecent: true,
        searchText: `${label} ${agent.agent} ${agent.repo} ${agent.workspace} ${
          agent.lastMessage ?? ''
        } agent agente orca`.toLowerCase(),
        icon: 'orca',
        run: () => {
          navigate(`/orca?id=${encodeURIComponent(agent.id)}`);
          onClose();
        },
      });
    }

    const cachedHome = open ? readCachedHome() : null;
    for (const issue of cachedHome?.overview?.assigned ?? []) {
      list.push({
        id: `jira-issue-${issue.key}`,
        category: 'Tickets & PRs',
        label: `${issue.key} · ${issue.summary}`,
        subtitle: `${issue.status} · ${issue.priority}`,
        hint: 'Jira',
        trackRecent: true,
        searchText: `${issue.key} ${issue.summary} ${issue.status} jira ticket issue ticket`.toLowerCase(),
        icon: 'jira',
        run: () => {
          navigate('/jira');
          onClose();
        },
      });
    }

    for (const pr of cachedHome?.analysis?.pullRequests ?? []) {
      const label = pullRequestLabel(pr.repo, pr.number);
      list.push({
        id: `pr-${pr.repo}-${pr.number}`,
        category: 'Tickets & PRs',
        label: `${label} · ${pr.title}`,
        subtitle: pr.repo,
        hint: t('PR Review', 'Revisión de PR'),
        trackRecent: true,
        searchText: `${label} ${pr.title} ${pr.repo} pr pull request review github`.toLowerCase(),
        icon: 'git',
        run: () => {
          storeReview({
            id: `${pr.repo}#${pr.number}`,
            number: pr.number,
            title: pr.title,
            url: pr.url,
            repo: pr.repo,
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
          onClose();
        },
      });
    }

    if (!index) return list;

    for (const service of index.services) {
      const subtitle =
        [service.owner, ...service.tags].filter(Boolean).join(' · ') || service.description;
      list.push({
        id: `service-${service.id}`,
        category: 'Services',
        label: service.name,
        subtitle: subtitle || undefined,
        hint: t('Service', 'Servicio'),
        trackRecent: true,
        searchText: [
          service.name,
          service.description,
          service.owner,
          service.localPath,
          ...service.tags,
          'service catalog',
        ]
          .join(' ')
          .toLowerCase(),
        icon: 'catalog',
        run: () => {
          navigate(`/services?id=${service.id}`);
          onClose();
        },
      });
    }

    for (const req of index.httpRequests) {
      list.push({
        id: `http-${req.id}`,
        category: 'Data & APIs',
        label: `${req.method} ${req.name}`,
        subtitle: req.url,
        hint: 'HTTP',
        trackRecent: true,
        searchText: `${req.method} ${req.name} ${req.url} http request`.toLowerCase(),
        icon: 'http',
        run: () => {
          navigate(`/http?request=${req.id}`);
          onClose();
        },
      });
    }

    for (const item of index.sqlQueries) {
      list.push({
        id: `sql-query-${item.id}`,
        category: 'Data & APIs',
        label: item.name,
        hint: t('SQL Query', 'Consulta SQL'),
        trackRecent: true,
        searchText: `${item.name} sql query`.toLowerCase(),
        icon: 'database',
        run: () => {
          navigate(`/sql?query=${item.id}`);
          onClose();
        },
      });
    }

    for (const conn of index.sqlConnections) {
      list.push({
        id: `sql-conn-${conn.id}`,
        category: 'Data & APIs',
        label: conn.name,
        subtitle: conn.driver,
        hint: t('SQL DB', 'Base SQL'),
        trackRecent: true,
        searchText: `${conn.name} ${conn.driver} sql connection database`.toLowerCase(),
        icon: 'database',
        run: () => {
          navigate(`/sql?connection=${conn.id}`);
          onClose();
        },
      });
    }

    for (const conn of index.redisConnections) {
      list.push({
        id: `redis-conn-${conn.id}`,
        category: 'Data & APIs',
        label: conn.name,
        subtitle: `${conn.host}:${conn.port}/db${conn.db}`,
        hint: 'Redis',
        trackRecent: true,
        searchText: `${conn.name} ${conn.host} redis cache`.toLowerCase(),
        icon: 'redis',
        run: () => {
          navigate(`/redis?connection=${conn.id}`);
          onClose();
        },
      });
    }

    return list;
  }, [index, tasks, agents, open, navigate, onClose, t, settingsReady, tasksEnabled]);

  const allCommands = useMemo(
    () => [...dynamicCommands, ...staticCommands],
    [dynamicCommands, staticCommands],
  );

  const normalized = query.trim().toLowerCase();
  const filtered = useMemo<Command[]>(() => {
    if (!normalized) {
      const byId = new Map(allCommands.map((cmd) => [cmd.id, cmd] as const));
      const recents: Command[] = recentIds
        .map((id) => byId.get(id))
        .filter((cmd): cmd is Command => Boolean(cmd))
        .map((cmd) => ({ ...cmd, category: 'Recent' }));
      const recentSet = new Set(recents.map((cmd) => cmd.id));
      const rest = [
        ...staticCommands.filter((cmd) => !recentSet.has(cmd.id)),
        ...dynamicCommands.filter((cmd) => !recentSet.has(cmd.id)).slice(0, 14),
      ];
      return [...recents, ...rest];
    }

    const tokens = normalized.split(/\s+/).filter(Boolean);
    const matches = (cmd: Command) => tokens.every((token) => cmd.searchText.includes(token));
    const matched = allCommands.filter(matches);
    const nonOrca = matched.filter((cmd) => cmd.category !== 'Orca');
    const orca = matched.filter((cmd) => cmd.category === 'Orca');
    const limit = 45;
    if (orca.length === 0) return nonOrca.slice(0, limit);
    const nonOrcaLimit = Math.max(0, limit - Math.min(orca.length, limit));
    return [...nonOrca.slice(0, nonOrcaLimit), ...orca.slice(0, limit)].slice(
      0,
      limit,
    );
  }, [allCommands, staticCommands, dynamicCommands, normalized, recentIds]);

  useEffect(() => {
    if (!open) return;
    previousFocus.current = document.activeElement as HTMLElement | null;
    setQuery('');
    setActive(0);
    const timer = setTimeout(() => inputRef.current?.focus(), 0);
    return () => {
      clearTimeout(timer);
      previousFocus.current?.focus();
    };
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [normalized]);

  useEffect(() => {
    if (!open) return;
    itemRefs.current[active]?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const move = (delta: number) => {
    if (filtered.length === 0) return;
    setActive((current) => (current + delta + filtered.length) % filtered.length);
  };

  const executeCommand = (command: Command) => {
    if (command.trackRecent) {
      recordRecentId(command.id);
    }
    command.run();
  };

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label={t('Command palette', 'Paleta de comandos')}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="palette-input-row">
          <Icon name="search" className="palette-search-icon" width={16} height={16} />
          <input
            ref={inputRef}
            className="palette-input"
            placeholder={t(
              'Jump to section, task, ticket, PR, service, SQL query, HTTP request…',
              'Ir a una sección, tarea, ticket, PR, servicio, consulta SQL o request HTTP…',
            )}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                move(1);
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                move(-1);
              } else if (event.key === 'Enter') {
                event.preventDefault();
                const target = filtered[active];
                if (target) executeCommand(target);
              }
            }}
          />
          {query && (
            <button
              type="button"
              className="palette-clear-btn"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label={t('Clear search', 'Limpiar búsqueda')}
            >
              <Icon name="x" width={12} height={12} />
            </button>
          )}
          <kbd className="palette-kbd">Esc</kbd>
        </div>

        <div className="palette-list" role="listbox">
          {filtered.map((command, indexItem) => {
            const prevCategory = indexItem > 0 ? filtered[indexItem - 1]?.category : null;
            const showCategory = command.category !== prevCategory;
            return (
              <Fragment key={`${command.category}-${command.id}`}>
                {showCategory && (
                  <div className="palette-group-heading" role="presentation">
                    {t(command.category, CATEGORY_ES[command.category])}
                  </div>
                )}
                <button
                  ref={(el) => {
                    itemRefs.current[indexItem] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={indexItem === active}
                  className={`palette-item${indexItem === active ? ' is-active' : ''}`}
                  onMouseEnter={() => setActive(indexItem)}
                  onClick={() => executeCommand(command)}
                >
                  <span className="palette-item-icon">
                    <Icon name={command.icon} width={15} height={15} />
                  </span>
                  <span className="palette-item-text">
                    <span className="palette-item-label">{command.label}</span>
                    {command.subtitle && (
                      <span className="palette-item-subtitle">{command.subtitle}</span>
                    )}
                  </span>
                  <span className="palette-item-right">
                    {command.shortcut ? (
                      <kbd className="palette-item-shortcut">{command.shortcut}</kbd>
                    ) : (
                      <span className="palette-item-hint">{command.hint}</span>
                    )}
                  </span>
                </button>
              </Fragment>
            );
          })}
          {filtered.length === 0 && (
            <div className="palette-empty">
              <strong>
                {t('No matches for “{query}”', 'Sin resultados para “{query}”', {
                  query: query.trim(),
                })}
              </strong>
              <span>
                {t(
                  'Try searching by ticket key, repo, service, SQL connection, or section name.',
                  'Probá buscar por key de ticket, repo, servicio, conexión SQL o nombre de sección.',
                )}
              </span>
            </div>
          )}
        </div>

        <div className="palette-footer">
          <span>
            <kbd className="palette-kbd">↑</kbd> <kbd className="palette-kbd">↓</kbd>{' '}
            {t('navigate', 'navegar')}
          </span>
          <span>
            <kbd className="palette-kbd">↵</kbd> {t('open', 'abrir')}
          </span>
          <span>
            <kbd className="palette-kbd">Esc</kbd> {t('close', 'cerrar')}
          </span>
          <span className="palette-footer-count">
            {t('{count} commands', '{count} comandos', { count: filtered.length })}
          </span>
        </div>
      </div>
    </div>
  );
}
