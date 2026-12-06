import { useEffect, useMemo, useState } from 'react';
import { EmptyState, PageHeader } from '../components';
import { Icon, type IconName } from '../icons';
import { formatAge } from '../lib/api';
import {
  demoAutomations,
  readAutomations,
  scheduleLabel,
  weekdayLabel,
  WEEKDAY_OPTIONS,
  writeAutomations,
  type Automation,
  type AutomationKind,
  type AutomationSchedule,
  type SchedulePreset,
} from '../lib/automations';
import { useI18n, type I18nContextValue } from '../lib/i18n';
import { useUI } from '../ui';

type AutomationFilter = 'all' | 'active' | 'paused' | 'failing';

type FormState = {
  id: string | null;
  name: string;
  description: string;
  schedule: AutomationSchedule;
  kind: AutomationKind;
  target: string;
  enabled: boolean;
};

const emptySchedule: AutomationSchedule = {
  preset: 'weekdays',
  time: '09:00',
  weekday: 'mon',
  dayOfMonth: 1,
  cron: '0 9 * * 1-5',
};

const emptyForm: FormState = {
  id: null,
  name: '',
  description: '',
  schedule: { ...emptySchedule },
  kind: 'prompt',
  target: '',
  enabled: true,
};

const KIND_META: Record<
  AutomationKind,
  { icon: IconName; label: [string, string] }
> = {
  prompt: { icon: 'sparkles', label: ['Prompt', 'Prompt'] },
  command: { icon: 'terminal', label: ['Command', 'Comando'] },
  http: { icon: 'http', label: ['HTTP request', 'Request HTTP'] },
};

const PRESET_LABELS: Record<SchedulePreset, [string, string]> = {
  daily: ['Every day', 'Todos los días'],
  weekdays: ['Weekdays', 'Días hábiles'],
  weekly: ['Weekly', 'Semanal'],
  monthly: ['Monthly', 'Mensual'],
  custom: ['Custom cron', 'Cron personalizado'],
};

function lastRunLabel(item: Automation, t: I18nContextValue['t']): string {
  if (!item.lastRunAt) return t('Never run', 'Nunca ejecutada');
  const seconds = Math.max(
    0,
    Math.round((Date.now() - new Date(item.lastRunAt).getTime()) / 1000),
  );
  if (seconds < 45) return t('Ran just now', 'Ejecutada recién');
  return t('Last run {age} ago', 'Última ejecución hace {age}', {
    age: formatAge(seconds),
  });
}

export default function Automations() {
  const { t } = useI18n();
  const ui = useUI();
  const [automations, setAutomations] = useState<Automation[]>(
    () => readAutomations() ?? demoAutomations(t),
  );
  const [filter, setFilter] = useState<AutomationFilter>('all');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    writeAutomations(automations);
  }, [automations]);

  const stats = useMemo(() => {
    let active = 0;
    let paused = 0;
    let failing = 0;
    for (const automation of automations) {
      if (automation.enabled) active += 1;
      else paused += 1;
      if (automation.lastStatus === 'error') failing += 1;
    }
    return { total: automations.length, active, paused, failing };
  }, [automations]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return automations.filter((automation) => {
      if (filter === 'active' && !automation.enabled) return false;
      if (filter === 'paused' && automation.enabled) return false;
      if (filter === 'failing' && automation.lastStatus !== 'error') return false;
      if (!query) return true;
      return `${automation.name} ${automation.description} ${automation.target}`
        .toLowerCase()
        .includes(query);
    });
  }, [automations, filter, search]);

  const openCreate = () => {
    setForm({ ...emptyForm, schedule: { ...emptySchedule } });
  };

  const openEdit = (automation: Automation) => {
    setForm({
      id: automation.id,
      name: automation.name,
      description: automation.description,
      schedule: { ...automation.schedule },
      kind: automation.kind,
      target: automation.target,
      enabled: automation.enabled,
    });
  };

  const closeForm = () => {
    if (!saving) setForm(null);
  };

  const updateSchedule = (patch: Partial<AutomationSchedule>) => {
    setForm((current) =>
      current ? { ...current, schedule: { ...current.schedule, ...patch } } : current,
    );
  };

  const save = () => {
    if (!form || !form.name.trim() || !form.target.trim()) return;
    if (form.schedule.preset === 'custom' && !form.schedule.cron.trim()) return;
    setSaving(true);
    const existing = form.id
      ? automations.find((automation) => automation.id === form.id) ?? null
      : null;
    const next: Automation = {
      id: existing?.id ?? `auto-${Date.now()}`,
      name: form.name.trim(),
      description: form.description.trim(),
      schedule: {
        ...form.schedule,
        dayOfMonth: Math.min(31, Math.max(1, Number(form.schedule.dayOfMonth) || 1)),
      },
      kind: form.kind,
      target: form.target.trim(),
      enabled: form.enabled,
      lastRunAt: existing?.lastRunAt ?? null,
      lastStatus: existing?.lastStatus ?? null,
      runCount: existing?.runCount ?? 0,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    setAutomations((current) =>
      existing
        ? current.map((automation) => (automation.id === next.id ? next : automation))
        : [next, ...current],
    );
    setSaving(false);
    setForm(null);
    ui.toast(
      existing
        ? t('Automation updated', 'Automatización actualizada')
        : t('Automation created', 'Automatización creada'),
      'ok',
    );
  };

  const toggle = (automation: Automation) => {
    setAutomations((current) =>
      current.map((item) =>
        item.id === automation.id ? { ...item, enabled: !item.enabled } : item,
      ),
    );
  };

  const runNow = (automation: Automation) => {
    setAutomations((current) =>
      current.map((item) =>
        item.id === automation.id
          ? {
              ...item,
              lastRunAt: new Date().toISOString(),
              lastStatus: 'ok',
              runCount: item.runCount + 1,
            }
          : item,
      ),
    );
    ui.toast(
      t('Simulated run: "{name}"', 'Ejecución simulada: "{name}"', {
        name: automation.name,
      }),
      'ok',
    );
  };

  const remove = async (automation: Automation) => {
    const ok = await ui.confirm({
      title: t('Delete automation', 'Eliminar automatización'),
      message: t('Delete "{name}"?', '¿Eliminar "{name}"?', {
        name: automation.name,
      }),
      confirmLabel: t('Delete', 'Eliminar'),
      cancelLabel: t('Cancel', 'Cancelar'),
      danger: true,
    });
    if (!ok) return;
    setAutomations((current) =>
      current.filter((item) => item.id !== automation.id),
    );
    ui.toast(t('Automation deleted', 'Automatización eliminada'));
  };

  const targetLabel =
    form?.kind === 'command'
      ? t('Command', 'Comando')
      : form?.kind === 'http'
        ? t('URL', 'URL')
        : t('Prompt', 'Prompt');

  return (
    <div className="automations-page">
      <PageHeader
        icon="clock"
        title={t('Automations', 'Automatizaciones')}
        subtitle={t(
          'Scheduled prompts, commands, and requests that keep your workflow moving.',
          'Prompts, comandos y requests programados para mantener tu flujo en marcha.',
        )}
        actions={
          <button className="btn btn-primary" type="button" onClick={openCreate}>
            <Icon name="plus" width={13} height={13} />
            {t('New automation', 'Nueva automatización')}
          </button>
        }
      />

      <div className="automation-stats">
        <div className="automation-stat">
          <span className="automation-stat-label">{t('Total', 'Total')}</span>
          <strong className="automation-stat-value">{stats.total}</strong>
        </div>
        <div className="automation-stat">
          <span className="automation-stat-label">{t('Active', 'Activas')}</span>
          <strong className="automation-stat-value is-ok">{stats.active}</strong>
        </div>
        <div className="automation-stat">
          <span className="automation-stat-label">{t('Paused', 'Pausadas')}</span>
          <strong className="automation-stat-value">{stats.paused}</strong>
        </div>
        <div className="automation-stat">
          <span className="automation-stat-label">{t('Failing', 'Con fallas')}</span>
          <strong className={`automation-stat-value${stats.failing ? ' is-bad' : ''}`}>
            {stats.failing}
          </strong>
        </div>
      </div>

      <div className="toolbar automation-toolbar">
        <div className="toolbar-group">
          <label className="field grow">
            <span>{t('Search', 'Buscar')}</span>
            <input
              value={search}
              placeholder={t(
                'Filter by name or target…',
                'Filtrar por nombre o destino…',
              )}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
        <span className="sql-hint">
          {t('{shown} of {total} automation(s)', '{shown} de {total} automatización(es)', {
            shown: filtered.length,
            total: automations.length,
          })}
        </span>
      </div>

      <div className="tabs" role="tablist" aria-label={t('Automation filters', 'Filtros de automatizaciones')}>
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'all'}
          className={`tab${filter === 'all' ? ' is-active' : ''}`}
          onClick={() => setFilter('all')}
        >
          {t('All', 'Todas')} <span className="tab-count">{stats.total}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'active'}
          className={`tab${filter === 'active' ? ' is-active' : ''}`}
          onClick={() => setFilter('active')}
        >
          {t('Active', 'Activas')} <span className="tab-count">{stats.active}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'paused'}
          className={`tab${filter === 'paused' ? ' is-active' : ''}`}
          onClick={() => setFilter('paused')}
        >
          {t('Paused', 'Pausadas')} <span className="tab-count">{stats.paused}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'failing'}
          className={`tab${filter === 'failing' ? ' is-active' : ''}`}
          onClick={() => setFilter('failing')}
        >
          {t('Failing', 'Con fallas')} <span className="tab-count">{stats.failing}</span>
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="mt">
          <EmptyState
            icon="clock"
            title={
              automations.length === 0
                ? t('No automations yet', 'Aún no hay automatizaciones')
                : t('No automations match this filter', 'Ninguna automatización coincide con este filtro')
            }
            description={
              automations.length === 0
                ? t(
                    'Create a scheduled prompt, command, or HTTP request and keep it running from here.',
                    'Creá un prompt, comando o request HTTP programado y mantenelo funcionando desde acá.',
                  )
                : t(
                    'Try another filter or clear the search.',
                    'Probá otro filtro o limpiá la búsqueda.',
                  )
            }
            action={
              automations.length === 0 ? (
                <button className="btn btn-primary" type="button" onClick={openCreate}>
                  {t('Create your first automation', 'Creá tu primera automatización')}
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="automation-grid mt">
          {filtered.map((automation) => {
            const kind = KIND_META[automation.kind];
            return (
              <article
                key={automation.id}
                className={`automation-card${automation.enabled ? '' : ' is-paused'}`}
              >
                <div className="automation-card-head">
                  <span className="automation-icon">
                    <Icon name={kind.icon} width={16} height={16} />
                  </span>
                  <div className="automation-title">
                    <strong>{automation.name}</strong>
                    <span>{automation.description || t(kind.label[0], kind.label[1])}</span>
                  </div>
                  <label
                    className="automation-switch"
                    title={
                      automation.enabled
                        ? t('Pause automation', 'Pausar automatización')
                        : t('Enable automation', 'Activar automatización')
                    }
                  >
                    <input
                      type="checkbox"
                      checked={automation.enabled}
                      aria-label={
                        automation.enabled
                          ? t('Pause automation', 'Pausar automatización')
                          : t('Enable automation', 'Activar automatización')
                      }
                      onChange={() => toggle(automation)}
                    />
                    <span />
                  </label>
                </div>

                <div className="automation-meta">
                  <span
                    className={`badge ${
                      automation.enabled ? 'badge-ok' : 'badge-neutral'
                    }`}
                  >
                    {automation.enabled ? t('Active', 'Activa') : t('Paused', 'Pausada')}
                  </span>
                  <span className="badge badge-neutral">
                    {t(kind.label[0], kind.label[1])}
                  </span>
                  <span className="automation-meta-item">
                    <Icon name="clock" width={12} height={12} />
                    {scheduleLabel(automation.schedule, t)}
                  </span>
                </div>

                <code className="automation-target">{automation.target}</code>

                <div className="automation-card-foot">
                  <span className="automation-last">
                    <span
                      className={`automation-run-status${
                        automation.lastStatus ? ` is-${automation.lastStatus}` : ''
                      }`}
                    />
                    {lastRunLabel(automation, t)}
                    {automation.runCount > 0 && (
                      <span className="automation-run-count">
                        · {automation.runCount} {t('runs', 'ejecuciones')}
                      </span>
                    )}
                  </span>
                  <div className="automation-actions">
                    <button
                      className="icon-btn"
                      type="button"
                      title={t('Run now', 'Ejecutar ahora')}
                      aria-label={t('Run now', 'Ejecutar ahora')}
                      onClick={() => runNow(automation)}
                    >
                      <Icon name="play" width={12} height={12} />
                    </button>
                    <button
                      className="icon-btn"
                      type="button"
                      title={t('Edit', 'Editar')}
                      aria-label={t('Edit', 'Editar')}
                      onClick={() => openEdit(automation)}
                    >
                      <Icon name="edit" width={12} height={12} />
                    </button>
                    <button
                      className="icon-btn automation-delete"
                      type="button"
                      title={t('Delete', 'Eliminar')}
                      aria-label={t('Delete', 'Eliminar')}
                      onClick={() => void remove(automation)}
                    >
                      <Icon name="x" width={12} height={12} />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {form && (
        <div className="modal-backdrop" onMouseDown={closeForm}>
          <div
            className="move-dialog automation-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={
              form.id
                ? t('Edit automation', 'Editar automatización')
                : t('New automation', 'Nueva automatización')
            }
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="move-dialog-head">
              <div className="move-dialog-title">
                <strong>
                  {form.id
                    ? t('Edit automation', 'Editar automatización')
                    : t('New automation', 'Nueva automatización')}
                </strong>
                <span className="muted">
                  {t(
                    'Saved locally; runs are simulated in this preview.',
                    'Se guarda localmente; las ejecuciones son simuladas en esta vista previa.',
                  )}
                </span>
              </div>
              <button className="icon-btn" type="button" onClick={closeForm} aria-label={t('Close', 'Cerrar')}>
                <Icon name="x" width={14} height={14} />
              </button>
            </div>

            <form
              className="move-dialog-body move-form"
              onSubmit={(event) => {
                event.preventDefault();
                save();
              }}
            >
              <div className="form-grid">
                <label className="field">
                  <span>{t('Name *', 'Nombre *')}</span>
                  <input
                    required
                    maxLength={120}
                    value={form.name}
                    placeholder={t('Morning PR digest', 'Resumen matutino de PRs')}
                    onChange={(event) => setForm({ ...form, name: event.target.value })}
                  />
                </label>

                <label className="field">
                  <span>{t('Action', 'Acción')}</span>
                  <select
                    value={form.kind}
                    onChange={(event) =>
                      setForm({ ...form, kind: event.target.value as AutomationKind })
                    }
                  >
                    <option value="prompt">{t('Prompt', 'Prompt')}</option>
                    <option value="command">{t('Command', 'Comando')}</option>
                    <option value="http">{t('HTTP request', 'Request HTTP')}</option>
                  </select>
                </label>

                <label className="field full">
                  <span>{t('Description', 'Descripción')}</span>
                  <input
                    maxLength={400}
                    value={form.description}
                    placeholder={t(
                      'What should this automation do?',
                      '¿Qué debería hacer esta automatización?',
                    )}
                    onChange={(event) =>
                      setForm({ ...form, description: event.target.value })
                    }
                  />
                </label>

                <label className="field">
                  <span>{t('Schedule', 'Programación')}</span>
                  <select
                    value={form.schedule.preset}
                    onChange={(event) => {
                      const preset = event.target.value as SchedulePreset;
                      updateSchedule({
                        preset,
                        cron:
                          preset === 'custom'
                            ? form.schedule.cron
                            : emptySchedule.cron,
                      });
                    }}
                  >
                    {(Object.keys(PRESET_LABELS) as SchedulePreset[]).map((preset) => (
                      <option key={preset} value={preset}>
                        {t(PRESET_LABELS[preset][0], PRESET_LABELS[preset][1])}
                      </option>
                    ))}
                  </select>
                </label>

                {form.schedule.preset !== 'custom' && (
                  <label className="field">
                    <span>{t('Time', 'Hora')}</span>
                    <input
                      type="time"
                      required
                      value={form.schedule.time}
                      onChange={(event) => updateSchedule({ time: event.target.value })}
                    />
                  </label>
                )}

                {form.schedule.preset === 'weekly' && (
                  <label className="field">
                    <span>{t('Weekday', 'Día de la semana')}</span>
                    <select
                      value={form.schedule.weekday}
                      onChange={(event) =>
                        updateSchedule({
                          weekday: event.target.value as AutomationSchedule['weekday'],
                        })
                      }
                    >
                      {WEEKDAY_OPTIONS.map((day) => (
                        <option key={day.value} value={day.value}>
                          {weekdayLabel(day.value, t)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {form.schedule.preset === 'monthly' && (
                  <label className="field">
                    <span>{t('Day of month', 'Día del mes')}</span>
                    <input
                      type="number"
                      min={1}
                      max={31}
                      required
                      value={form.schedule.dayOfMonth}
                      onChange={(event) =>
                        updateSchedule({ dayOfMonth: Number(event.target.value) })
                      }
                    />
                  </label>
                )}

                {form.schedule.preset === 'custom' && (
                  <label className="field full">
                    <span>{t('Cron expression', 'Expresión cron')}</span>
                    <input
                      required
                      value={form.schedule.cron}
                      placeholder="0 9 * * 1-5"
                      onChange={(event) => updateSchedule({ cron: event.target.value })}
                    />
                    <span className="settings-field-hint">
                      {t(
                        'Five fields: minute, hour, day of month, month, and weekday.',
                        'Cinco campos: minuto, hora, día del mes, mes y día de la semana.',
                      )}
                    </span>
                  </label>
                )}

                <label className="field full">
                  <span>{targetLabel}</span>
                  <textarea
                    required
                    rows={form.kind === 'prompt' ? 4 : 2}
                    value={form.target}
                    placeholder={
                      form.kind === 'command'
                        ? 'npm run audit'
                        : form.kind === 'http'
                          ? 'https://api.example.com/health'
                          : t(
                              'Summarize my open PRs and list the oldest one first.',
                              'Resumí mis PRs abiertos y listá primero el más viejo.',
                            )
                    }
                    onChange={(event) =>
                      setForm({ ...form, target: event.target.value })
                    }
                  />
                </label>

                <label className="check">
                  <input
                    type="checkbox"
                    checked={form.enabled}
                    onChange={(event) =>
                      setForm({ ...form, enabled: event.target.checked })
                    }
                  />
                  {t('Enabled', 'Activa')}
                </label>
              </div>

              <div className="form-actions">
                <button className="btn" type="button" onClick={closeForm} disabled={saving}>
                  {t('Cancel', 'Cancelar')}
                </button>
                <button className="btn btn-primary" type="submit" disabled={saving}>
                  {saving
                    ? t('Saving…', 'Guardando…')
                    : t('Save automation', 'Guardar automatización')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
