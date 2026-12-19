import { useCallback, useEffect, useState } from 'react';
import { useI18n } from './i18n';

export type AgentsRailPosition = 'left' | 'right';

export const AGENTS_RAIL_POSITION_KEY = 'xj-agents-sidebar-position';
const AGENTS_RAIL_POSITION_EVENT = 'xj-agents-rail-position-changed';

export function readAgentsRailPosition(): AgentsRailPosition {
  try {
    return localStorage.getItem(AGENTS_RAIL_POSITION_KEY) === 'right' ? 'right' : 'left';
  } catch {
    return 'left';
  }
}

export function writeAgentsRailPosition(position: AgentsRailPosition): void {
  try {
    localStorage.setItem(AGENTS_RAIL_POSITION_KEY, position);
  } catch {
    // no localStorage
  }
  window.dispatchEvent(new CustomEvent<AgentsRailPosition>(AGENTS_RAIL_POSITION_EVENT, { detail: position }));
}

export function useAgentsRailPosition(): [AgentsRailPosition, (position: AgentsRailPosition) => void] {
  const [position, setPositionState] = useState<AgentsRailPosition>(readAgentsRailPosition);

  useEffect(() => {
    const onCustom = (event: Event) => {
      const next = (event as CustomEvent<AgentsRailPosition>).detail;
      if (next === 'left' || next === 'right') {
        setPositionState(next);
      } else {
        setPositionState(readAgentsRailPosition());
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === AGENTS_RAIL_POSITION_KEY) {
        setPositionState(readAgentsRailPosition());
      }
    };
    window.addEventListener(AGENTS_RAIL_POSITION_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(AGENTS_RAIL_POSITION_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setPosition = useCallback((next: AgentsRailPosition) => {
    setPositionState(next);
    writeAgentsRailPosition(next);
  }, []);

  return [position, setPosition];
}

function RailPositionIcon({ side }: { side: AgentsRailPosition }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="4" width="19" height="16" rx="2.5" />
      <path d="M7.5 4v16" />
      {side === 'left' ? (
        <>
          <rect x="7.5" y="4.5" width="5" height="15" fill="currentColor" fillOpacity="0.24" stroke="none" />
          <path d="M12.5 4v16" />
        </>
      ) : (
        <>
          <rect x="16.5" y="4.5" width="4.5" height="15" fill="currentColor" fillOpacity="0.24" stroke="none" />
          <path d="M16.5 4v16" />
        </>
      )}
    </svg>
  );
}

const POSITION_OPTIONS: Array<{
  value: AgentsRailPosition;
  label: [string, string];
  description: [string, string];
}> = [
  {
    value: 'left',
    label: ['Left', 'Izquierda'],
    description: ['Next to the main sidebar.', 'Al lado de la sidebar principal.'],
  },
  {
    value: 'right',
    label: ['Right', 'Derecha'],
    description: ['Docked on the right edge.', 'Fijado en el borde derecho.'],
  },
];

export function AgentsRailPositionPicker() {
  const [position, setPosition] = useAgentsRailPosition();
  const { t } = useI18n();

  return (
    <div
      className="theme-options is-two"
      role="radiogroup"
      aria-label={t('Agents & Notifications panel position', 'Posición del panel de Agentes y Notificaciones')}
    >
      {POSITION_OPTIONS.map((option) => {
        const selected = position === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            className={`theme-option${selected ? ' is-selected' : ''}`}
            onClick={() => setPosition(option.value)}
          >
            <span className="theme-option-icon">
              <RailPositionIcon side={option.value} />
            </span>
            <span className="theme-option-text">
              <strong>{t(option.label[0], option.label[1])}</strong>
              <small>{t(option.description[0], option.description[1])}</small>
            </span>
            <span className="theme-option-check" aria-hidden="true">
              {selected ? '✓' : ''}
            </span>
          </button>
        );
      })}
    </div>
  );
}
