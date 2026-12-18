import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { EmptyState, Skeleton } from '../components';
import { Icon, type IconName } from '../icons';
import {
  api,
  type ServiceCatalogInput,
  type ServiceCatalogItem,
  type ServiceCommand,
  type Task,
} from '../lib/api';
import { useI18n, type I18nContextValue } from '../lib/i18n';
import { profileStorageKey } from '../lib/profile';
import { useSetViewContext } from '../lib/viewContext';
import { useUI } from '../ui';
import { TaskDashboard as DashboardView } from './Tasks';

type ServiceFormState = {
  id: number | null;
  name: string;
  description: string;
  environment: string;
  owner: string;
  repoUrl: string;
  localPath: string;
  prodUrl: string;
  stagingUrl: string;
  docsUrl: string;
  logsUrl: string;
  metricsUrl: string;
  alertsUrl: string;
  tagsText: string;
  commands: ServiceCommand[];
  notes: string;
};

type ServiceLink = {
  id: 'prod' | 'staging' | 'repo' | 'docs' | 'logs' | 'metrics' | 'alerts';
  label: string;
  url: string;
  icon: IconName;
};

const VIEW_MODE_KEY = profileStorageKey('xj-services-view');

const emptyForm: ServiceFormState = {
  id: null,
  name: '',
  description: '',
  environment: '',
  owner: '',
  repoUrl: '',
  localPath: '',
  prodUrl: '',
  stagingUrl: '',
  docsUrl: '',
  logsUrl: '',
  metricsUrl: '',
  alertsUrl: '',
  tagsText: '',
  commands: [{ label: '', command: '' }],
  notes: '',
};

function toFormState(item: ServiceCatalogItem): ServiceFormState {
  return {
    id: item.id,
    name: item.name,
    description: item.description,
    environment: item.environment,
    owner: item.owner,
    repoUrl: item.repoUrl,
    localPath: item.localPath,
    prodUrl: item.prodUrl,
    stagingUrl: item.stagingUrl,
    docsUrl: item.docsUrl,
    logsUrl: item.logsUrl,
    metricsUrl: item.metricsUrl,
    alertsUrl: item.alertsUrl,
    tagsText: item.tags.join(', '),
    commands: item.commands.length > 0 ? item.commands : [{ label: '', command: '' }],
    notes: item.notes,
  };
}

function vscodeHref(localPath: string): string {
  const normalized = localPath.trim();
  if (!normalized) return '#';
  const encoded = normalized.split('/').map(encodeURIComponent).join('/');
  return `vscode://file${normalized.startsWith('/') ? '' : '/'}${encoded}`;
}

function serviceLinks(
  service: ServiceCatalogItem,
  t: I18nContextValue['t'],
): ServiceLink[] {
  const list: ServiceLink[] = [];
  if (service.prodUrl) {
    list.push({ id: 'prod', label: t('Prod', 'Prod'), url: service.prodUrl, icon: 'radio' });
  }
  if (service.stagingUrl) {
    list.push({
      id: 'staging',
      label: t('Staging', 'Staging'),
      url: service.stagingUrl,
      icon: 'server',
    });
  }
  if (service.repoUrl) {
    list.push({ id: 'repo', label: t('Repo', 'Repo'), url: service.repoUrl, icon: 'git' });
  }
  if (service.docsUrl) {
    list.push({ id: 'docs', label: t('Docs', 'Docs'), url: service.docsUrl, icon: 'file' });
  }
  if (service.logsUrl) {
    list.push({ id: 'logs', label: t('Logs', 'Logs'), url: service.logsUrl, icon: 'terminal' });
  }
  if (service.metricsUrl) {
    list.push({
      id: 'metrics',
      label: t('Metrics', 'Métricas'),
      url: service.metricsUrl,
      icon: 'layers',
    });
  }
  if (service.alertsUrl) {
    list.push({
      id: 'alerts',
      label: t('Alerts', 'Alertas'),
      url: service.alertsUrl,
      icon: 'bell',
    });
  }
  return list;
}

function safeHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).host;
  } catch {
    return rawUrl;
  }
}

function serviceInitials(name: string): string {
  const parts = name
    .trim()
    .split(/[-_\s/]+/)
    .filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.trim().slice(0, 2).toUpperCase() || 'SV';
}

function toServiceInput(
  service: ServiceCatalogItem,
  dashboards = service.dashboards,
): ServiceCatalogInput {
  return {
    name: service.name,
    description: service.description,
    environment: service.environment,
    owner: service.owner,
    repoUrl: service.repoUrl,
    localPath: service.localPath,
    prodUrl: service.prodUrl,
    stagingUrl: service.stagingUrl,
    docsUrl: service.docsUrl,
    logsUrl: service.logsUrl,
    metricsUrl: service.metricsUrl,
    alertsUrl: service.alertsUrl,
    commands: service.commands,
    tags: service.tags,
    notes: service.notes,
    dashboards,
  };
}

export default function Services() {
  const { t } = useI18n();
  const ui = useUI();
  const [searchParams, setSearchParams] = useSearchParams();
  const [services, setServices] = useState<ServiceCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [activeTag, setActiveTag] = useState('');
  const [activeEnv, setActiveEnv] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
    try {
      return localStorage.getItem(VIEW_MODE_KEY) === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [dashboardService, setDashboardService] = useState<ServiceCatalogItem | null>(null);
  const [form, setForm] = useState<ServiceFormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const idParam = searchParams.get('id');

  const load = useCallback(async () => {
    try {
      const list = await api.services.list();
      setServices(list);
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not load services', 'No se pudieron cargar los servicios'),
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_MODE_KEY, viewMode);
    } catch {
      // ignore
    }
  }, [viewMode]);

  useEffect(() => {
    if (!idParam || services.length === 0) return;
    const parsed = Number(idParam);
    if (Number.isInteger(parsed) && services.some((item) => item.id === parsed)) {
      setSelectedId(parsed);
    }
  }, [idParam, services]);

  useEffect(() => {
    if (!selectedId && !form) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (form && !saving) {
          setForm(null);
        } else if (selectedId) {
          setSelectedId(null);
          setSearchParams({}, { replace: true });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId, form, saving, setSearchParams]);

  const tagCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of services) {
      for (const tag of item.tags) map.set(tag, (map.get(tag) ?? 0) + 1);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [services]);

  const environments = useMemo(() => {
    const set = new Set<string>();
    for (const item of services) {
      if (item.environment.trim()) set.add(item.environment.trim());
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [services]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return services.filter((item) => {
      if (activeTag && !item.tags.includes(activeTag)) return false;
      if (activeEnv && item.environment.trim() !== activeEnv) return false;
      if (!q) return true;
      const haystack = [
        item.name,
        item.description,
        item.owner,
        item.environment,
        item.localPath,
        ...item.tags,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [services, search, activeTag, activeEnv]);

  const selected = useMemo(
    () => services.find((item) => item.id === selectedId) ?? null,
    [services, selectedId],
  );

  useSetViewContext(
    selected
      ? {
          page: 'Services',
          route: `/services?id=${selected.id}`,
          summary: selected.name,
          details: {
            Service: selected.name,
            Environment: selected.environment || undefined,
            Owner: selected.owner || undefined,
            Description: selected.description.replace(/\s+/g, ' ').trim().slice(0, 2_000),
            Repo: selected.repoUrl || undefined,
            'Local path': selected.localPath || undefined,
            Prod: selected.prodUrl || undefined,
            Staging: selected.stagingUrl || undefined,
            Docs: selected.docsUrl || undefined,
            Logs: selected.logsUrl || undefined,
            Metrics: selected.metricsUrl || undefined,
            Alerts: selected.alertsUrl || undefined,
            Tags: selected.tags,
            Notes: selected.notes.replace(/\s+/g, ' ').trim().slice(0, 2_000),
          },
        }
      : {
          page: 'Services',
          route: '/services',
          summary: `${services.length} services`,
        },
  );

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      ui.toast(t('Copied {label}', 'Copiado: {label}', { label }), 'ok');
    } catch {
      ui.toast(
        t('Could not copy to clipboard', 'No se pudo copiar al portapapeles'),
        'danger',
      );
    }
  };

  const openDetail = (id: number) => {
    setSelectedId(id);
    setSearchParams({ id: String(id) }, { replace: true });
  };

  const closeDetail = () => {
    setSelectedId(null);
    setSearchParams({}, { replace: true });
  };

  const openDashboard = (service: ServiceCatalogItem) => {
    setSelectedId(null);
    setSearchParams({}, { replace: true });
    setDashboardService(service);
  };

  const openCreate = () => {
    setForm({ ...emptyForm, commands: [{ label: '', command: '' }] });
    setFormError(null);
  };

  const openEdit = (item: ServiceCatalogItem) => {
    setForm(toFormState(item));
    setFormError(null);
  };

  const saveForm = async () => {
    if (!form) return;
    setSaving(true);
    setFormError(null);

    const payload: ServiceCatalogInput = {
      name: form.name.trim(),
      description: form.description.trim(),
      environment: form.environment.trim(),
      owner: form.owner.trim(),
      repoUrl: form.repoUrl.trim(),
      localPath: form.localPath.trim(),
      prodUrl: form.prodUrl.trim(),
      stagingUrl: form.stagingUrl.trim(),
      docsUrl: form.docsUrl.trim(),
      logsUrl: form.logsUrl.trim(),
      metricsUrl: form.metricsUrl.trim(),
      alertsUrl: form.alertsUrl.trim(),
      tags: form.tagsText
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean),
      commands: form.commands
        .map((c) => ({ label: c.label.trim(), command: c.command.trim() }))
        .filter((c) => c.command.length > 0),
      notes: form.notes,
    };

    try {
      const saved = form.id
        ? await api.services.update(form.id, payload)
        : await api.services.create(payload);
      setForm(null);
      await load();
      openDetail(saved.id);
      ui.toast(
        form.id
          ? t('Updated "{name}"', 'Actualizado "{name}"', { name: saved.name })
          : t('Added "{name}"', 'Añadido "{name}"', { name: saved.name }),
        'ok',
      );
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : t('Could not save service', 'No se pudo guardar el servicio'),
      );
    } finally {
      setSaving(false);
    }
  };

  const removeService = async (item: ServiceCatalogItem) => {
    const ok = await ui.confirm({
      title: t('Delete service', 'Eliminar servicio'),
      message: t(
        'Delete "{name}" from your service catalog?',
        '¿Eliminar "{name}" del catálogo de servicios?',
        { name: item.name },
      ),
      confirmLabel: t('Delete', 'Eliminar'),
      cancelLabel: t('Cancel', 'Cancelar'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.services.remove(item.id);
      if (selectedId === item.id) closeDetail();
      await load();
      ui.toast(t('Deleted "{name}"', 'Eliminado "{name}"', { name: item.name }));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not delete service', 'No se pudo eliminar el servicio'),
      );
    }
  };

  const updateCommand = (index: number, field: 'label' | 'command', value: string) => {
    setForm((current) => {
      if (!current) return current;
      const next = current.commands.map((cmd, idx) =>
        idx === index ? { ...cmd, [field]: value } : cmd,
      );
      return { ...current, commands: next };
    });
  };

  if (dashboardService) {
    const serviceTask: Task = {
      id: dashboardService.id,
      title: dashboardService.name,
      description: dashboardService.description,
      serviceId: dashboardService.id,
      dashboards: dashboardService.dashboards,
      jiraTickets: [],
      prs: [],
      createdAt: dashboardService.createdAt,
      updatedAt: dashboardService.updatedAt,
    };
    return (
      <DashboardView
        key={dashboardService.id}
        task={serviceTask}
        onBack={() => setDashboardService(null)}
        backLabel={t('Services', 'Servicios')}
        showTaskActions={false}
        onPersistDashboards={async (dashboards) => {
          const updated = await api.services.update(
            dashboardService.id,
            toServiceInput(dashboardService, dashboards),
          );
          setServices((current) =>
            current.map((item) => (item.id === updated.id ? updated : item)),
          );
          setDashboardService(updated);
        }}
        onRunBlock={(blockId) => api.services.runBlock(dashboardService.id, blockId)}
      />
    );
  }

  return (
    <div className="svc-page">
      <div className="svc-bar">
        <div className="svc-bar-left">
          <div className="svc-search">
            <Icon name="search" width={13} height={13} />
            <input
              value={search}
              placeholder={t(
                'Search services, owners, environments, tags, or paths…',
                'Buscar servicios, responsables, entornos, etiquetas o rutas…',
              )}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search && (
              <button
                type="button"
                className="svc-search-clear"
                onClick={() => setSearch('')}
                aria-label={t('Clear search', 'Limpiar búsqueda')}
              >
                <Icon name="x" width={11} height={11} />
              </button>
            )}
          </div>

          {environments.length > 1 && (
            <select
              className="svc-env-select"
              aria-label={t('Filter by environment', 'Filtrar por entorno')}
              value={activeEnv}
              onChange={(event) => setActiveEnv(event.target.value)}
            >
              <option value="">{t('All environments', 'Todos los entornos')}</option>
              {environments.map((env) => (
                <option key={env} value={env}>
                  {env}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="svc-bar-right">
          <span className="svc-count mono">
            {filtered.length === services.length
              ? `${services.length} ${
                  services.length === 1 ? t('service', 'servicio') : t('services', 'servicios')
                }`
              : `${filtered.length} / ${services.length}`}
          </span>

          <div className="svc-view-toggle" role="group" aria-label={t('View mode', 'Vista')}>
            <button
              type="button"
              className={viewMode === 'grid' ? 'is-active' : undefined}
              title={t('Grid view', 'Vista de tarjetas')}
              aria-label={t('Grid view', 'Vista de tarjetas')}
              onClick={() => setViewMode('grid')}
            >
              <Icon name="catalog" width={13} height={13} />
            </button>
            <button
              type="button"
              className={viewMode === 'list' ? 'is-active' : undefined}
              title={t('List view', 'Vista de lista')}
              aria-label={t('List view', 'Vista de lista')}
              onClick={() => setViewMode('list')}
            >
              <Icon name="table" width={13} height={13} />
            </button>
          </div>

          <button className="btn btn-sm btn-primary svc-new-btn" type="button" onClick={openCreate}>
            <Icon name="plus" width={13} height={13} />
            <span>{t('New service', 'Nuevo servicio')}</span>
          </button>
        </div>
      </div>

      {tagCounts.length > 0 && (
        <div className="svc-tag-bar">
          <button
            type="button"
            className={`svc-tag-pill${activeTag === '' ? ' is-active' : ''}`}
            onClick={() => setActiveTag('')}
          >
            <span>{t('All', 'Todos')}</span>
            <span className="mono">{services.length}</span>
          </button>
          {tagCounts.map(([tag, count]) => (
            <button
              key={tag}
              type="button"
              className={`svc-tag-pill${activeTag === tag ? ' is-active' : ''}`}
              onClick={() => setActiveTag(activeTag === tag ? '' : tag)}
            >
              <span>{tag}</span>
              <span className="mono">{count}</span>
            </button>
          ))}
        </div>
      )}

      {error && <div className="alert">{error}</div>}

      {loading ? (
        <div className="svc-grid">
          <div className="svc-card svc-skeleton-card">
            <Skeleton lines={4} />
          </div>
          <div className="svc-card svc-skeleton-card">
            <Skeleton lines={4} />
          </div>
          <div className="svc-card svc-skeleton-card">
            <Skeleton lines={4} />
          </div>
        </div>
      ) : services.length === 0 ? (
        <div className="svc-empty-surface">
          <EmptyState
            icon="catalog"
            title={t('No services in your catalog yet', 'Aún no hay servicios en tu catálogo')}
            description={t(
              'Keep repositories, prod/staging URLs, observability links, local workspaces, runbooks, and dashboards in one directory.',
              'Centraliza repositorios, URLs de prod/staging, enlaces de observabilidad, rutas locales, runbooks y paneles en un solo directorio.',
            )}
            action={
              <button className="btn btn-primary" type="button" onClick={openCreate}>
                <Icon name="plus" width={13} height={13} />
                {t('Add your first service', 'Añade tu primer servicio')}
              </button>
            }
          />
        </div>
      ) : filtered.length === 0 ? (
        <div className="svc-empty-surface">
          <EmptyState
            icon="search"
            title={t('No matching services', 'No hay servicios coincidentes')}
            description={t(
              'Try clearing your search, environment, or tag filter.',
              'Prueba limpiando la búsqueda o los filtros de entorno y etiqueta.',
            )}
            action={
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => {
                  setSearch('');
                  setActiveTag('');
                  setActiveEnv('');
                }}
              >
                {t('Clear filters', 'Limpiar filtros')}
              </button>
            }
          />
        </div>
      ) : viewMode === 'grid' ? (
        <div className="svc-grid">
          {filtered.map((item) => {
            const links = serviceLinks(item, t);
            return (
              <article
                key={item.id}
                className={`svc-card${selectedId === item.id ? ' is-selected' : ''}`}
              >
                <div className="svc-card-head">
                  <button
                    type="button"
                    className="svc-card-identity"
                    onClick={() => openDetail(item.id)}
                  >
                    <span className="svc-monogram mono">{serviceInitials(item.name)}</span>
                    <span className="svc-card-title-wrap">
                      <strong>{item.name}</strong>
                      <span className="svc-card-sub">
                        {item.owner && <span>{item.owner}</span>}
                        {item.owner && item.environment && <span>·</span>}
                        {item.environment && <span className="mono">{item.environment}</span>}
                      </span>
                    </span>
                  </button>

                  <div className="svc-card-head-actions">
                    <button
                      className="btn btn-sm svc-dash-btn"
                      type="button"
                      onClick={() => openDashboard(item)}
                      title={t('Open service dashboard', 'Abrir panel del servicio')}
                    >
                      <Icon name="layers" width={12} height={12} />
                      <span>{t('Dashboard', 'Panel')}</span>
                    </button>
                    <button
                      className="svc-icon-btn"
                      type="button"
                      title={t('Edit service', 'Editar servicio')}
                      aria-label={t('Edit service', 'Editar servicio')}
                      onClick={() => openEdit(item)}
                    >
                      <Icon name="edit" width={13} height={13} />
                    </button>
                  </div>
                </div>

                {item.description && <p className="svc-card-desc">{item.description}</p>}

                {links.length > 0 && (
                  <div className="svc-links">
                    {links.map((link) => (
                      <a
                        key={link.id}
                        className={`svc-link-chip is-${link.id}`}
                        href={link.url}
                        target="_blank"
                        rel="noreferrer"
                        title={link.url}
                      >
                        <Icon name={link.icon} width={13} height={13} />
                        <span>{link.label}</span>
                      </a>
                    ))}
                  </div>
                )}

                {item.localPath && (
                  <div className="svc-local-strip">
                    <Icon name="folder" width={12} height={12} className="svc-local-ic" />
                    <code className="mono" title={item.localPath}>
                      {item.localPath}
                    </code>
                    <div className="svc-local-btns">
                      <a
                        className="svc-mini-link"
                        href={vscodeHref(item.localPath)}
                        title={t('Open in VS Code', 'Abrir en VS Code')}
                      >
                        VS Code
                      </a>
                      <button
                        type="button"
                        className="svc-mini-icon"
                        title={t('Copy path', 'Copiar ruta')}
                        aria-label={t('Copy path', 'Copiar ruta')}
                        onClick={() => void copyText(t('path', 'ruta'), item.localPath)}
                      >
                        <Icon name="copy" width={11} height={11} />
                      </button>
                    </div>
                  </div>
                )}

                {item.commands.length > 0 && (
                  <div className="svc-cmds">
                    {item.commands.slice(0, 2).map((cmd, idx) => (
                      <div className="svc-cmd-row" key={`${item.id}-cmd-${idx}`}>
                        {cmd.label && <span className="svc-cmd-label">{cmd.label}</span>}
                        <code className="mono" title={cmd.command}>
                          {cmd.command}
                        </code>
                        <button
                          type="button"
                          className="svc-mini-icon"
                          title={t('Copy command', 'Copiar comando')}
                          aria-label={t('Copy command', 'Copiar comando')}
                          onClick={() =>
                            void copyText(cmd.label || t('command', 'comando'), cmd.command)
                          }
                        >
                          <Icon name="copy" width={11} height={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="svc-card-foot">
                  <div className="svc-card-tags">
                    {item.tags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        className={`svc-tag-chip${activeTag === tag ? ' is-active' : ''}`}
                        onClick={() => setActiveTag(activeTag === tag ? '' : tag)}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    className="svc-detail-trigger"
                    onClick={() => openDetail(item.id)}
                  >
                    <span>
                      {item.notes || item.commands.length > 2
                        ? t('Runbook & details', 'Runbook y detalles')
                        : t('Details', 'Detalles')}
                    </span>
                    <Icon name="arrow-right" width={12} height={12} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="svc-list-surface">
          {filtered.map((item) => {
            const links = serviceLinks(item, t);
            return (
              <div
                key={item.id}
                className={`svc-list-row${selectedId === item.id ? ' is-selected' : ''}`}
              >
                <button
                  type="button"
                  className="svc-list-identity"
                  onClick={() => openDetail(item.id)}
                >
                  <span className="svc-monogram mono">{serviceInitials(item.name)}</span>
                  <span className="svc-list-text">
                    <span className="svc-list-title">
                      <strong>{item.name}</strong>
                      {item.environment && (
                        <span className="svc-env-pill mono">{item.environment}</span>
                      )}
                      {item.owner && <span className="svc-list-owner">{item.owner}</span>}
                    </span>
                    {item.description && <small>{item.description}</small>}
                  </span>
                </button>

                <div className="svc-list-links">
                  {links.slice(0, 4).map((link) => (
                    <a
                      key={link.id}
                      className={`svc-link-chip is-${link.id}`}
                      href={link.url}
                      target="_blank"
                      rel="noreferrer"
                      title={link.url}
                    >
                      <Icon name={link.icon} width={13} height={13} />
                      <span>{link.label}</span>
                    </a>
                  ))}
                  {links.length > 4 && (
                    <span className="svc-more-count mono">+{links.length - 4}</span>
                  )}
                </div>

                <div className="svc-list-actions">
                  {item.localPath && (
                    <a
                      className="btn btn-sm"
                      href={vscodeHref(item.localPath)}
                      title={item.localPath}
                    >
                      VS Code
                    </a>
                  )}
                  <button
                    className="btn btn-sm svc-dash-btn"
                    type="button"
                    onClick={() => openDashboard(item)}
                  >
                    <Icon name="layers" width={12} height={12} />
                    <span>{t('Dashboard', 'Panel')}</span>
                  </button>
                  <button
                    className="svc-icon-btn"
                    type="button"
                    title={t('Edit', 'Editar')}
                    aria-label={t('Edit', 'Editar')}
                    onClick={() => openEdit(item)}
                  >
                    <Icon name="edit" width={13} height={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Slide-over Service Detail & Runbook Drawer */}
      {selected && !form && (
        <div className="drawer-backdrop" onClick={closeDetail}>
          <aside
            className="drawer svc-drawer"
            onClick={(event) => event.stopPropagation()}
            aria-label={selected.name}
          >
            <header className="drawer-head">
              <div className="svc-drawer-head-left">
                <span className="svc-monogram is-lg mono">{serviceInitials(selected.name)}</span>
                <div className="svc-drawer-title">
                  <h2>{selected.name}</h2>
                  {selected.description && <p className="muted">{selected.description}</p>}
                </div>
              </div>
              <div className="svc-drawer-head-actions">
                <button
                  className="btn btn-sm btn-primary svc-dash-btn"
                  type="button"
                  onClick={() => openDashboard(selected)}
                >
                  <Icon name="layers" width={12} height={12} />
                  <span>{t('Dashboard', 'Panel')}</span>
                </button>
                <button
                  className="svc-icon-btn"
                  type="button"
                  title={t('Edit', 'Editar')}
                  aria-label={t('Edit', 'Editar')}
                  onClick={() => openEdit(selected)}
                >
                  <Icon name="edit" width={13} height={13} />
                </button>
                <button
                  className="svc-icon-btn is-danger"
                  type="button"
                  title={t('Delete', 'Eliminar')}
                  aria-label={t('Delete', 'Eliminar')}
                  onClick={() => void removeService(selected)}
                >
                  <Icon name="trash" width={13} height={13} />
                </button>
                <button
                  className="icon-btn"
                  type="button"
                  onClick={closeDetail}
                  aria-label={t('Close', 'Cerrar')}
                >
                  <Icon name="x" width={14} height={14} />
                </button>
              </div>
            </header>

            <div className="svc-drawer-body">
              <div className="svc-meta-strip">
                <div className="svc-meta-cell">
                  <span>{t('Owner / Team', 'Responsable / Equipo')}</span>
                  <strong>{selected.owner || '—'}</strong>
                </div>
                <div className="svc-meta-cell">
                  <span>{t('Environment', 'Entorno')}</span>
                  <strong className="mono">{selected.environment || '—'}</strong>
                </div>
              </div>

              {selected.tags.length > 0 && (
                <div className="svc-drawer-section">
                  <h3>{t('Tags', 'Etiquetas')}</h3>
                  <div className="svc-card-tags">
                    {selected.tags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        className="svc-tag-chip"
                        onClick={() => {
                          setActiveTag(tag);
                          closeDetail();
                        }}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {serviceLinks(selected, t).length > 0 && (
                <div className="svc-drawer-section">
                  <h3>{t('Quick links', 'Enlaces rápidos')}</h3>
                  <div className="svc-drawer-links">
                    {serviceLinks(selected, t).map((link) => (
                      <a
                        key={link.id}
                        className={`svc-drawer-link-tile is-${link.id}`}
                        href={link.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <Icon name={link.icon} width={14} height={14} />
                        <span className="svc-drawer-link-text">
                          <strong>{link.label}</strong>
                          <small className="mono">{safeHost(link.url)}</small>
                        </span>
                        <Icon name="external" width={12} height={12} className="svc-ext-ic" />
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {selected.localPath && (
                <div className="svc-drawer-section">
                  <h3>{t('Local workspace', 'Espacio de trabajo local')}</h3>
                  <div className="svc-local-strip is-drawer">
                    <Icon name="folder" width={13} height={13} className="svc-local-ic" />
                    <code className="mono">{selected.localPath}</code>
                    <div className="svc-local-btns">
                      <a className="btn btn-sm" href={vscodeHref(selected.localPath)}>
                        VS Code
                      </a>
                      <button
                        className="btn btn-sm"
                        type="button"
                        onClick={() => void copyText(t('path', 'ruta'), selected.localPath)}
                      >
                        {t('Copy', 'Copiar')}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {selected.commands.length > 0 && (
                <div className="svc-drawer-section">
                  <h3>{t('Frequent commands', 'Comandos frecuentes')}</h3>
                  <div className="svc-cmds">
                    {selected.commands.map((cmd, idx) => (
                      <div className="svc-cmd-row is-drawer" key={`detail-cmd-${idx}`}>
                        {cmd.label && <span className="svc-cmd-label">{cmd.label}</span>}
                        <code className="mono">{cmd.command}</code>
                        <button
                          className="svc-mini-icon"
                          type="button"
                          title={t('Copy command', 'Copiar comando')}
                          onClick={() =>
                            void copyText(cmd.label || t('command', 'comando'), cmd.command)
                          }
                        >
                          <Icon name="copy" width={12} height={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {selected.notes && (
                <div className="svc-drawer-section">
                  <div className="svc-drawer-section-head">
                    <h3>{t('Runbook / Notes', 'Runbook / Notas')}</h3>
                    <button
                      className="btn btn-sm"
                      type="button"
                      onClick={() => void copyText(t('notes', 'notas'), selected.notes)}
                    >
                      <Icon name="copy" width={11} height={11} />
                      <span>{t('Copy', 'Copiar')}</span>
                    </button>
                  </div>
                  <pre className="svc-runbook-pre mono">{selected.notes}</pre>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Create / Edit Service Modal */}
      {form && (
        <div className="modal-backdrop" onMouseDown={() => !saving && setForm(null)}>
          <div
            className="move-dialog service-dialog svc-form-dialog"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="move-dialog-head">
              <div className="move-dialog-title">
                <strong>
                  {form.id
                    ? t('Edit {name}', 'Editar {name}', { name: form.name })
                    : t('New service', 'Nuevo servicio')}
                </strong>
                <span className="muted">
                  {t('Saved locally in SQLite.', 'Guardado localmente en SQLite.')}
                </span>
              </div>
              <button
                className="icon-btn"
                type="button"
                onClick={() => setForm(null)}
                aria-label={t('Close', 'Cerrar')}
              >
                <Icon name="x" width={14} height={14} />
              </button>
            </div>

            <form
              className="move-dialog-body move-form"
              onSubmit={(event) => {
                event.preventDefault();
                void saveForm();
              }}
            >
              <div className="svc-form-group">
                <h3>{t('Identity', 'Identidad')}</h3>
                <div className="form-grid">
                  <label className="field">
                    <span>{t('Name *', 'Nombre *')}</span>
                    <input
                      required
                      autoFocus
                      maxLength={120}
                      value={form.name}
                      placeholder="payments-api"
                      onChange={(event) => setForm({ ...form, name: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>{t('Owner / Team', 'Responsable / Equipo')}</span>
                    <input
                      maxLength={120}
                      value={form.owner}
                      placeholder="Core Platform"
                      onChange={(event) => setForm({ ...form, owner: event.target.value })}
                    />
                  </label>

                  <label className="field full">
                    <span>{t('Description', 'Descripción')}</span>
                    <input
                      maxLength={400}
                      value={form.description}
                      placeholder={t(
                        'Handles checkout and Stripe webhooks',
                        'Gestiona el checkout y los webhooks de Stripe',
                      )}
                      onChange={(event) => setForm({ ...form, description: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>{t('Environment / Runtime', 'Entorno / Runtime')}</span>
                    <input
                      value={form.environment}
                      placeholder="EKS · us-east-1"
                      onChange={(event) => setForm({ ...form, environment: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>{t('Tags (comma-separated)', 'Etiquetas (separadas por comas)')}</span>
                    <input
                      value={form.tagsText}
                      placeholder="backend, node, critical"
                      onChange={(event) => setForm({ ...form, tagsText: event.target.value })}
                    />
                  </label>
                </div>
              </div>

              <div className="svc-form-group">
                <h3>{t('Workspace & Links', 'Workspace y enlaces')}</h3>
                <div className="form-grid">
                  <label className="field">
                    <span>{t('Local path (VS Code)', 'Ruta local (VS Code)')}</span>
                    <input
                      className="mono"
                      value={form.localPath}
                      placeholder="/Users/me/projects/payments-api"
                      onChange={(event) => setForm({ ...form, localPath: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>{t('Repository URL', 'URL del repositorio')}</span>
                    <input
                      value={form.repoUrl}
                      placeholder="https://github.com/org/payments-api"
                      onChange={(event) => setForm({ ...form, repoUrl: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>{t('Production URL', 'URL de producción')}</span>
                    <input
                      value={form.prodUrl}
                      placeholder="https://api.example.com"
                      onChange={(event) => setForm({ ...form, prodUrl: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>{t('Staging URL', 'URL de staging')}</span>
                    <input
                      value={form.stagingUrl}
                      placeholder="https://staging.api.example.com"
                      onChange={(event) => setForm({ ...form, stagingUrl: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>{t('Docs / Swagger URL', 'URL de docs / Swagger')}</span>
                    <input
                      value={form.docsUrl}
                      placeholder="https://api.example.com/docs"
                      onChange={(event) => setForm({ ...form, docsUrl: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>{t('Logs / Sentry URL', 'URL de logs / Sentry')}</span>
                    <input
                      value={form.logsUrl}
                      placeholder="https://sentry.io/..."
                      onChange={(event) => setForm({ ...form, logsUrl: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>{t('Metrics / Grafana URL', 'URL de métricas / Grafana')}</span>
                    <input
                      value={form.metricsUrl}
                      placeholder="https://grafana.internal/..."
                      onChange={(event) => setForm({ ...form, metricsUrl: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>{t('Alerts / PagerDuty URL', 'URL de alertas / PagerDuty')}</span>
                    <input
                      value={form.alertsUrl}
                      placeholder="https://alerts.internal/..."
                      onChange={(event) => setForm({ ...form, alertsUrl: event.target.value })}
                    />
                  </label>
                </div>
              </div>

              <div className="svc-form-group">
                <div className="svc-form-group-head">
                  <h3>{t('Frequent commands', 'Comandos frecuentes')}</h3>
                  <button
                    className="btn btn-sm"
                    type="button"
                    onClick={() =>
                      setForm({
                        ...form,
                        commands: [...form.commands, { label: '', command: '' }],
                      })
                    }
                  >
                    <Icon name="plus" width={11} height={11} />
                    <span>{t('Command', 'Comando')}</span>
                  </button>
                </div>
                <div className="http-headers">
                  {form.commands.map((cmd, idx) => (
                    <div className="http-header-row" key={idx}>
                      <input
                        value={cmd.label}
                        placeholder={t('Label (e.g. Tail logs)', 'Etiqueta (ej. Tail logs)')}
                        onChange={(event) => updateCommand(idx, 'label', event.target.value)}
                      />
                      <input
                        className="mono"
                        value={cmd.command}
                        placeholder="kubectl logs -f deploy/payments-api"
                        onChange={(event) => updateCommand(idx, 'command', event.target.value)}
                      />
                      <button
                        className="http-header-remove"
                        type="button"
                        title={t('Remove command', 'Eliminar comando')}
                        onClick={() =>
                          setForm({
                            ...form,
                            commands:
                              form.commands.length === 1
                                ? [{ label: '', command: '' }]
                                : form.commands.filter((_, pos) => pos !== idx),
                          })
                        }
                      >
                        <Icon name="x" width={12} height={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="svc-form-group">
                <h3>{t('Runbook / Notes', 'Runbook / Notas')}</h3>
                <textarea
                  className="service-notes-input mono"
                  rows={4}
                  value={form.notes}
                  placeholder={t(
                    'Deployment notes, gotchas, debugging steps…',
                    'Notas de despliegue, advertencias, pasos de depuración…',
                  )}
                  onChange={(event) => setForm({ ...form, notes: event.target.value })}
                />
              </div>

              {formError && <div className="alert">{formError}</div>}

              <div className="move-dialog-actions">
                <button className="btn" type="button" onClick={() => setForm(null)}>
                  {t('Cancel', 'Cancelar')}
                </button>
                <button className="btn btn-primary" type="submit" disabled={saving}>
                  {saving
                    ? t('Saving…', 'Guardando…')
                    : form.id
                      ? t('Save changes', 'Guardar cambios')
                      : t('Create service', 'Crear servicio')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
