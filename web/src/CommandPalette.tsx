import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MOD_SYMBOL } from './App';
import { Icon, type IconName } from './icons';
import {
  api,
  pullRequestLabel,
  type GlobalSearchIndex,
  type HomeAnalysis,
  type JiraOverview,
  type SettingsProfile,
  type Task,
} from './lib/api';
import { activateProfile, activeProfileId, profileStorageKey } from './lib/profile';
import { storeReview } from './pages/Github';
import { useTheme } from './theme';

type CommandCategory =
  | 'Recent'
  | 'Tasks'
  | 'Tickets & PRs'
  | 'Services'
  | 'Data & APIs'
  | 'Navigation'
  | 'Workspace & Theme';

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
  onOpenShortcuts,
  profiles = [],
}: {
  open: boolean;
  onClose: () => void;
  onToggleSidebar?: () => void;
  onToggleChat?: () => void;
  onOpenShortcuts?: () => void;
  profiles?: SettingsProfile[];
}) {
  const navigate = useNavigate();
  const { mode, setMode } = useTheme();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [index, setIndex] = useState<GlobalSearchIndex | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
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
    return () => {
      alive = false;
    };
  }, [open]);

  const staticCommands = useMemo<Command[]>(() => {
    const go = (
      path: string,
      label: string,
      icon: IconName,
      shortcut?: string,
      keywords = '',
    ): Command => ({
      id: `nav-${path}`,
      category: 'Navigation',
      label,
      hint: 'Section',
      shortcut,
      trackRecent: true,
      searchText: `${label} ${path} ${keywords} go to navigate`.toLowerCase(),
      icon,
      run: () => {
        navigate(path);
        onClose();
      },
    });

    const commands: Command[] = [
      go('/', 'Home', 'home', '⌥1', 'overview tickets focus calendar'),
      go('/tasks', 'Tasks & Dashboards', 'check', '⌥2', 'boards workspace blocks'),
      go('/github', 'Git · PRs & Actions', 'git', '⌥3', 'pull requests review ci'),
      go('/jira', 'Jira Issues', 'jira', '⌥4', 'sprint backlog assigned'),
      go('/services', 'Service Catalog', 'catalog', '⌥5', 'repos runbooks links'),
      go('/docker', 'Docker Containers', 'docker', '⌥6', 'compose images volumes'),
      go('/kubernetes', 'Kubernetes Cluster', 'kubernetes', '⌥7', 'pods deployments tunnels k8s'),
      go('/aws', 'AWS Cloud', 'aws', '⌥8', 'ec2 lambda s3 cloudwatch'),
      go('/sql', 'SQL Workbench', 'database', '⌥9', 'postgres mysql sqlite query'),
      go('/redis', 'Redis Inspector', 'redis', undefined, 'cache keys ttl console'),
      go('/http', 'HTTP Client', 'http', undefined, 'rest api curl environments'),
      go('/settings', 'Settings & Connections', 'settings', undefined, 'profiles tokens prompts'),
    ];

    if (onToggleChat) {
      commands.push({
        id: 'action-opencode',
        category: 'Workspace & Theme',
        label: 'Toggle OpenCode AI Assistant',
        hint: 'AI Chat',
        shortcut: `${MOD_SYMBOL}I`,
        searchText: 'opencode ai chat assistant ask prompt',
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
        label: 'Toggle Sidebar Collapse',
        hint: 'Layout',
        shortcut: `${MOD_SYMBOL}B`,
        searchText: 'toggle sidebar collapse expand navigation layout',
        icon: 'sidebar',
        run: () => {
          onToggleSidebar();
          onClose();
        },
      });
    }

    if (onOpenShortcuts) {
      commands.push({
        id: 'action-shortcuts',
        category: 'Workspace & Theme',
        label: 'Keyboard Shortcuts Reference',
        hint: 'Help',
        shortcut: '?',
        searchText: 'keyboard shortcuts hotkeys help cheatsheet',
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
        label: `Switch profile to ${profile.name}`,
        subtitle: profile.isWork ? 'Trabajo' : 'Personal',
        hint: 'Profile',
        searchText: `switch profile ${profile.name} ${profile.isWork ? 'trabajo work' : 'personal'}`.toLowerCase(),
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
        label: 'Use Dark Theme',
        hint: mode === 'dark' ? 'Current' : 'Theme',
        searchText: 'use dark theme appearance carbon night',
        icon: 'moon',
        run: () => {
          setMode('dark');
          onClose();
        },
      },
      {
        id: 'theme-light',
        category: 'Workspace & Theme',
        label: 'Use Light Theme',
        hint: mode === 'light' ? 'Current' : 'Theme',
        searchText: 'use light theme appearance alabaster day',
        icon: 'sun',
        run: () => {
          setMode('light');
          onClose();
        },
      },
      {
        id: 'theme-system',
        category: 'Workspace & Theme',
        label: 'Use System Theme',
        hint: mode === 'system' ? 'Current' : 'Theme',
        searchText: 'use system theme appearance auto os',
        icon: 'system',
        run: () => {
          setMode('system');
          onClose();
        },
      },
      {
        id: 'reload',
        category: 'Workspace & Theme',
        label: 'Reload Dashboard',
        hint: 'Action',
        searchText: 'reload refresh dashboard action',
        icon: 'refresh',
        run: () => window.location.reload(),
      },
    );

    return commands;
  }, [navigate, onClose, setMode, mode, onToggleChat, onToggleSidebar, onOpenShortcuts, profiles]);

  const dynamicCommands = useMemo<Command[]>(() => {
    const list: Command[] = [];

    for (const task of tasks) {
      const assoc = [...task.jiraTickets, ...task.prs].join(' · ');
      list.push({
        id: `task-${task.id}`,
        category: 'Tasks',
        label: task.title,
        subtitle: assoc || undefined,
        hint: 'Task',
        trackRecent: true,
        searchText: `${task.title} ${task.jiraTickets.join(' ')} ${task.prs.join(' ')} task dashboard`.toLowerCase(),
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

    const cachedHome = open ? readCachedHome() : null;
    for (const issue of cachedHome?.overview?.assigned ?? []) {
      list.push({
        id: `jira-issue-${issue.key}`,
        category: 'Tickets & PRs',
        label: `${issue.key} · ${issue.summary}`,
        subtitle: `${issue.status} · ${issue.priority}`,
        hint: 'Jira',
        trackRecent: true,
        searchText: `${issue.key} ${issue.summary} ${issue.status} jira ticket issue`.toLowerCase(),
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
        hint: 'PR Review',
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
        hint: 'Service',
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
        hint: 'SQL Query',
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
        hint: 'SQL DB',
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
  }, [index, tasks, open, navigate, onClose]);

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
    return allCommands.filter(matches).slice(0, 45);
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
        aria-label="Command palette"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="palette-input-row">
          <Icon name="search" className="palette-search-icon" width={16} height={16} />
          <input
            ref={inputRef}
            className="palette-input"
            placeholder="Jump to section, task, ticket, PR, service, SQL query, HTTP request…"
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
              aria-label="Clear search"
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
                    {command.category}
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
              <strong>No matches for “{query.trim()}”</strong>
              <span>Try searching by ticket key, repo, service, SQL connection, or section name.</span>
            </div>
          )}
        </div>

        <div className="palette-footer">
          <span>
            <kbd className="palette-kbd">↑</kbd> <kbd className="palette-kbd">↓</kbd> navigate
          </span>
          <span>
            <kbd className="palette-kbd">↵</kbd> open
          </span>
          <span>
            <kbd className="palette-kbd">Esc</kbd> close
          </span>
          <span className="palette-footer-count">{filtered.length} commands</span>
        </div>
      </div>
    </div>
  );
}
