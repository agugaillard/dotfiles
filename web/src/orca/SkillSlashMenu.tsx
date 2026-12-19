import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Icon } from '../icons';
import { api, type SkillSummary } from '../lib/api';
import { useI18n } from '../lib/i18n';

type SkillSlashToken = {
  start: number;
  end: number;
  query: string;
};

const SKILL_SOURCE_LABELS: Record<string, string> = {
  agents: 'Agents',
  claude: 'Claude',
  codex: 'Codex',
  gemini: 'Gemini',
};

const SKILLS_STALE_MS = 15_000;

function findSlashToken(value: string, caret: number): SkillSlashToken | null {
  const position = Math.max(0, Math.min(caret, value.length));
  const before = value.slice(0, position);
  const match = /(?:^|\s)\/([^\s/]*)$/.exec(before);
  if (!match) return null;
  const slash = before.lastIndexOf('/');
  if (slash < 0) return null;
  let end = position;
  while (end < value.length && !/\s/.test(value[end] ?? '')) end += 1;
  return { start: slash, end, query: match[1] ?? '' };
}

function skillScore(
  skill: SkillSummary,
  query: string,
  includeDetails = false,
): number | null {
  if (!query) return 1;
  const q = query.toLowerCase();
  const name = skill.name.toLowerCase();
  const slug = skill.slug.toLowerCase();
  if (name === q || slug === q) return 0;
  if (name.startsWith(q) || slug.startsWith(q)) return 1;
  if (name.includes(q) || slug.includes(q)) return 2;
  if (!includeDetails) return null;
  const haystack = [
    skill.description,
    skill.displayFilePath,
    SKILL_SOURCE_LABELS[skill.primarySource] ?? skill.primarySource,
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(q) ? 3 : null;
}

export function useSkillSlashAutocomplete({
  value,
  setValue,
  textareaRef,
}: {
  value: string;
  setValue: (value: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}): {
  menu: ReactNode;
  open: boolean;
  handleChange: (value: string, caret: number) => void;
  handleSelect: () => void;
  handleKeyDown: (event: ReactKeyboardEvent<HTMLTextAreaElement>) => boolean;
  close: () => void;
} {
  const { t } = useI18n();
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(true);
  const [skillsError, setSkillsError] = useState(false);
  const [token, setToken] = useState<SkillSlashToken | null>(null);
  const [dismissedSignature, setDismissedSignature] = useState<string | null>(
    null,
  );
  const [activeIndex, setActiveIndex] = useState(0);
  const fetchedAtRef = useRef(0);
  const inFlightRef = useRef(false);

  const loadSkills = useCallback(
    async (force = false) => {
      if (inFlightRef.current) return;
      if (!force && Date.now() - fetchedAtRef.current < SKILLS_STALE_MS) {
        return;
      }
      inFlightRef.current = true;
      setSkillsLoading(true);
      try {
        const result = await api.skills.list();
        setSkills(result.skills ?? []);
        setSkillsError(false);
      } catch {
        setSkillsError(true);
      } finally {
        fetchedAtRef.current = Date.now();
        inFlightRef.current = false;
        setSkillsLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadSkills(true);
  }, [loadSkills]);

  useEffect(() => {
    if (!token) return;
    const slice = value.slice(token.start, token.end);
    if (
      token.start >= value.length ||
      token.end > value.length ||
      value[token.start] !== '/' ||
      /\s/.test(slice)
    ) {
      setToken(null);
      setDismissedSignature(null);
    }
  }, [value, token]);

  const signature = token ? `${token.start}:${token.query}` : null;
  const open = Boolean(token && signature !== dismissedSignature);

  useEffect(() => {
    if (!open) return;
    void loadSkills(false);
  }, [open, loadSkills]);

  useEffect(() => {
    setActiveIndex(0);
  }, [signature, open]);

  const uniqueSkills = useMemo(() => {
    const seen = new Set<string>();
    return skills.filter((skill) => {
      const key = skill.slug.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [skills]);

  const items = useMemo(() => {
    if (!token) return [];
    const query = token.query.trim();
    const rank = (includeDetails: boolean) =>
      uniqueSkills
        .map((skill) => ({
          skill,
          score: skillScore(skill, query, includeDetails),
        }))
        .filter(
          (item): item is { skill: SkillSummary; score: number } =>
            item.score !== null,
        )
        .sort(
          (left, right) =>
            left.score - right.score ||
            left.skill.name.localeCompare(right.skill.name),
        )
        .map((item) => item.skill);
    const primary = rank(false);
    return primary.length > 0 || !query ? primary : rank(true);
  }, [uniqueSkills, token]);

  useEffect(() => {
    if (activeIndex < items.length) return;
    setActiveIndex(0);
  }, [activeIndex, items.length]);

  const clear = useCallback(() => {
    setToken(null);
    setDismissedSignature(null);
  }, []);

  const handleChange = useCallback((text: string, caret: number) => {
    const next = findSlashToken(text, caret);
    setToken(next);
    if (!next) {
      setDismissedSignature(null);
      return;
    }
    const nextSignature = `${next.start}:${next.query}`;
    setDismissedSignature((current) =>
      current === nextSignature ? current : null,
    );
  }, []);

  const handleSelect = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const next = findSlashToken(el.value, el.selectionStart);
    setToken(next);
    if (!next) {
      setDismissedSignature(null);
      return;
    }
    const nextSignature = `${next.start}:${next.query}`;
    setDismissedSignature((current) =>
      current === nextSignature ? current : null,
    );
  }, [textareaRef]);

  const chooseSkill = useCallback(
    (skill: SkillSummary) => {
      if (!token) return;
      const reference = t(
        'Use the "{name}" skill ({path}) and follow its instructions.',
        'Usá la skill "{name}" ({path}) y seguí sus instrucciones.',
        { name: skill.name, path: skill.displayFilePath },
      );
      const before = value.slice(0, token.start);
      const after = value.slice(token.end);
      const separator =
        after.length === 0 || !/^\s/.test(after) ? ' ' : '';
      const nextValue = `${before}${reference}${separator}${after}`;
      const cursor =
        before.length + reference.length + (separator ? 1 : 0);
      clear();
      setValue(nextValue);
      window.requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(cursor, cursor);
      });
    },
    [clear, setValue, t, textareaRef, token, value],
  );

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (!open || !token) return false;
      if (event.key === 'Escape') {
        event.preventDefault();
        setDismissedSignature(`${token.start}:${token.query}`);
        return true;
      }
      if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) {
        return false;
      }
      if (event.key === 'ArrowDown' && items.length > 0) {
        event.preventDefault();
        setActiveIndex((index) => (index + 1) % items.length);
        return true;
      }
      if (event.key === 'ArrowUp' && items.length > 0) {
        event.preventDefault();
        setActiveIndex(
          (index) => (index - 1 + items.length) % items.length,
        );
        return true;
      }
      if (
        (event.key === 'Enter' || event.key === 'Tab') &&
        items.length > 0
      ) {
        event.preventDefault();
        const chosen = items[activeIndex] ?? items[0];
        if (chosen) chooseSkill(chosen);
        return true;
      }
      return false;
    },
    [activeIndex, chooseSkill, items, open, token],
  );

  const menu = open ? (
    <div
      className="orca-skill-menu"
      role="listbox"
      aria-label={t('Skills', 'Skills')}
    >
      <div className="orca-skill-menu-head">
        <Icon name="sparkles" width={11} height={11} />
        <span>{t('Skills', 'Skills')}</span>
        {items.length > 0 && (
          <span className="orca-skill-menu-count">{items.length}</span>
        )}
        <span className="orca-skill-menu-keys">
          ↑↓ · ↵ {t('insert', 'insertar')} · esc
        </span>
      </div>
      <div className="orca-skill-menu-list">
        {items.length > 0 ? (
          items.map((skill, index) => (
            <button
              key={skill.id}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              className={`orca-skill-option${
                index === activeIndex ? ' is-active' : ''
              }`}
              title={skill.displayFilePath}
              onMouseEnter={() => setActiveIndex(index)}
              onMouseDown={(event) => event.preventDefault()}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => chooseSkill(skill)}
            >
              <span className="orca-skill-option-icon" aria-hidden="true">
                <Icon name="sparkles" width={12} height={12} />
              </span>
              <span className="orca-skill-option-main">
                <span className="orca-skill-option-title">
                  <span className="orca-skill-option-name">
                    {skill.name}
                  </span>
                  {skill.slug !== skill.name && (
                    <span className="orca-skill-option-slug">
                      /{skill.slug}
                    </span>
                  )}
                </span>
                <span className="orca-skill-option-desc">
                  {skill.description || skill.displayFilePath}
                </span>
              </span>
              <span className="orca-skill-option-source">
                {SKILL_SOURCE_LABELS[skill.primarySource] ??
                  skill.primarySource}
              </span>
            </button>
          ))
        ) : (
          <div className="orca-skill-menu-empty">
            {skillsLoading
              ? t('Loading skills…', 'Cargando skills…')
              : skillsError
                ? t(
                    'Could not load skills',
                    'No se pudieron cargar las skills',
                  )
                : t('No matching skills', 'Sin skills coincidentes')}
          </div>
        )}
      </div>
    </div>
  ) : null;

  return {
    menu,
    open,
    handleChange,
    handleSelect,
    handleKeyDown,
    close: clear,
  };
}
