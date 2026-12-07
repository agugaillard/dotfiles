import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '../icons';
import {
  api,
  type OrcaCreateProjectInput,
  type OrcaProject,
} from '../lib/api';
import { useI18n } from '../lib/i18n';
import { useUI } from '../ui';

function parentDirOf(fullPath: string): string {
  const cleaned = fullPath.replace(/\/+$/, '');
  const idx = cleaned.lastIndexOf('/');
  if (idx <= 0) return '';
  return cleaned.slice(0, idx);
}

export function OrcaProjectModal({
  initialMode = 'new',
  projects,
  onClose,
  onCreated,
}: {
  initialMode?: 'new' | 'existing';
  projects: OrcaProject[];
  onClose: () => void;
  onCreated: (path: string) => void;
}) {
  const { t } = useI18n();
  const ui = useUI();
  const [mode, setMode] = useState<'new' | 'existing'>(initialMode);
  const [name, setName] = useState('');
  const [parentPath, setParentPath] = useState('');
  const [path, setPath] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const suggestedParents = useMemo(() => {
    const counts = new Map<string, number>();
    for (const project of projects) {
      const parent = parentDirOf(project.path);
      if (parent) counts.set(parent, (counts.get(parent) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 3)
      .map(([dir]) => dir);
  }, [projects]);

  useEffect(() => {
    if (!parentPath && suggestedParents[0]) {
      setParentPath(suggestedParents[0]);
    }
  }, [parentPath, suggestedParents]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const canSubmit =
    !saving &&
    (mode === 'new'
      ? Boolean(name.trim() && parentPath.trim())
      : Boolean(path.trim()));

  const submit = async () => {
    if (!canSubmit) return;
    const input: OrcaCreateProjectInput =
      mode === 'new'
        ? { mode: 'new', name: name.trim(), parentPath: parentPath.trim() }
        : { mode: 'existing', path: path.trim() };
    setSaving(true);
    setError(null);
    try {
      const result = await api.orca.createProject(input);
      ui.toast(t('Project added to Orca', 'Proyecto agregado a Orca'), 'ok');
      onCreated(result.path);
      onClose();
    } catch (err) {
      setSaving(false);
      setError(
        err instanceof Error
          ? err.message
          : t('Could not add the project', 'No se pudo agregar el proyecto'),
      );
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={() => {
        if (!saving) onClose();
      }}
    >
      <div
        className="move-dialog orca-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('Add Orca project', 'Agregar proyecto a Orca')}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="move-dialog-head">
          <div className="move-dialog-title">
            <strong>
              {mode === 'new'
                ? t('New Orca project', 'Nuevo proyecto en Orca')
                : t('Import existing folder', 'Importar carpeta existente')}
            </strong>
            <span className="muted">
              {mode === 'new'
                ? t(
                    'Creates a folder, initializes Git, and registers it in Orca.',
                    'Crea la carpeta, inicializa Git y la registra en Orca.',
                  )
                : t(
                    'Git repositories register as Git projects; other folders open as folder projects.',
                    'Los repos Git se registran como proyectos Git; el resto como carpetas.',
                  )}
            </span>
          </div>
          <button
            className="icon-btn"
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label={t('Close', 'Cerrar')}
          >
            <Icon name="x" width={14} height={14} />
          </button>
        </div>

        <form
          className="move-dialog-body move-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="orca-segmented orca-segmented-full" role="group">
            <button
              type="button"
              className={mode === 'new' ? 'is-active' : ''}
              onClick={() => {
                setMode('new');
                setError(null);
              }}
            >
              <Icon name="plus" width={12} height={12} />
              {t('Create new Git repo', 'Crear repo Git nuevo')}
            </button>
            <button
              type="button"
              className={mode === 'existing' ? 'is-active' : ''}
              onClick={() => {
                setMode('existing');
                setError(null);
              }}
            >
              <Icon name="folder" width={12} height={12} />
              {t('Existing folder', 'Carpeta existente')}
            </button>
          </div>

          {mode === 'new' ? (
            <>
              <label className="field">
                <span>{t('Project name', 'Nombre del proyecto')}</span>
                <input
                  autoFocus
                  value={name}
                  placeholder="my-service"
                  onChange={(event) => setName(event.target.value)}
                />
              </label>

              <label className="field">
                <span>{t('Parent folder', 'Carpeta contenedora')}</span>
                <input
                  value={parentPath}
                  placeholder="/Users/me/Dev"
                  onChange={(event) => setParentPath(event.target.value)}
                />
              </label>

              {suggestedParents.length > 0 && (
                <div className="orca-path-chips">
                  {suggestedParents.map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      className={`orca-chip-btn${parentPath === dir ? ' is-active' : ''}`}
                      onClick={() => setParentPath(dir)}
                    >
                      <Icon name="folder" width={11} height={11} />
                      <span>{dir}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : (
            <label className="field">
              <span>{t('Absolute folder path', 'Ruta absoluta de la carpeta')}</span>
              <input
                autoFocus
                value={path}
                placeholder="/Users/me/Dev/my-project"
                onChange={(event) => setPath(event.target.value)}
              />
            </label>
          )}

          {error && <div className="alert">{error}</div>}

          <div className="move-dialog-actions">
            <button
              className="btn"
              type="button"
              onClick={onClose}
              disabled={saving}
            >
              {t('Cancel', 'Cancelar')}
            </button>
            <button
              className="btn btn-primary"
              type="submit"
              disabled={!canSubmit}
            >
              {saving
                ? t('Adding…', 'Agregando…')
                : mode === 'new'
                  ? t('Create project', 'Crear proyecto')
                  : t('Import folder', 'Importar carpeta')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function OrcaWorkspaceModal({
  projects,
  initialProjectId,
  onClose,
  onCreated,
}: {
  projects: OrcaProject[];
  initialProjectId: string | null;
  onClose: () => void;
  onCreated: (workspaceId: string | null, projectId: string) => void;
}) {
  const { t } = useI18n();
  const ui = useUI();
  const [projectId, setProjectId] = useState(
    initialProjectId ?? projects[0]?.id ?? '',
  );
  const [name, setName] = useState('');
  const [baseMode, setBaseMode] = useState<'branch' | 'worktree'>('branch');
  const [baseRef, setBaseRef] = useState('');
  const [refFilter, setRefFilter] = useState('');
  const [baseWorktreeId, setBaseWorktreeId] = useState('');
  const [refs, setRefs] = useState<string[]>([]);
  const [refsLoading, setRefsLoading] = useState(false);
  const [refsError, setRefsError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === projectId) ?? null,
    [projects, projectId],
  );

  const loadRefs = useCallback(
    async (repoId: string, environment: string | null) => {
      setRefsLoading(true);
      setRefsError(null);
      try {
        const result = await api.orca.refs(repoId, '', environment);
        setRefs(result.refs);
        if (result.error) setRefsError(result.error);
      } catch (err) {
        setRefs([]);
        setRefsError(
          err instanceof Error ? err.message : 'Could not load branches.',
        );
      } finally {
        setRefsLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!selectedProject) return;
    setBaseRef('');
    setBaseWorktreeId('');
    setRefFilter('');
    void loadRefs(selectedProject.repoId, selectedProject.environment);
  }, [selectedProject?.repoId, selectedProject?.environment, loadRefs]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const filteredRefs = useMemo(() => {
    const q = refFilter.trim().toLowerCase();
    if (!q) return refs;
    return refs.filter((ref) => ref.toLowerCase().includes(q));
  }, [refs, refFilter]);

  const selectedBaseWorktree =
    baseMode === 'worktree'
      ? selectedProject?.workspaces.find((w) => w.id === baseWorktreeId) ?? null
      : null;

  const effectiveBaseRef =
    baseMode === 'worktree' ? selectedBaseWorktree?.branch ?? '' : baseRef;

  const canSubmit = Boolean(
    !saving &&
      selectedProject &&
      name.trim() &&
      (baseMode === 'branch' || effectiveBaseRef),
  );

  const submit = async () => {
    if (!canSubmit || !selectedProject) return;
    setSaving(true);
    setError(null);
    try {
      const result = await api.orca.createWorkspace({
        repoId: selectedProject.repoId,
        name: name.trim(),
        environment: selectedProject.environment,
        ...(effectiveBaseRef ? { baseBranch: effectiveBaseRef } : {}),
      });
      ui.toast(t('Workspace created', 'Workspace creado'), 'ok');
      onCreated(result.id, selectedProject.id);
      onClose();
    } catch (err) {
      setSaving(false);
      setError(
        err instanceof Error
          ? err.message
          : t('Could not create the workspace', 'No se pudo crear el workspace'),
      );
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={() => {
        if (!saving) onClose();
      }}
    >
      <div
        className="move-dialog orca-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('Create workspace', 'Crear workspace')}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="move-dialog-head">
          <div className="move-dialog-title">
            <strong>{t('New workspace', 'Nuevo workspace')}</strong>
            <span className="muted">
              {t(
                'Creates an isolated Git worktree ready for parallel work and agents.',
                'Crea un worktree Git aislado para trabajar en paralelo con agentes.',
              )}
            </span>
          </div>
          <button
            className="icon-btn"
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label={t('Close', 'Cerrar')}
          >
            <Icon name="x" width={14} height={14} />
          </button>
        </div>

        <form
          className="move-dialog-body move-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <label className="field">
            <span>{t('Project', 'Proyecto')}</span>
            <select
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
            >
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.displayName} · {project.hostName}
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>{t('Workspace / branch name', 'Nombre del workspace / branch')}</span>
            <input
              autoFocus
              value={name}
              placeholder="fix-login"
              onChange={(event) => setName(event.target.value)}
            />
          </label>

          <div className="field">
            <span>{t('Base', 'Base')}</span>
            <div className="orca-segmented orca-segmented-full" role="group">
              <button
                type="button"
                className={baseMode === 'branch' ? 'is-active' : ''}
                onClick={() => {
                  setBaseMode('branch');
                  setError(null);
                }}
              >
                <Icon name="git" width={12} height={12} />
                {t('Branch', 'Branch')}
              </button>
              <button
                type="button"
                className={baseMode === 'worktree' ? 'is-active' : ''}
                onClick={() => {
                  setBaseMode('worktree');
                  setError(null);
                }}
              >
                <Icon name="folder" width={12} height={12} />
                {t('Existing worktree', 'Worktree existente')}
              </button>
            </div>
          </div>

          {baseMode === 'branch' ? (
            <div className="field">
              <span>{t('Base branch', 'Branch base')}</span>
              {refs.length > 12 && (
                <input
                  value={refFilter}
                  placeholder={t('Filter branches…', 'Filtrar branches…')}
                  onChange={(event) => setRefFilter(event.target.value)}
                />
              )}
              <select
                value={baseRef}
                disabled={refsLoading}
                onChange={(event) => setBaseRef(event.target.value)}
              >
                <option value="">
                  {t('Default branch', 'Branch por defecto')}
                </option>
                {filteredRefs.map((ref) => (
                  <option key={ref} value={ref}>
                    {ref}
                  </option>
                ))}
              </select>
              {refsLoading && (
                <small className="muted">
                  {t('Loading branches…', 'Cargando branches…')}
                </small>
              )}
              {refsError && <small className="field-error">{refsError}</small>}
            </div>
          ) : (
            <label className="field">
              <span>{t('Base worktree', 'Worktree base')}</span>
              <select
                value={baseWorktreeId}
                onChange={(event) => setBaseWorktreeId(event.target.value)}
              >
                <option value="">
                  {t('Choose a worktree', 'Elegí un worktree')}
                </option>
                {selectedProject?.workspaces.map((workspace) => (
                  <option key={workspace.id} value={workspace.id}>
                    {workspace.displayName}
                    {workspace.branch ? ` · ${workspace.branch}` : ''}
                  </option>
                ))}
              </select>
              {selectedBaseWorktree && !effectiveBaseRef && (
                <small className="field-error">
                  {t(
                    'This worktree has no branch to use as a base.',
                    'Este worktree no tiene un branch para usar como base.',
                  )}
                </small>
              )}
            </label>
          )}

          {error && <div className="alert">{error}</div>}

          <div className="move-dialog-actions">
            <button
              className="btn"
              type="button"
              onClick={onClose}
              disabled={saving}
            >
              {t('Cancel', 'Cancelar')}
            </button>
            <button
              className="btn btn-primary"
              type="submit"
              disabled={!canSubmit}
            >
              {saving
                ? t('Creating…', 'Creando…')
                : t('Create workspace', 'Crear workspace')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default OrcaProjectModal;
