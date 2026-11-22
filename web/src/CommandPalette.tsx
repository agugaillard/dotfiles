import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon, type IconName } from './icons';
import { useTheme } from './theme';

type Command = {
  id: string;
  label: string;
  hint: string;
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
  const inputRef = useRef<HTMLInputElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);

  const commands = useMemo<Command[]>(() => {
    const go = (path: string, label: string, icon: IconName): Command => ({
      id: `nav-${path}`,
      label,
      hint: 'Ir a',
      icon,
      run: () => {
        navigate(path);
        onClose();
      },
    });

    return [
      go('/', 'Ir a Resumen', 'home'),
      { ...go('/terminal', 'Ir a Terminal', 'terminal'), hint: 'Ctrl+`' },
      go('/github', 'Ir a GitHub', 'github'),
      go('/jira', 'Ir a Jira', 'jira'),
      go('/kubernetes', 'Ir a Kubernetes', 'kubernetes'),
      go('/aws', 'Ir a AWS', 'aws'),
      go('/sql', 'Ir a SQL', 'database'),
      go('/http', 'Ir a HTTP', 'http'),
      go('/scratchpad', 'Ir a Scratchpad', 'note'),
      go('/settings', 'Ir a Ajustes', 'settings'),
      {
        id: 'theme-system',
        label: 'Usar tema del sistema',
        hint: mode === 'system' ? 'Tema · actual' : 'Tema',
        icon: 'system',
        run: () => {
          setMode('system');
          onClose();
        },
      },
      {
        id: 'theme-light',
        label: 'Usar tema claro',
        hint: mode === 'light' ? 'Tema · actual' : 'Tema',
        icon: 'sun',
        run: () => {
          setMode('light');
          onClose();
        },
      },
      {
        id: 'theme-dark',
        label: 'Usar tema oscuro',
        hint: mode === 'dark' ? 'Tema · actual' : 'Tema',
        icon: 'moon',
        run: () => {
          setMode('dark');
          onClose();
        },
      },
      {
        id: 'reload',
        label: 'Recargar dashboard',
        hint: 'Acción',
        icon: 'system',
        run: () => window.location.reload(),
      },
    ];
  }, [navigate, onClose, setMode, mode]);

  const normalized = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      commands.filter((command) =>
        `${command.label} ${command.hint}`.toLowerCase().includes(normalized),
      ),
    [commands, normalized],
  );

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
        aria-label="Paleta de comandos"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="palette-input-row">
          <Icon name="search" className="palette-search-icon" width={16} height={16} />
          <input
            ref={inputRef}
            className="palette-input"
            placeholder="Buscar comandos…"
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
          {filtered.map((command, index) => (
            <button
              key={command.id}
              type="button"
              role="option"
              aria-selected={index === active}
              className={`palette-item${index === active ? ' is-active' : ''}`}
              onMouseEnter={() => setActive(index)}
              onClick={() => command.run()}
            >
              <span className="palette-item-icon">
                <Icon name={command.icon} width={16} height={16} />
              </span>
              <span className="palette-item-label">{command.label}</span>
              <span className="palette-item-hint">{command.hint}</span>
            </button>
          ))}
          {filtered.length === 0 && (
            <p className="palette-empty">No hay comandos para “{query.trim()}”.</p>
          )}
        </div>

        <div className="palette-footer">
          <span>↑↓ navegar</span>
          <span>Enter abrir</span>
          <span>Esc cerrar</span>
        </div>
      </div>
    </div>
  );
}
