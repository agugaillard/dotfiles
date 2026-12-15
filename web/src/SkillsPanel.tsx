import { useCallback, useEffect, useMemo, useState } from 'react';
import { EmptyState, Skeleton } from './components';
import { Icon } from './icons';
import {
  api,
  formatAge,
  type SkillDetail,
  type SkillRootInfo,
  type SkillSource,
  type SkillSummary,
} from './lib/api';
import { useI18n } from './lib/i18n';
import { MarkdownPreview } from './lib/markdown';
import { useUI } from './ui';

type Props = {
  skills: SkillSummary[];
  roots: SkillRootInfo[];
  loading: boolean;
  error: string | null;
  createOpen: boolean;
  onCloseCreate: () => void;
  onOpenCreate: () => void;
  onReload: () => Promise<void>;
  onUseInAutomation: (skill: SkillSummary) => void;
};

const SOURCE_LABELS: Record<SkillSource, string> = {
  agents: 'Agents',
  claude: 'Claude',
  codex: 'Codex',
  gemini: 'Gemini',
  opencode: 'OpenCode',
};

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
}

function formatIsoAge(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return formatAge(Math.max(0, Math.floor((Date.now() - ms) / 1000)));
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 10 ? `${kb.toFixed(1)} KB` : `${Math.round(kb)} KB`;
}

function uniqueSourceBadges(skill: SkillSummary): { source: SkillSource; isSymlink: boolean }[] {
  const map = new Map<SkillSource, boolean>();
  for (const ref of skill.sources) {
    const prev = map.get(ref.source);
    // If any entry for this source is a real dir, mark isSymlink=false
    if (prev === undefined) {
      map.set(ref.source, ref.isSymlink);
    } else if (!ref.isSymlink) {
      map.set(ref.source, false);
    }
  }
  return Array.from(map.entries()).map(([source, isSymlink]) => ({ source, isSymlink }));
}

const DEFAULT_NEW_CONTENT = `## When to use
Describe when an agent should activate this skill.

## Instructions
1. Step-by-step instructions for the agent.
2. Output format and constraints.
`;

export function SkillsPanel({
  skills,
  roots,
  loading,
  error,
  createOpen,
  onCloseCreate,
  onOpenCreate,
  onReload,
  onUseInAutomation,
}: Props) {
  const { t } = useI18n();
  const { toast, confirm } = useUI();

  const [sourceFilter, setSourceFilter] = useState<'all' | SkillSource>('all');
  const [originFilter, setOriginFilter] = useState<'app' | 'all'>('app');
  const [search, setSearch] = useState('');

  // Drawer state
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SkillDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [drawerMode, setDrawerMode] = useState<'preview' | 'edit'>('preview');
  const [editContent, setEditContent] = useState('');
  const [editSymlinks, setEditSymlinks] = useState<SkillSource[]>([]);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Create modal state
  const [newName, setNewName] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [newDescription, setNewDescription] = useState('');
  const [newSource, setNewSource] = useState<SkillSource>('agents');
  const [newSymlinks, setNewSymlinks] = useState<SkillSource[]>([]);
  const [newContent, setNewContent] = useState(DEFAULT_NEW_CONTENT);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const visibleRoots = useMemo(
    () => roots.filter((r) => r.exists || r.source === 'agents'),
    [roots],
  );

  const appCreatedCount = useMemo(
    () => skills.filter((skill) => skill.createdByApp).length,
    [skills],
  );

  const originSkills = useMemo(
    () => (originFilter === 'app' ? skills.filter((skill) => skill.createdByApp) : skills),
    [originFilter, skills],
  );

  const sourceCounts = useMemo(() => {
    const counts: Record<string, number> = { all: originSkills.length };
    for (const root of visibleRoots) counts[root.source] = 0;
    for (const skill of originSkills) {
      const seen = new Set<SkillSource>();
      for (const ref of skill.sources) {
        if (!seen.has(ref.source)) {
          seen.add(ref.source);
          counts[ref.source] = (counts[ref.source] ?? 0) + 1;
        }
      }
    }
    return counts;
  }, [originSkills, visibleRoots]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return originSkills.filter((skill) => {
      if (
        sourceFilter !== 'all' &&
        !skill.sources.some((ref) => ref.source === sourceFilter)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        skill.name.toLowerCase().includes(q) ||
        skill.slug.toLowerCase().includes(q) ||
        skill.description.toLowerCase().includes(q) ||
        skill.displayFilePath.toLowerCase().includes(q) ||
        skill.sources.some((ref) => SOURCE_LABELS[ref.source].toLowerCase().includes(q))
      );
    });
  }, [originSkills, sourceFilter, search]);

  const initialSymlinksFor = useCallback((skill: SkillDetail): SkillSource[] => {
    const list: SkillSource[] = [];
    for (const ref of skill.sources) {
      if (ref.source !== skill.primarySource && !list.includes(ref.source)) {
        list.push(ref.source);
      }
    }
    return list;
  }, []);

  const openSkill = useCallback(
    async (skillId: string, mode: 'preview' | 'edit' = 'preview') => {
      setSelectedId(skillId);
      setDrawerMode(mode);
      setDetailLoading(true);
      setEditError(null);
      try {
        const loaded = await api.skills.get(skillId);
        setDetail(loaded);
        setEditContent(loaded.content);
        setEditSymlinks(initialSymlinksFor(loaded));
      } catch (err) {
        setDetail(null);
        toast(err instanceof Error ? err.message : String(err), 'danger');
        setSelectedId(null);
      } finally {
        setDetailLoading(false);
      }
    },
    [initialSymlinksFor, toast],
  );

  const closeDrawer = useCallback(() => {
    setSelectedId(null);
    setDetail(null);
    setEditError(null);
    setDrawerMode('preview');
  }, []);

  // Reset create form whenever modal opens
  useEffect(() => {
    if (!createOpen) return;
    setNewName('');
    setNewSlug('');
    setSlugTouched(false);
    setNewDescription('');
    setNewSource('agents');
    // Default symlinks to every other agent skill directory.
    setNewSymlinks(
      roots.map((root) => root.source).filter((source) => source !== 'agents'),
    );
    setNewContent(DEFAULT_NEW_CONTENT);
    setCreateError(null);
  }, [createOpen, roots]);

  const isDirty = useMemo(() => {
    if (!detail) return false;
    if (editContent !== detail.content) return true;
    const orig = [...initialSymlinksFor(detail)].sort().join(',');
    const curr = [...editSymlinks].sort().join(',');
    return orig !== curr;
  }, [detail, editContent, editSymlinks, initialSymlinksFor]);

  const saveEdit = useCallback(async () => {
    if (!detail || savingEdit) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      const updated = await api.skills.update(detail.id, {
        content: editContent,
        symlinkTo: editSymlinks,
      });
      setDetail(updated);
      setEditContent(updated.content);
      setEditSymlinks(initialSymlinksFor(updated));
      toast(t('Skill saved', 'Skill guardada'), 'ok');
      await onReload();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingEdit(false);
    }
  }, [detail, savingEdit, editContent, editSymlinks, initialSymlinksFor, toast, t, onReload]);

  // Keyboard shortcuts: Escape closes modal/drawer; Cmd/Ctrl+S saves in edit mode
  useEffect(() => {
    if (!selectedId && !createOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (createOpen && !creating) {
          event.preventDefault();
          onCloseCreate();
        } else if (selectedId && !savingEdit) {
          event.preventDefault();
          closeDrawer();
        }
      } else if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 's' &&
        selectedId &&
        drawerMode === 'edit' &&
        isDirty
      ) {
        event.preventDefault();
        void saveEdit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId, createOpen, creating, savingEdit, drawerMode, isDirty, onCloseCreate, closeDrawer, saveEdit]);

  const handleCreate = async () => {
    const cleanName = newName.trim();
    const cleanSlug = slugify(slugTouched ? newSlug : cleanName);
    if (!cleanName || !cleanSlug) {
      setCreateError(t('Skill name is required.', 'El nombre de la skill es obligatorio.'));
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const created = await api.skills.create({
        name: cleanName,
        slug: cleanSlug,
        description: newDescription.trim(),
        content: newContent,
        source: newSource,
        symlinkTo: newSymlinks.filter((s) => s !== newSource),
      });
      toast(t('Skill created', 'Skill creada'), 'ok');
      onCloseCreate();
      await onReload();
      setSelectedId(created.id);
      setDetail(created);
      setEditContent(created.content);
      setEditSymlinks(initialSymlinksFor(created));
      setDrawerMode('preview');
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (skill: SkillSummary) => {
    const message = skill.isExternalSymlink
      ? t(
          'This skill symlinks to an external folder ({path}). Only the symlinks inside agent skill directories will be removed; your external files will stay intact.',
          'Esta skill enlaza a una carpeta externa ({path}). Solo se eliminarán los symlinks en los directorios de agentes; tus archivos originales permanecerán intactos.',
          { path: skill.displayRealFilePath },
        )
      : t(
          'Delete "{name}" ({path}) and any symlinks pointing to it? This removes the folder from disk.',
          '¿Eliminar "{name}" ({path}) y cualquier symlink que apunte a ella? Esto borra la carpeta del disco.',
          { name: skill.name, path: skill.displayFilePath },
        );

    const ok = await confirm({
      title: t('Delete skill', 'Eliminar skill'),
      message,
      confirmLabel: skill.isExternalSymlink
        ? t('Remove symlinks', 'Quitar symlinks')
        : t('Delete', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;

    try {
      const res = await api.skills.remove(skill.id);
      toast(
        res.keptExternalTarget
          ? t('Skill symlinks removed (external folder kept)', 'Symlinks eliminados (carpeta externa conservada)')
          : t('Skill deleted', 'Skill eliminada'),
        'ok',
      );
      if (selectedId === skill.id) closeDrawer();
      await onReload();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'danger');
    }
  };

  const copyPath = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast(t('Path copied', 'Ruta copiada'), 'ok');
    } catch {
      toast(t('Unable to copy path', 'No se pudo copiar la ruta'), 'danger');
    }
  };

  const toggleSymlinkInList = (
    list: SkillSource[],
    target: SkillSource,
    setter: (next: SkillSource[]) => void,
  ) => {
    setter(list.includes(target) ? list.filter((s) => s !== target) : [...list, target]);
  };

  const handleTextareaKeyDown = (
    event: React.KeyboardEvent<HTMLTextAreaElement>,
    value: string,
    onChange: (next: string) => void,
  ) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      const target = event.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const updated = `${value.slice(0, start)}  ${value.slice(end)}`;
      onChange(updated);
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + 2;
      });
    }
  };

  const effectiveSlug = slugify(slugTouched ? newSlug : newName);
  const selectedRootInfo = roots.find((r) => r.source === newSource);
  const targetPreviewPath = `${selectedRootInfo?.displayDir ?? '~/.agents/skills'}/${effectiveSlug || 'my-skill'}/SKILL.md`;

  return (
    <>
      {error && <div className="alert">{error}</div>}

      <div className="auto-bar skill-filter-bar">
        <div className="auto-bar-left">
          <div className="auto-status-pills" role="tablist" aria-label={t('Filter by directory', 'Filtrar por directorio')}>
            <button
              type="button"
              role="tab"
              aria-selected={sourceFilter === 'all'}
              className={`auto-filter-pill${sourceFilter === 'all' ? ' is-active' : ''}`}
              onClick={() => setSourceFilter('all')}
            >
              <span>{t('All', 'Todas')}</span>
              <span className="auto-pill-count mono">{sourceCounts.all ?? 0}</span>
            </button>
            {visibleRoots.map((root) => (
              <button
                key={root.source}
                type="button"
                role="tab"
                aria-selected={sourceFilter === root.source}
                className={`auto-filter-pill${sourceFilter === root.source ? ' is-active' : ''}`}
                title={root.displayDir}
                onClick={() => setSourceFilter(root.source)}
              >
                <span>{root.label}</span>
                <span className="auto-pill-count mono">{sourceCounts[root.source] ?? 0}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="auto-bar-right">
          <div
            className="auto-status-pills skill-origin-pills"
            role="tablist"
            aria-label={t('Filter skills by origin', 'Filtrar skills por origen')}
          >
            <button
              type="button"
              role="tab"
              aria-selected={originFilter === 'app'}
              className={`auto-filter-pill${originFilter === 'app' ? ' is-active' : ''}`}
              onClick={() => setOriginFilter('app')}
            >
              <span>{t('Created by app', 'Creadas por la app')}</span>
              <span className="auto-pill-count mono">{appCreatedCount}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={originFilter === 'all'}
              className={`auto-filter-pill${originFilter === 'all' ? ' is-active' : ''}`}
              onClick={() => setOriginFilter('all')}
            >
              <span>{t('All skills', 'Todas las skills')}</span>
              <span className="auto-pill-count mono">{skills.length}</span>
            </button>
          </div>
          <div className="auto-search skill-search">
            <Icon name="search" width={13} height={13} />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('Filter skills by name, path, or description…', 'Filtrar skills por nombre, ruta o descripción…')}
              aria-label={t('Filter skills', 'Filtrar skills')}
            />
            {search && (
              <button
                type="button"
                className="auto-search-clear"
                onClick={() => setSearch('')}
                aria-label={t('Clear filter', 'Limpiar filtro')}
              >
                <Icon name="x" width={11} height={11} />
              </button>
            )}
          </div>
        </div>
      </div>

      {loading && skills.length === 0 ? (
        <div className="skill-grid">
          <div className="skill-card-skeleton">
            <Skeleton lines={3} height={16} />
          </div>
          <div className="skill-card-skeleton">
            <Skeleton lines={3} height={16} />
          </div>
          <div className="skill-card-skeleton">
            <Skeleton lines={3} height={16} />
          </div>
          <div className="skill-card-skeleton">
            <Skeleton lines={3} height={16} />
          </div>
        </div>
      ) : skills.length === 0 ? (
        <div className="auto-empty-wrap">
          <EmptyState
            icon="sparkles"
            title={t('No local skills found', 'No se encontraron skills locales')}
            description={t(
              'Create a SKILL.md in ~/.agents/skills to share reusable agent instructions across Claude, Codex, Gemini, and Automations.',
              'Crea un archivo SKILL.md en ~/.agents/skills para compartir instrucciones reutilizables entre Claude, Codex, Gemini y Automatizaciones.',
            )}
            action={
              <button
                className="btn btn-primary"
                type="button"
                onClick={onOpenCreate}
              >
                <Icon name="plus" width={13} height={13} />
                <span>{t('Create your first skill', 'Crea tu primera skill')}</span>
              </button>
            }
          />
        </div>
      ) : originFilter === 'app' && appCreatedCount === 0 ? (
        <div className="auto-empty-wrap">
          <EmptyState
            icon="sparkles"
            title={t('No app-created skills yet', 'Todavía no hay skills creadas desde la app')}
            description={t(
              'Skills created from this app appear here. You can still browse every local skill.',
              'Las skills creadas desde esta app aparecen acá. Igual podés ver todas las skills locales.',
            )}
            action={
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => setOriginFilter('all')}
              >
                {t('Show all skills', 'Ver todas las skills')}
              </button>
            }
          />
        </div>
      ) : filtered.length === 0 ? (
        <div className="auto-empty-wrap">
          <EmptyState
            icon="search"
            title={t('No matching skills', 'No hay skills que coincidan')}
            description={t(
              'Try clearing the search query or switching directory filters.',
              'Prueba limpiar el filtro de búsqueda o cambiar de directorio.',
            )}
            action={
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => {
                  setSourceFilter('all');
                  setSearch('');
                }}
              >
                {t('Reset filters', 'Restablecer filtros')}
              </button>
            }
          />
        </div>
      ) : (
        <div className="skill-grid">
          {filtered.map((skill) => {
            const badges = uniqueSourceBadges(skill);
            return (
              <article
                key={skill.id}
                className={`skill-card${selectedId === skill.id ? ' is-selected' : ''}`}
              >
                <div className="skill-card-head">
                  <button
                    type="button"
                    className="skill-card-title-btn"
                    onClick={() => void openSkill(skill.id, 'preview')}
                  >
                    <span className="skill-title-meta">
                      <span className="skill-name-row">
                        <strong className="skill-name">{skill.name}</strong>
                        {skill.slug !== skill.name && (
                          <span className="skill-slug mono">{skill.slug}</span>
                        )}
                      </span>
                      <span className="skill-path mono" title={skill.displayRealFilePath}>
                        {skill.displayFilePath}
                      </span>
                    </span>
                  </button>

                  <div className="skill-card-actions">
                    <button
                      type="button"
                      className="auto-icon-btn"
                      title={t('Use in prompt automation', 'Usar en automatización de prompt')}
                      aria-label={t('Use in prompt automation', 'Usar en automatización de prompt')}
                      onClick={() => onUseInAutomation(skill)}
                    >
                      <Icon name="sparkles" width={13} height={13} />
                    </button>
                    <button
                      type="button"
                      className="auto-icon-btn"
                      title={t('Edit SKILL.md', 'Editar SKILL.md')}
                      aria-label={t('Edit SKILL.md', 'Editar SKILL.md')}
                      onClick={() => void openSkill(skill.id, 'edit')}
                    >
                      <Icon name="edit" width={13} height={13} />
                    </button>
                    <button
                      type="button"
                      className="auto-icon-btn is-danger"
                      title={t('Delete skill', 'Eliminar skill')}
                      aria-label={t('Delete skill', 'Eliminar skill')}
                      onClick={() => void handleDelete(skill)}
                    >
                      <Icon name="trash" width={13} height={13} />
                    </button>
                  </div>
                </div>

                <p className="skill-card-desc">
                  {skill.description || (
                    <span className="muted">
                      {t('No description in frontmatter.', 'Sin descripción en el frontmatter.')}
                    </span>
                  )}
                </p>

                <div className="skill-card-foot">
                  <div className="skill-source-list">
                    {badges.map((badge) => (
                      <span
                        key={badge.source}
                        className={`skill-source-pill is-${badge.source}${badge.isSymlink ? ' is-link' : ''}`}
                        title={
                          badge.isSymlink
                            ? t('{label} (symlink)', '{label} (symlink)', {
                                label: SOURCE_LABELS[badge.source],
                              })
                            : SOURCE_LABELS[badge.source]
                        }
                      >
                        {SOURCE_LABELS[badge.source]}
                      </span>
                    ))}
                    {skill.isExternalSymlink && (
                      <span
                        className="skill-source-pill is-external"
                        title={skill.displayRealFilePath}
                      >
                        <Icon name="external" width={10} height={10} />
                        <span>{t('External', 'Externa')}</span>
                      </span>
                    )}
                    {skill.extraFiles.map((file) => (
                      <span key={file} className="skill-extra-pill mono">
                        {file}
                      </span>
                    ))}
                  </div>

                  <button
                    type="button"
                    className="skill-open-link"
                    onClick={() => void openSkill(skill.id, 'preview')}
                  >
                    <span className="skill-meta-age">{formatIsoAge(skill.updatedAt)}</span>
                    <Icon name="arrow-right" width={11} height={11} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Slide-over Skill Viewer / Editor Drawer */}
      {selectedId && (
        <div className="drawer-backdrop" onClick={() => !savingEdit && closeDrawer()}>
          <aside
            className="drawer skill-drawer"
            onClick={(event) => event.stopPropagation()}
            aria-label={detail?.name ?? t('Skill details', 'Detalles de la skill')}
          >
            <header className="drawer-head">
              <div className="skill-drawer-title">
                <div className="skill-drawer-title-row">
                  <h2>{detail?.name ?? t('Loading skill…', 'Cargando skill…')}</h2>
                  {detail && (
                    <span className="skill-drawer-size mono">
                      {formatBytes(detail.sizeBytes)}
                    </span>
                  )}
                </div>
                {detail && (
                  <button
                    type="button"
                    className="skill-drawer-path mono"
                    onClick={() => void copyPath(detail.realFilePath)}
                    title={t('Copy real path to clipboard', 'Copiar ruta real al portapapeles')}
                  >
                    <Icon name="folder" width={11} height={11} />
                    <span>{detail.displayRealFilePath}</span>
                    <Icon name="copy" width={10} height={10} />
                  </button>
                )}
              </div>

              <div className="auto-drawer-actions">
                {detail && (
                  <>
                    <div className="skill-mode-toggle" role="tablist">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={drawerMode === 'preview'}
                        className={`skill-mode-btn${drawerMode === 'preview' ? ' is-active' : ''}`}
                        onClick={() => setDrawerMode('preview')}
                      >
                        <Icon name="eye" width={12} height={12} />
                        <span>{t('Preview', 'Vista previa')}</span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={drawerMode === 'edit'}
                        className={`skill-mode-btn${drawerMode === 'edit' ? ' is-active' : ''}`}
                        onClick={() => setDrawerMode('edit')}
                      >
                        <Icon name="code" width={12} height={12} />
                        <span>{t('Edit', 'Editar')}</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      title={t('Use in prompt automation', 'Usar en automatización de prompt')}
                      onClick={() => {
                        onUseInAutomation(detail);
                        closeDrawer();
                      }}
                    >
                      <Icon name="sparkles" width={12} height={12} />
                      <span>{t('Automate', 'Automatizar')}</span>
                    </button>
                    <button
                      type="button"
                      className="auto-icon-btn is-danger"
                      title={t('Delete skill', 'Eliminar skill')}
                      aria-label={t('Delete skill', 'Eliminar skill')}
                      onClick={() => void handleDelete(detail)}
                    >
                      <Icon name="trash" width={13} height={13} />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  onClick={closeDrawer}
                  aria-label={t('Close', 'Cerrar')}
                >
                  <Icon name="x" width={14} height={14} />
                </button>
              </div>
            </header>

            {detail && (
              <div className="skill-drawer-meta-bar">
                <div className="skill-drawer-meta-group">
                  <span className="skill-drawer-meta-label">
                    {drawerMode === 'edit'
                      ? t('Active in directories (click to toggle symlinks)', 'Activa en directorios (clic para enlazar)')
                      : t('Active in', 'Activa en')}
                  </span>
                  <div className="skill-source-list">
                    {drawerMode === 'edit' ? (
                      visibleRoots.map((root) => {
                        const isPrimary = root.source === detail.primarySource;
                        const active = isPrimary || editSymlinks.includes(root.source);
                        return (
                          <button
                            key={root.source}
                            type="button"
                            disabled={isPrimary}
                            className={`skill-symlink-chip is-${root.source}${active ? ' is-active' : ''}`}
                            title={
                              isPrimary
                                ? t('Primary location ({dir})', 'Ubicación principal ({dir})', {
                                    dir: root.displayDir,
                                  })
                                : root.displayDir
                            }
                            onClick={() =>
                              toggleSymlinkInList(editSymlinks, root.source, setEditSymlinks)
                            }
                          >
                            {active && <Icon name="check" width={10} height={10} />}
                            <span>{root.label}</span>
                          </button>
                        );
                      })
                    ) : (
                      uniqueSourceBadges(detail).map((badge) => (
                        <span
                          key={badge.source}
                          className={`skill-source-pill is-${badge.source}${badge.isSymlink ? ' is-link' : ''}`}
                        >
                          {SOURCE_LABELS[badge.source]}
                        </span>
                      ))
                    )}
                  </div>
                </div>

                {detail.extraFiles.length > 0 && (
                  <div className="skill-drawer-meta-group">
                    <span className="skill-drawer-meta-label">
                      {t('Companion files', 'Archivos adjuntos')}
                    </span>
                    <div className="skill-source-list">
                      {detail.extraFiles.map((file) => (
                        <span key={file} className="skill-extra-pill mono">
                          {file}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className={`skill-drawer-body${drawerMode === 'edit' ? ' is-editing' : ''}`}>
              {detailLoading || !detail ? (
                <Skeleton lines={8} height={18} />
              ) : drawerMode === 'preview' ? (
                <div className="skill-preview-wrap">
                  {detail.description && (
                    <div className="skill-preview-summary">
                      <span className="skill-preview-summary-label">
                        {t('Description', 'Descripción')}
                      </span>
                      <p>{detail.description}</p>
                    </div>
                  )}
                  <MarkdownPreview content={detail.body || detail.content} />
                </div>
              ) : (
                <div className="skill-editor-wrap">
                  {editError && <div className="alert alert-tight">{editError}</div>}
                  <textarea
                    className="skill-editor-textarea mono"
                    value={editContent}
                    onChange={(event) => setEditContent(event.target.value)}
                    onKeyDown={(event) =>
                      handleTextareaKeyDown(event, editContent, setEditContent)
                    }
                    spellCheck={false}
                    aria-label={t('SKILL.md content', 'Contenido de SKILL.md')}
                  />
                </div>
              )}
            </div>

            {detail && drawerMode === 'edit' && (
              <footer className="drawer-foot skill-drawer-foot">
                <span className="skill-editor-status muted mono">
                  {editContent.split('\n').length} {t('lines', 'líneas')}
                  {isDirty ? ` · ${t('Unsaved changes', 'Cambios sin guardar')}` : ''}
                </span>
                <div className="skill-drawer-foot-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!isDirty || savingEdit}
                    onClick={() => {
                      setEditContent(detail.content);
                      setEditSymlinks(initialSymlinksFor(detail));
                      setEditError(null);
                    }}
                  >
                    {t('Discard', 'Descartar')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={!isDirty || savingEdit}
                    onClick={() => void saveEdit()}
                  >
                    <Icon name="save" width={12} height={12} />
                    <span>
                      {savingEdit
                        ? t('Saving…', 'Guardando…')
                        : t('Save SKILL.md', 'Guardar SKILL.md')}
                    </span>
                  </button>
                </div>
              </footer>
            )}
          </aside>
        </div>
      )}

      {/* Create Skill Modal */}
      {createOpen && (
        <div className="modal-backdrop" onMouseDown={() => !creating && onCloseCreate()}>
          <div
            className="move-dialog skill-create-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={t('New skill', 'Nueva skill')}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="move-dialog-head">
              <div className="move-dialog-title">
                <strong>{t('New skill', 'Nueva skill')}</strong>
                <span className="muted mono">{targetPreviewPath}</span>
              </div>
              <button
                className="icon-btn"
                type="button"
                onClick={onCloseCreate}
                aria-label={t('Close', 'Cerrar')}
              >
                <Icon name="x" width={14} height={14} />
              </button>
            </div>

            <form
              className="move-dialog-body move-form"
              onSubmit={(event) => {
                event.preventDefault();
                void handleCreate();
              }}
            >
              <div className="skill-name-grid">
                <label className="field">
                  <span>{t('Name *', 'Nombre *')}</span>
                  <input
                    type="text"
                    value={newName}
                    onChange={(event) => {
                      setNewName(event.target.value);
                      if (!slugTouched) setNewSlug(slugify(event.target.value));
                    }}
                    placeholder={t('pr-checklist', 'pr-checklist')}
                    required
                    autoFocus
                  />
                </label>

                <label className="field">
                  <span>{t('Folder slug', 'Carpeta (slug)')}</span>
                  <input
                    type="text"
                    className="mono"
                    value={slugTouched ? newSlug : effectiveSlug}
                    onChange={(event) => {
                      setSlugTouched(true);
                      setNewSlug(event.target.value);
                    }}
                    placeholder="pr-checklist"
                  />
                </label>
              </div>

              <label className="field">
                <span>{t('Description', 'Descripción')}</span>
                <input
                  type="text"
                  value={newDescription}
                  onChange={(event) => setNewDescription(event.target.value)}
                  placeholder={t(
                    'Short summary telling agents when to trigger this skill.',
                    'Resumen breve para indicar a los agentes cuándo usar esta skill.',
                  )}
                />
              </label>

              <div className="skill-location-row">
                <label className="field skill-location-primary">
                  <span>{t('Primary directory', 'Directorio principal')}</span>
                  <select
                    value={newSource}
                    onChange={(event) => {
                      const next = event.target.value as SkillSource;
                      setNewSource(next);
                      setNewSymlinks((prev) => {
                        const updated = prev.filter((source) => source !== next);
                        if (next !== newSource && !updated.includes(newSource)) {
                          updated.push(newSource);
                        }
                        return updated;
                      });
                    }}
                  >
                    {roots.map((root) => (
                      <option key={root.source} value={root.source}>
                        {root.label} ({root.displayDir})
                      </option>
                    ))}
                  </select>
                </label>

                <div className="field skill-location-links">
                  <span>{t('Also symlink into', 'Enlazar también en')}</span>
                  <div className="skill-symlink-chips">
                    {roots
                      .filter((root) => root.source !== newSource)
                      .map((root) => {
                        const active = newSymlinks.includes(root.source);
                        return (
                          <button
                            key={root.source}
                            type="button"
                            className={`skill-symlink-chip is-${root.source}${active ? ' is-active' : ''}`}
                            title={root.displayDir}
                            onClick={() =>
                              toggleSymlinkInList(newSymlinks, root.source, setNewSymlinks)
                            }
                          >
                            {active && <Icon name="check" width={10} height={10} />}
                            <span>{root.label}</span>
                          </button>
                        );
                      })}
                  </div>
                </div>
              </div>

              <label className="field">
                <span>{t('Instructions (Markdown)', 'Instrucciones (Markdown)')}</span>
                <textarea
                  className="service-notes-input mono skill-create-textarea"
                  rows={10}
                  value={newContent}
                  onChange={(event) => setNewContent(event.target.value)}
                  onKeyDown={(event) =>
                    handleTextareaKeyDown(event, newContent, setNewContent)
                  }
                  spellCheck={false}
                />
              </label>

              {createError && <div className="alert alert-tight">{createError}</div>}

              <div className="move-dialog-actions">
                <button
                  className="btn"
                  type="button"
                  onClick={onCloseCreate}
                  disabled={creating}
                >
                  {t('Cancel', 'Cancelar')}
                </button>
                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={creating || !newName.trim()}
                >
                  {creating
                    ? t('Creating…', 'Creando…')
                    : t('Create skill', 'Crear skill')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
