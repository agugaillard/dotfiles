import { useCallback, useEffect, useMemo, useState } from 'react';
import { EmptyState, Skeleton } from '../components';
import { Icon } from '../icons';
import {
  api,
  type OrcaCreateProjectInput,
  type OrcaProject,
  type OrcaWorkspaceSummary,
} from '../lib/api';
import { useI18n } from '../lib/i18n';
import { useUI } from '../ui';

type ProjectForm = {
  mode: 'new' | 'existing';
  name: string;
  parentPath: string;
  path: string;
  saving: boolean;
  error: string | null;
};

type WorkspaceForm = {
  name: string;
  baseMode: 'branch' | 'worktree';
  baseRef: string;
  baseWorktreeId: string;
  saving: boolean;
  error: string | null;
};

export default function OrcaWorkspaces({
  onChanged,
}: {
  onChanged?: () => void;
}) {
  const { t } = useI18n();
  const ui = useUI();
  const [projects, setProjects] = useState<OrcaProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [projectForm, setProjectForm] = useState<ProjectForm | null>(null);
  const [workspaceForm, setWorkspaceForm] = useState<WorkspaceForm | null>(null);
  const [refs, setRefs] = useState<string[]>([]);
  const [refsLoading, setRefsLoading] = useState(false);
  const [refsError, setRefsError] = useState<string | null>(null);

  const load = useCallback(
    async (selectPath?: string) => {
      setLoading(true);
      try {
        const result = await api.orca.projects();
        setProjects(result.projects);
        setError(result.error ?? null);
        setSelectedId((current) => {
          if (selectPath) {
            const match = result.projects.find(
              (project) => project.path === selectPath,
            );
            if (match) return match.id;
          }
          if (current && result.projects.some((project) => project.id === current)) {
            return current;
          }
          return result.projects[0]?.id ?? null;
        });
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : t('Could not load Orca projects', 'No se pudieron cargar los proyectos de Orca'),
        );
      } finally {
        setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const selectedProject = useMemo(
    () => projects.find((project) => project.id === selectedId) ?? null,
    [projects, selectedId],
  );

  const loadRefs = useCallback(async (repoId: string) => {
    setRefsLoading(true);
    setRefsError(null);
    try {
      const result = await api.orca.refs(repoId);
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
  }, []);

  const openProjectForm = (mode: 'new' | 'existing') => {
    setWorkspaceForm(null);
    setProjectForm({
      mode,
      name: '',
      parentPath: '',
      path: '',
      saving: false,
      error: null,
    });
  };

  const openWorkspaceForm = () => {
    if (!selectedProject) return;
    setProjectForm(null);
    setWorkspaceForm({
      name: '',
      baseMode: 'branch',
      baseRef: '',
      baseWorktreeId: '',
      saving: false,
      error: null,
    });
    void loadRefs(selectedProject.repoId);
  };

  const submitProject = async () => {
    if (!projectForm || projectForm.saving) return;
    const input: OrcaCreateProjectInput =
      projectForm.mode === 'new'
        ? {
            mode: 'new',
            name: projectForm.name.trim(),
            parentPath: projectForm.parentPath.trim(),
          }
        : { mode: 'existing', path: projectForm.path.trim() };
    setProjectForm({ ...projectForm, saving: true, error: null });
    try {
      const result = await api.orca.createProject(input);
      ui.toast(t('Project added', 'Proyecto agregado'), 'ok');
      setProjectForm(null);
      await load(result.path);
    } catch (err) {
      setProjectForm((current) =>
        current
          ? {
              ...current,
              saving: false,
              error:
                err instanceof Error
                  ? err.message
                  : t('Could not add the project', 'No se pudo agregar el proyecto'),
            }
          : current,
      );
    }
  };

  const selectedBaseWorktree =
    workspaceForm?.baseMode === 'worktree'
      ? selectedProject?.workspaces.find(
          (workspace) => workspace.id === workspaceForm.baseWorktreeId,
        ) ?? null
      : null;

  const effectiveBaseRef =
    workspaceForm?.baseMode === 'worktree'
      ? selectedBaseWorktree?.branch ?? ''
      : workspaceForm?.baseRef ?? '';

  const workspaceCanSubmit = Boolean(
    workspaceForm &&
      selectedProject &&
      workspaceForm.name.trim() &&
      (workspaceForm.baseMode === 'branch' || effectiveBaseRef),
  );

  const submitWorkspace = async () => {
    if (!workspaceForm || !selectedProject || workspaceForm.saving) return;
    if (!workspaceCanSubmit) return;
    setWorkspaceForm({ ...workspaceForm, saving: true, error: null });
    try {
      await api.orca.createWorkspace({
        repoId: selectedProject.repoId,
        name: workspaceForm.name.trim(),
        ...(effectiveBaseRef ? { baseBranch: effectiveBaseRef } : {}),
      });
      ui.toast(t('Workspace created', 'Workspace creado'), 'ok');
      setWorkspaceForm(null);
      await load();
      onChanged?.();
    } catch (err) {
      setWorkspaceForm((current) =>
        current
          ? {
              ...current,
              saving: false,
              error:
                err instanceof Error
                  ? err.message
                  : t('Could not create the workspace', 'No se pudo crear el workspace'),
            }
          : current,
      );
    }
  };

  const removeWorkspace = async (workspace: OrcaWorkspaceSummary) => {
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
      await api.orca.deleteWorkspace(workspace.id);
      ui.toast(t('Workspace deleted', 'Workspace eliminado'), 'ok');
      await load();
      onChanged?.();
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not delete the workspace', 'No se pudo eliminar el workspace'),
        'danger',
      );
    }
  };

  return (
    <div className="orca-workspaces">
      <div className="orca-manage-toolbar">
        <div className="orca-manage-actions">
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => openProjectForm('new')}
          >
            <Icon name="plus" width={13} height={13} />
            {t('New project', 'Nuevo proyecto')}
          </button>
          <button
            className="btn"
            type="button"
            onClick={() => openProjectForm('existing')}
          >
            <Icon name="folder" width={13} height={13} />
            {t('From location', 'Desde ubicación')}
          </button>
          <button
            className="btn"
            type="button"
            onClick={openWorkspaceForm}
            disabled={!selectedProject}
          >
            <Icon name="plus" width={13} height={13} />
            {t('New workspace', 'Nuevo workspace')}
          </button>
        </div>
        <button
          className="icon-btn"
          type="button"
          onClick={() => void load()}
          disabled={loading}
          title={t('Refresh', 'Actualizar')}
          aria-label={t('Refresh', 'Actualizar')}
        >
          <Icon
            name="refresh"
            width={13}
            height={13}
            className={loading ? 'is-spinning' : undefined}
          />
        </button>
      </div>

      {error && <div className="alert">{error}</div>}

      <div className="agents-layout mt">
        <aside className="agents-sidebar">
          <div className="agents-sidebar-head">
            <strong>{t('Projects', 'Proyectos')}</strong>
            <span className="muted">{projects.length}</span>
          </div>
          <div className="agents-sidebar-scroll">
            {loading ? (
              <div className="agent-list">
                <div className="agent-row-skeleton">
                  <Skeleton lines={2} />
                </div>
                <div className="agent-row-skeleton">
                  <Skeleton lines={2} />
                </div>
                <div className="agent-row-skeleton">
                  <Skeleton lines={2} />
                </div>
              </div>
            ) : projects.length === 0 ? (
              <p className="agents-sidebar-empty">
                {t('No projects in Orca yet.', 'Todavía no hay proyectos en Orca.')}
              </p>
            ) : (
              <div className="agent-list">
                {projects.map((project) => (
                  <button
                    key={project.id}
                    type="button"
                    className={`agent-row${
                      selectedProject?.id === project.id ? ' is-selected' : ''
                    }`}
                    onClick={() => {
                      setSelectedId(project.id);
                      setProjectForm(null);
                      setWorkspaceForm(null);
                    }}
                  >
                    <Icon name="orca" width={14} height={14} />
                    <span className="agent-row-body">
                      <span className="agent-row-top">
                        <span className="agent-row-title-wrap">
                          <strong>{project.displayName}</strong>
                        </span>
                        <span className="agent-row-time">
                          {project.workspaces.length}
                        </span>
                      </span>
                      <span className="agent-row-preview">{project.path}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </aside>

        <section className="agent-chat-panel orca-project-panel">
          {projectForm ? (
            <form
              className="orca-form"
              onSubmit={(event) => {
                event.preventDefault();
                void submitProject();
              }}
            >
              <div className="orca-form-head">
                <strong>
                  {projectForm.mode === 'new'
                    ? t('Create a new project', 'Crear un proyecto nuevo')
                    : t('Add a folder from a location', 'Agregar una carpeta desde una ubicación')}
                </strong>
                <button
                  className="icon-btn"
                  type="button"
                  onClick={() => setProjectForm(null)}
                  aria-label={t('Close', 'Cerrar')}
                >
                  <Icon name="x" width={13} height={13} />
                </button>
              </div>

              <div className="orca-segmented" role="group">
                <button
                  type="button"
                  className={projectForm.mode === 'new' ? 'is-active' : ''}
                  onClick={() => setProjectForm({ ...projectForm, mode: 'new', error: null })}
                >
                  {t('New', 'Nuevo')}
                </button>
                <button
                  type="button"
                  className={projectForm.mode === 'existing' ? 'is-active' : ''}
                  onClick={() =>
                    setProjectForm({ ...projectForm, mode: 'existing', error: null })
                  }
                >
                  {t('From location', 'Desde ubicación')}
                </button>
              </div>

              {projectForm.mode === 'new' ? (
                <>
                  <label className="field">
                    <span>{t('Name', 'Nombre')}</span>
                    <input
                      autoFocus
                      value={projectForm.name}
                      placeholder="my-project"
                      onChange={(event) =>
                        setProjectForm({ ...projectForm, name: event.target.value })
                      }
                    />
                  </label>
                  <label className="field">
                    <span>{t('Parent folder', 'Carpeta contenedora')}</span>
                    <input
                      value={projectForm.parentPath}
                      placeholder="/Users/me/src"
                      onChange={(event) =>
                        setProjectForm({
                          ...projectForm,
                          parentPath: event.target.value,
                        })
                      }
                    />
                  </label>
                  <p className="settings-field-hint">
                    {t(
                      'Creates the folder, initializes Git, and makes the initial commit.',
                      'Crea la carpeta, inicializa Git y hace el commit inicial.',
                    )}
                  </p>
                </>
              ) : (
                <>
                  <label className="field">
                    <span>{t('Folder', 'Carpeta')}</span>
                    <input
                      autoFocus
                      value={projectForm.path}
                      placeholder="/Users/me/src/project"
                      onChange={(event) =>
                        setProjectForm({ ...projectForm, path: event.target.value })
                      }
                    />
                  </label>
                  <p className="settings-field-hint">
                    {t(
                      'Git repositories are added as Git projects; other folders open as folder projects.',
                      'Los repositorios Git se agregan como proyectos Git; las demás carpetas se abren como proyectos de carpeta.',
                    )}
                  </p>
                </>
              )}

              {projectForm.error && <div className="alert">{projectForm.error}</div>}

              <div className="orca-form-actions">
                <button
                  className="btn"
                  type="button"
                  onClick={() => setProjectForm(null)}
                  disabled={projectForm.saving}
                >
                  {t('Cancel', 'Cancelar')}
                </button>
                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={
                    projectForm.saving ||
                    (projectForm.mode === 'new'
                      ? !projectForm.name.trim() || !projectForm.parentPath.trim()
                      : !projectForm.path.trim())
                  }
                >
                  {projectForm.saving
                    ? t('Creating…', 'Creando…')
                    : t('Create project', 'Crear proyecto')}
                </button>
              </div>
            </form>
          ) : workspaceForm ? (
            <form
              className="orca-form"
              onSubmit={(event) => {
                event.preventDefault();
                void submitWorkspace();
              }}
            >
              <div className="orca-form-head">
                <strong>{t('Create a new workspace', 'Crear un workspace nuevo')}</strong>
                <button
                  className="icon-btn"
                  type="button"
                  onClick={() => setWorkspaceForm(null)}
                  aria-label={t('Close', 'Cerrar')}
                >
                  <Icon name="x" width={13} height={13} />
                </button>
              </div>

              <p className="settings-field-hint">
                {selectedProject
                  ? t('Project: {name}', 'Proyecto: {name}', {
                      name: selectedProject.displayName,
                    })
                  : ''}
              </p>

              <label className="field">
                <span>{t('Name', 'Nombre')}</span>
                <input
                  autoFocus
                  value={workspaceForm.name}
                  placeholder="fix-login"
                  onChange={(event) =>
                    setWorkspaceForm({ ...workspaceForm, name: event.target.value })
                  }
                />
              </label>

              <div className="field">
                <span>{t('Base', 'Base')}</span>
                <div className="orca-segmented" role="group">
                  <button
                    type="button"
                    className={workspaceForm.baseMode === 'branch' ? 'is-active' : ''}
                    onClick={() =>
                      setWorkspaceForm({
                        ...workspaceForm,
                        baseMode: 'branch',
                        error: null,
                      })
                    }
                  >
                    {t('Branch', 'Branch')}
                  </button>
                  <button
                    type="button"
                    className={workspaceForm.baseMode === 'worktree' ? 'is-active' : ''}
                    onClick={() =>
                      setWorkspaceForm({
                        ...workspaceForm,
                        baseMode: 'worktree',
                        error: null,
                      })
                    }
                  >
                    {t('Worktree', 'Worktree')}
                  </button>
                </div>
              </div>

              {workspaceForm.baseMode === 'branch' ? (
                <label className="field">
                  <span>{t('Base branch', 'Branch base')}</span>
                  <select
                    value={workspaceForm.baseRef}
                    disabled={refsLoading}
                    onChange={(event) =>
                      setWorkspaceForm({ ...workspaceForm, baseRef: event.target.value })
                    }
                  >
                    <option value="">{t('Default branch', 'Branch por defecto')}</option>
                    {refs.map((ref) => (
                      <option key={ref} value={ref}>
                        {ref}
                      </option>
                    ))}
                  </select>
                  {refsLoading && (
                    <small className="muted">{t('Loading branches…', 'Cargando branches…')}</small>
                  )}
                  {refsError && <small className="field-error">{refsError}</small>}
                </label>
              ) : (
                <label className="field">
                  <span>{t('Base worktree', 'Worktree base')}</span>
                  <select
                    value={workspaceForm.baseWorktreeId}
                    onChange={(event) =>
                      setWorkspaceForm({
                        ...workspaceForm,
                        baseWorktreeId: event.target.value,
                      })
                    }
                  >
                    <option value="">{t('Choose a worktree', 'Elegí un worktree')}</option>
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

              {workspaceForm.error && <div className="alert">{workspaceForm.error}</div>}

              <div className="orca-form-actions">
                <button
                  className="btn"
                  type="button"
                  onClick={() => setWorkspaceForm(null)}
                  disabled={workspaceForm.saving}
                >
                  {t('Cancel', 'Cancelar')}
                </button>
                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={workspaceForm.saving || !workspaceCanSubmit}
                >
                  {workspaceForm.saving
                    ? t('Creating…', 'Creando…')
                    : t('Create workspace', 'Crear workspace')}
                </button>
              </div>
            </form>
          ) : selectedProject ? (
            <>
              <header className="orca-project-head">
                <div className="orca-project-title">
                  <strong>{selectedProject.displayName}</strong>
                  <span>{selectedProject.path}</span>
                </div>
                <span className="badge badge-neutral">{selectedProject.kind}</span>
              </header>

              <div className="orca-workspace-list">
                {selectedProject.workspaces.length === 0 ? (
                  <div className="orca-workspace-empty">
                    <Icon name="folder" width={18} height={18} />
                    <strong>
                      {t('No workspaces in this project', 'Este proyecto no tiene workspaces')}
                    </strong>
                    <span>
                      {t(
                        'Create one to start working in a separate checkout.',
                        'Creá uno para empezar a trabajar en un checkout separado.',
                      )}
                    </span>
                    <button
                      className="btn btn-primary"
                      type="button"
                      onClick={openWorkspaceForm}
                    >
                      {t('New workspace', 'Nuevo workspace')}
                    </button>
                  </div>
                ) : (
                  selectedProject.workspaces.map((workspace) => (
                    <div className="orca-workspace-row" key={workspace.id}>
                      <div className="orca-workspace-body">
                        <div className="orca-workspace-title">
                          <strong>
                            {workspace.displayName || workspace.branch || workspace.path}
                          </strong>
                          {workspace.isMainWorktree && (
                            <span className="badge badge-neutral">
                              {t('main', 'principal')}
                            </span>
                          )}
                        </div>
                        <span className="orca-workspace-meta">
                          {workspace.branch || t('detached HEAD', 'HEAD separado')}
                        </span>
                        <span className="orca-workspace-path">{workspace.path}</span>
                      </div>
                      {!workspace.isMainWorktree && (
                        <button
                          className="icon-btn orca-delete-workspace"
                          type="button"
                          onClick={() => void removeWorkspace(workspace)}
                          title={t('Delete workspace', 'Eliminar workspace')}
                          aria-label={t('Delete workspace', 'Eliminar workspace')}
                        >
                          <Icon name="trash" width={13} height={13} />
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </>
          ) : (
            <div className="agent-chat-placeholder">
              <EmptyState
                icon="orca"
                title={t('No projects yet', 'Todavía no hay proyectos')}
                description={t(
                  'Create a new project or add a folder to start using Orca from here.',
                  'Creá un proyecto nuevo o agregá una carpeta para empezar a usar Orca desde acá.',
                )}
                action={
                  <button
                    className="btn btn-primary"
                    type="button"
                    onClick={() => openProjectForm('new')}
                  >
                    {t('New project', 'Nuevo proyecto')}
                  </button>
                }
              />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
