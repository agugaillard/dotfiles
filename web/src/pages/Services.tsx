import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { EmptyState, PageHeader, Skeleton } from '../components';
import { Icon } from '../icons';
import { useUI } from '../ui';
import {
  api,
  type ServiceCatalogInput,
  type ServiceCatalogItem,
  type ServiceCommand,
  type Task,
} from '../lib/api';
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

function serviceLinks(service: ServiceCatalogItem): { label: string; url: string }[] {
  const list: { label: string; url: string }[] = [];
  if (service.prodUrl) list.push({ label: 'Prod', url: service.prodUrl });
  if (service.stagingUrl) list.push({ label: 'Staging', url: service.stagingUrl });
  if (service.repoUrl) list.push({ label: 'Repo', url: service.repoUrl });
  if (service.docsUrl) list.push({ label: 'Docs', url: service.docsUrl });
  if (service.logsUrl) list.push({ label: 'Logs', url: service.logsUrl });
  if (service.metricsUrl) list.push({ label: 'Metrics', url: service.metricsUrl });
  if (service.alertsUrl) list.push({ label: 'Alerts', url: service.alertsUrl });
  return list;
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
  const ui = useUI();
  const [searchParams, setSearchParams] = useSearchParams();
  const [services, setServices] = useState<ServiceCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [activeTag, setActiveTag] = useState('');

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [dashboardService, setDashboardService] = useState<ServiceCatalogItem | null>(
    null,
  );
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
      setError(err instanceof Error ? err.message : 'Could not load services');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!idParam || services.length === 0) return;
    const parsed = Number(idParam);
    if (Number.isInteger(parsed) && services.some((item) => item.id === parsed)) {
      setSelectedId(parsed);
    }
  }, [idParam, services]);

  const allTags = useMemo(() => {
    const tags = new Set<string>();
    for (const item of services) {
      for (const tag of item.tags) tags.add(tag);
    }
    return [...tags].sort((a, b) => a.localeCompare(b));
  }, [services]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return services.filter((item) => {
      if (activeTag && !item.tags.includes(activeTag)) return false;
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
  }, [services, search, activeTag]);

  const selected = useMemo(
    () => services.find((item) => item.id === selectedId) ?? null,
    [services, selectedId],
  );

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      ui.toast(`Copied ${label}`, 'ok');
    } catch {
      ui.toast('Could not copy to clipboard', 'danger');
    }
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
        .map((t) => t.trim())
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
      setSelectedId(saved.id);
      setSearchParams({ id: String(saved.id) }, { replace: true });
      ui.toast(form.id ? `Updated "${saved.name}"` : `Added "${saved.name}"`, 'ok');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save service');
    } finally {
      setSaving(false);
    }
  };

  const removeService = async (item: ServiceCatalogItem) => {
    const ok = await ui.confirm({
      title: 'Delete service',
      message: `Delete "${item.name}" from your service catalog?`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.services.remove(item.id);
      if (selectedId === item.id) {
        setSelectedId(null);
        setSearchParams({}, { replace: true });
      }
      await load();
      ui.toast(`Deleted "${item.name}"`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete service');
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
        backLabel="← Services"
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
        onRunBlock={(blockId) =>
          api.services.runBlock(dashboardService.id, blockId)
        }
      />
    );
  }

  return (
    <div className="services-page">
      <PageHeader
        icon="catalog"
        title="Service Catalog"
        subtitle="Your repos, links, local paths, and frequent runbook commands in one place."
        actions={
          <button className="btn btn-primary" type="button" onClick={openCreate}>
            + Service
          </button>
        }
      />

      {error && <div className="alert">{error}</div>}

      <div className="toolbar">
        <div className="toolbar-group">
          <label className="field grow">
            <span>Search</span>
            <input
              value={search}
              placeholder="Filter by name, owner, tag, or path…"
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          {allTags.length > 0 && (
            <label className="field">
              <span>Tag</span>
              <select value={activeTag} onChange={(event) => setActiveTag(event.target.value)}>
                <option value="">All tags</option>
                {allTags.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <span className="sql-hint">
          {filtered.length} of {services.length} service(s)
        </span>
      </div>

      {loading ? (
        <div className="service-grid mt">
          <div className="card">
            <Skeleton lines={4} />
          </div>
          <div className="card">
            <Skeleton lines={4} />
          </div>
          <div className="card">
            <Skeleton lines={4} />
          </div>
        </div>
      ) : services.length === 0 ? (
        <div className="mt">
          <EmptyState
            icon="catalog"
            title="No services in your catalog yet"
            description="Add your repositories, production/staging URLs, observability links, local paths for VS Code, and frequent runbook commands."
            action={
              <button className="btn btn-primary" type="button" onClick={openCreate}>
                + Add your first service
              </button>
            }
          />
        </div>
      ) : filtered.length === 0 ? (
        <div className="mt">
          <EmptyState
            icon="search"
            title="No matching services"
            description="Try clearing your search or tag filter."
            action={
              <button
                className="btn"
                type="button"
                onClick={() => {
                  setSearch('');
                  setActiveTag('');
                }}
              >
                Clear filters
              </button>
            }
          />
        </div>
      ) : (
        <div className="service-grid mt">
          {filtered.map((item) => {
            const links = serviceLinks(item);
            return (
              <article
                key={item.id}
                className={`card service-card${selectedId === item.id ? ' is-selected' : ''}`}
              >
                <div className="service-card-head">
                  <div className="service-card-title">
                    <button
                      type="button"
                      className="service-name-btn"
                      onClick={() => {
                        setSelectedId(item.id);
                        setSearchParams({ id: String(item.id) }, { replace: true });
                      }}
                    >
                      {item.name}
                    </button>
                    {item.owner && <span className="muted"> · {item.owner}</span>}
                  </div>
                  <div className="service-card-actions">
                    <button
                      className="btn btn-sm"
                      type="button"
                      onClick={() => openDashboard(item)}
                    >
                      Dashboard
                    </button>
                    <button className="btn btn-sm" type="button" onClick={() => openEdit(item)}>
                      Edit
                    </button>
                  </div>
                </div>

                {item.description && <p className="service-desc">{item.description}</p>}

                {item.tags.length > 0 && (
                  <div className="service-tags">
                    {item.tags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        className="badge badge-neutral service-tag-btn"
                        onClick={() => setActiveTag(activeTag === tag ? '' : tag)}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                )}

                {links.length > 0 && (
                  <div className="service-links">
                    {links.map((link) => (
                      <a
                        key={link.label}
                        className="service-link-chip"
                        href={link.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {link.label} ↗
                      </a>
                    ))}
                  </div>
                )}

                {item.localPath && (
                  <div className="service-local-row">
                    <code title={item.localPath}>{item.localPath}</code>
                    <div className="service-local-actions">
                      <a className="btn btn-sm" href={vscodeHref(item.localPath)}>
                        VS Code
                      </a>
                      <button
                        className="btn btn-sm"
                        type="button"
                        onClick={() => void copyText('path', item.localPath)}
                      >
                        Copy path
                      </button>
                    </div>
                  </div>
                )}

                {item.commands.length > 0 && (
                  <div className="service-commands-preview">
                    {item.commands.slice(0, 2).map((cmd, idx) => {
                      const key = `cmd-${item.id}-${idx}`;
                      return (
                        <div className="service-command-row" key={key}>
                          <span className="service-command-label">{cmd.label}</span>
                          <code title={cmd.command}>{cmd.command}</code>
                          <button
                            className="btn btn-sm"
                            type="button"
                            onClick={() => void copyText(cmd.label || 'command', cmd.command)}
                          >
                            Copy
                          </button>
                        </div>
                      );
                    })}
                    {item.commands.length > 2 && (
                      <button
                        type="button"
                        className="inline-link service-more-btn"
                        onClick={() => {
                          setSelectedId(item.id);
                          setSearchParams({ id: String(item.id) }, { replace: true });
                        }}
                      >
                        +{item.commands.length - 2} more command(s) / runbook
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {selected && !form && (
        <div
          className="modal-backdrop"
          onMouseDown={() => {
            setSelectedId(null);
            setSearchParams({}, { replace: true });
          }}
        >
          <div
            className="move-dialog service-dialog"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="move-dialog-head">
              <div className="move-dialog-title">
                <strong>{selected.name}</strong>
                {selected.description && <span className="muted">{selected.description}</span>}
              </div>
              <div className="service-card-actions">
                <button
                  className="btn btn-sm"
                  type="button"
                  onClick={() => openDashboard(selected)}
                >
                  Dashboard
                </button>
                <button className="btn btn-sm" type="button" onClick={() => openEdit(selected)}>
                  Edit
                </button>
                <button
                  className="btn btn-sm btn-danger"
                  type="button"
                  onClick={() => void removeService(selected)}
                >
                  Delete
                </button>
                <button
                  className="btn btn-sm"
                  type="button"
                  onClick={() => {
                    setSelectedId(null);
                    setSearchParams({}, { replace: true });
                  }}
                >
                  Close
                </button>
              </div>
            </div>

            <div className="move-dialog-body service-detail-body">
              <dl className="kv">
                <div>
                  <dt>Owner / Team</dt>
                  <dd>{selected.owner || '—'}</dd>
                </div>
                <div>
                  <dt>Environment</dt>
                  <dd>{selected.environment || '—'}</dd>
                </div>
              </dl>

              {selected.localPath && (
                <div className="service-detail-section">
                  <h3>Local workspace</h3>
                  <div className="service-local-row">
                    <code>{selected.localPath}</code>
                    <div className="service-local-actions">
                      <a className="btn btn-sm" href={vscodeHref(selected.localPath)}>
                        Open in VS Code
                      </a>
                      <button
                        className="btn btn-sm"
                        type="button"
                        onClick={() => void copyText('path', selected.localPath)}
                      >
                        Copy
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {serviceLinks(selected).length > 0 && (
                <div className="service-detail-section">
                  <h3>Links</h3>
                  <div className="service-links">
                    {serviceLinks(selected).map((link) => (
                      <a
                        key={link.label}
                        className="service-link-chip"
                        href={link.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {link.label} ↗
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {selected.commands.length > 0 && (
                <div className="service-detail-section">
                  <h3>Frequent commands</h3>
                  <div className="service-commands-preview">
                    {selected.commands.map((cmd, idx) => {
                      const key = `detail-cmd-${idx}`;
                      return (
                        <div className="service-command-row" key={key}>
                          <span className="service-command-label">{cmd.label}</span>
                          <code>{cmd.command}</code>
                          <button
                            className="btn btn-sm"
                            type="button"
                            onClick={() => void copyText(cmd.label || 'command', cmd.command)}
                          >
                            Copy
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {selected.notes && (
                <div className="service-detail-section">
                  <h3>Runbook / Notes</h3>
                  <pre className="http-response-body">{selected.notes}</pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {form && (
        <div className="modal-backdrop" onMouseDown={() => setForm(null)}>
          <div
            className="move-dialog service-dialog"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="move-dialog-head">
              <div className="move-dialog-title">
                <strong>{form.id ? `Edit ${form.name}` : 'New service'}</strong>
                <span className="muted">Saved locally in SQLite.</span>
              </div>
              <button className="btn btn-sm" type="button" onClick={() => setForm(null)}>
                Close
              </button>
            </div>

            <form
              className="move-dialog-body move-form"
              onSubmit={(event) => {
                event.preventDefault();
                void saveForm();
              }}
            >
              <div className="form-grid">
                <label className="field">
                  <span>Name *</span>
                  <input
                    required
                    maxLength={120}
                    value={form.name}
                    placeholder="payments-api"
                    onChange={(event) => setForm({ ...form, name: event.target.value })}
                  />
                </label>

                <label className="field">
                  <span>Owner / Team</span>
                  <input
                    maxLength={120}
                    value={form.owner}
                    placeholder="Core Platform"
                    onChange={(event) => setForm({ ...form, owner: event.target.value })}
                  />
                </label>

                <label className="field full">
                  <span>Description</span>
                  <input
                    maxLength={400}
                    value={form.description}
                    placeholder="Handles checkout and Stripe webhooks"
                    onChange={(event) => setForm({ ...form, description: event.target.value })}
                  />
                </label>

                <label className="field">
                  <span>Local path (for VS Code)</span>
                  <input
                    value={form.localPath}
                    placeholder="/home/user/projects/payments-api"
                    onChange={(event) => setForm({ ...form, localPath: event.target.value })}
                  />
                </label>

                <label className="field">
                  <span>Tags (comma-separated)</span>
                  <input
                    value={form.tagsText}
                    placeholder="backend, node, critical"
                    onChange={(event) => setForm({ ...form, tagsText: event.target.value })}
                  />
                </label>

                <label className="field">
                  <span>Repository URL</span>
                  <input
                    value={form.repoUrl}
                    placeholder="https://github.com/org/payments-api"
                    onChange={(event) => setForm({ ...form, repoUrl: event.target.value })}
                  />
                </label>

                <label className="field">
                  <span>Environment / Runtime</span>
                  <input
                    value={form.environment}
                    placeholder="EKS · us-east-1"
                    onChange={(event) => setForm({ ...form, environment: event.target.value })}
                  />
                </label>

                <label className="field">
                  <span>Production URL</span>
                  <input
                    value={form.prodUrl}
                    placeholder="https://api.example.com"
                    onChange={(event) => setForm({ ...form, prodUrl: event.target.value })}
                  />
                </label>

                <label className="field">
                  <span>Staging URL</span>
                  <input
                    value={form.stagingUrl}
                    placeholder="https://staging.api.example.com"
                    onChange={(event) => setForm({ ...form, stagingUrl: event.target.value })}
                  />
                </label>

                <label className="field">
                  <span>Docs / Swagger URL</span>
                  <input
                    value={form.docsUrl}
                    placeholder="https://api.example.com/docs"
                    onChange={(event) => setForm({ ...form, docsUrl: event.target.value })}
                  />
                </label>

                <label className="field">
                  <span>Logs / Sentry URL</span>
                  <input
                    value={form.logsUrl}
                    placeholder="https://sentry.io/..."
                    onChange={(event) => setForm({ ...form, logsUrl: event.target.value })}
                  />
                </label>

                <label className="field">
                  <span>Metrics / Grafana URL</span>
                  <input
                    value={form.metricsUrl}
                    placeholder="https://grafana.internal/..."
                    onChange={(event) => setForm({ ...form, metricsUrl: event.target.value })}
                  />
                </label>

                <label className="field">
                  <span>Alerts / PagerDuty URL</span>
                  <input
                    value={form.alertsUrl}
                    placeholder="https://alerts.internal/..."
                    onChange={(event) => setForm({ ...form, alertsUrl: event.target.value })}
                  />
                </label>
              </div>

              <div className="service-detail-section">
                <h3>Frequent commands</h3>
                <div className="http-headers">
                  {form.commands.map((cmd, idx) => (
                    <div className="http-header-row" key={idx}>
                      <input
                        value={cmd.label}
                        placeholder="Label (e.g. Tail logs)"
                        onChange={(event) => updateCommand(idx, 'label', event.target.value)}
                      />
                      <input
                        value={cmd.command}
                        placeholder="kubectl logs -f deploy/payments-api"
                        onChange={(event) => updateCommand(idx, 'command', event.target.value)}
                      />
                      <button
                        className="http-header-remove"
                        type="button"
                        title="Remove command"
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
                    + Command
                  </button>
                </div>
              </div>

              <label className="field">
                <span>Runbook / Notes</span>
                <textarea
                  className="service-notes-input"
                  rows={4}
                  value={form.notes}
                  placeholder="Deployment notes, gotchas, debugging steps…"
                  onChange={(event) => setForm({ ...form, notes: event.target.value })}
                />
              </label>

              {formError && <div className="alert">{formError}</div>}

              <div className="move-dialog-actions">
                <button className="btn" type="button" onClick={() => setForm(null)}>
                  Cancel
                </button>
                <button className="btn btn-primary" type="submit" disabled={saving}>
                  {saving ? 'Saving…' : form.id ? 'Save changes' : 'Create service'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
