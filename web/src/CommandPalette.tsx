import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon, type IconName } from './icons';
import { api, type GlobalSearchIndex } from './lib/api';
import { useTheme } from './theme';

type Command = {
  id: string;
  label: string;
  subtitle?: string;
  hint: string;
  searchText: string;
  icon: IconName;
  run: () => void;
};

export default function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const { mode, setMode } = useTheme();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [index, setIndex] = useState<GlobalSearchIndex | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    api
      .search()
      .then((data) => {
        if (alive) setIndex(data);
      })
      .catch(() => {
        // fallback to static commands if backend is unreachable
      });
    return () => {
      alive = false;
    };
  }, [open]);

  const staticCommands = useMemo<Command[]>(() => {
    const go = (path: string, label: string, icon: IconName, hint = 'Go to'): Command => ({
      id: `nav-${path}`,
      label,
      hint,
      searchText: `${label} ${hint} ${path}`.toLowerCase(),
      icon,
      run: () => {
        navigate(path);
        onClose();
      },
    });

    return [
      go('/', 'Go to Overview', 'home'),
      go('/terminal', 'Go to Terminal', 'terminal', 'Ctrl+`'),
      go('/docker', 'Go to Docker', 'docker'),
      go('/github', 'Go to GitHub', 'github'),
      go('/jira', 'Go to Jira', 'jira'),
      go('/kubernetes', 'Go to Kubernetes', 'kubernetes'),
      go('/aws', 'Go to AWS', 'aws'),
      go('/sql', 'Go to SQL', 'database'),
      go('/redis', 'Go to Redis', 'redis'),
      go('/http', 'Go to HTTP', 'http'),
      go('/services', 'Go to Service Catalog', 'catalog'),
      go('/scratchpad', 'Go to Scratchpad', 'note'),
      go('/tasks', 'Go to Tareas', 'check'),
      go('/settings', 'Go to Settings', 'settings'),
      {
        id: 'theme-system',
        label: 'Use system theme',
        hint: mode === 'system' ? 'Theme · current' : 'Theme',
        searchText: 'use system theme appearance',
        icon: 'system',
        run: () => {
          setMode('system');
          onClose();
        },
      },
      {
        id: 'theme-light',
        label: 'Use light theme',
        hint: mode === 'light' ? 'Theme · current' : 'Theme',
        searchText: 'use light theme appearance',
        icon: 'sun',
        run: () => {
          setMode('light');
          onClose();
        },
      },
      {
        id: 'theme-dark',
        label: 'Use dark theme',
        hint: mode === 'dark' ? 'Theme · current' : 'Theme',
        searchText: 'use dark theme appearance',
        icon: 'moon',
        run: () => {
          setMode('dark');
          onClose();
        },
      },
      {
        id: 'reload',
        label: 'Reload dashboard',
        hint: 'Action',
        searchText: 'reload refresh dashboard action',
        icon: 'system',
        run: () => window.location.reload(),
      },
    ];
  }, [navigate, onClose, setMode, mode]);

  const dynamicCommands = useMemo<Command[]>(() => {
    if (!index) return [];
    const list: Command[] = [];

    for (const service of index.services) {
      const subtitle = [service.owner, ...service.tags].filter(Boolean).join(' · ') || service.description;
      list.push({
        id: `service-${service.id}`,
        label: service.name,
        subtitle: subtitle || undefined,
        hint: 'Service',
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
        label: `${req.method} ${req.name}`,
        subtitle: req.url,
        hint: 'HTTP',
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
        label: item.name,
        hint: 'SQL Query',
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
        label: conn.name,
        subtitle: conn.driver,
        hint: 'SQL DB',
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
        label: conn.name,
        subtitle: `${conn.host}:${conn.port}/db${conn.db}`,
        hint: 'Redis',
        searchText: `${conn.name} ${conn.host} redis cache`.toLowerCase(),
        icon: 'redis',
        run: () => {
          navigate(`/redis?connection=${conn.id}`);
          onClose();
        },
      });
    }

    for (const note of index.notes) {
      const title = note.title.trim() || 'Untitled note';
      list.push({
        id: `note-${note.id}`,
        label: title,
        subtitle: note.preview || note.language,
        hint: 'Scratchpad',
        searchText: `${title} ${note.preview} ${note.language} scratchpad note`.toLowerCase(),
        icon: 'note',
        run: () => {
          navigate(`/scratchpad?note=${note.id}`);
          onClose();
        },
      });
    }

    return list;
  }, [index, navigate, onClose]);

  const normalized = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!normalized) {
      return [...staticCommands, ...dynamicCommands.slice(0, 12)];
    }
    const tokens = normalized.split(/\s+/).filter(Boolean);
    const matches = (cmd: Command) =>
      tokens.every((token) => cmd.searchText.includes(token));

    const staticMatches = staticCommands.filter(matches);
    const dynamicMatches = dynamicCommands.filter(matches);
    return [...dynamicMatches, ...staticMatches].slice(0, 40);
  }, [staticCommands, dynamicCommands, normalized]);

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
            placeholder="Search sections, services, notes, HTTP requests, SQL queries, Redis…"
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
                filtered[active]?.run();
              }
            }}
          />
          <kbd className="palette-kbd">Esc</kbd>
        </div>

        <div className="palette-list" role="listbox">
          {filtered.map((command, indexItem) => (
            <button
              key={command.id}
              ref={(el) => {
                itemRefs.current[indexItem] = el;
              }}
              type="button"
              role="option"
              aria-selected={indexItem === active}
              className={`palette-item${indexItem === active ? ' is-active' : ''}`}
              onMouseEnter={() => setActive(indexItem)}
              onClick={() => command.run()}
            >
              <span className="palette-item-icon">
                <Icon name={command.icon} width={16} height={16} />
              </span>
              <span className="palette-item-text">
                <span className="palette-item-label">{command.label}</span>
                {command.subtitle && (
                  <span className="palette-item-subtitle">{command.subtitle}</span>
                )}
              </span>
              <span className="palette-item-hint">{command.hint}</span>
            </button>
          ))}
          {filtered.length === 0 && (
            <p className="palette-empty">No results found for “{query.trim()}”.</p>
          )}
        </div>

        <div className="palette-footer">
          <span>↑↓ navigate</span>
          <span>Enter open</span>
          <span>Esc close</span>
        </div>
      </div>
    </div>
  );
}
