import { useCallback, useEffect, useMemo, useState } from 'react';
import { EmptyState, PageHeader, Skeleton } from '../components';
import { Icon, type IconName } from '../icons';
import {
  api,
  formatAge,
  type Automation,
  type AutomationInput,
  type AutomationKind,
  type AutomationRun,
  type AutomationSchedule,
  type AutomationSchedulePreset,
} from '../lib/api';
import {
  scheduleLabel,
  weekdayLabel,
  WEEKDAY_OPTIONS,
} from '../lib/automations';
import { useI18n, type I18nContextValue } from '../lib/i18n';
import { profileStorageKey } from '../lib/profile';
import { useUI } from '../ui';

type AutomationFilter = 'all' | 'active' | 'paused' | 'failing';

type FormState = {
  id: number | null;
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

const PRESET_LABELS: Record<AutomationSchedulePreset, [string, string]> = {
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
  const { t, locale } = useI18n();
  const ui = useUI();
  const [automations, setAutomations] = useState<Automation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [runningId, setRunningId] = useState<number | null>(null);
  const [runView, setRunView] = useState<{
    automation: Automation;
    runs: AutomationRun[];
  } | null>(null);
  const [runViewLoading, setRunViewLoading] = useState(false);
  const [filter, setFilter] = useState<AutomationFilter>('all');
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [cronPrompt, setCronPrompt] = useState('');
  const [cronExplanation, setCronExplanation] = useState('');
  const [cronError, setCronError] = useState<string | null>(null);
  const [cronGenerating, setCronGenerating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.automations.list();
      setAutomations(list);
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not load automations', 'No se pudieron cargar las automatizaciones'),
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  // Remove the stale proof-of-concept list once it is stored in SQLite.
  useEffect(() => {
    try {
      localStorage.removeItem(profileStorageKey('xj-automations'));
    } catch {
      // ignore storage failures
    }
  }, []);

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

  const filtered = useMemo(
    () =>
      automations.filter((automation) => {
        if (filter === 'active' && !automation.enabled) return false;
        if (filter === 'paused' && automation.enabled) return false;
        if (filter === 'failing' && automation.lastStatus !== 'error') return false;
        return true;
      }),
    [automations, filter],
  );

  const openCreate = () => {
    setFormError(null);
    setCronPrompt('');
    setCronExplanation('');
    setCronError(null);
    setForm({ ...emptyForm, schedule: { ...emptySchedule } });
  };

  const openEdit = (automation: Automation) => {
    setFormError(null);
    setCronPrompt('');
    setCronExplanation('');
    setCronError(null);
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
    if (!saving) {
      setForm(null);
      setFormError(null);
      setCronPrompt('');
      setCronExplanation('');
      setCronError(null);
    }
  };

  const generateCronFromPrompt = async () => {
    const prompt = cronPrompt.trim();
    if (!form || !prompt) return;
    setCronGenerating(true);
    setCronError(null);
    setCronExplanation('');
    try {
      const result = await api.automations.generateCron(prompt);
      setForm((current) =>
        current
          ? {
              ...current,
              schedule: {
                ...current.schedule,
                preset: 'custom',
                cron: result.cron,
              },
            }
          : current,
      );
      setCronExplanation(result.explanation);
      ui.toast(t('Cron generated', 'Cron generado'), 'ok');
    } catch (err) {
      setCronError(
        err instanceof Error
          ? err.message
          : t('Could not generate the cron', 'No se pudo generar el cron'),
      );
    } finally {
      setCronGenerating(false);
    }
  };

  const updateSchedule = (patch: Partial<AutomationSchedule>) => {
    setForm((current) =>
      current ? { ...current, schedule: { ...current.schedule, ...patch } } : current,
    );
  };

  const save = async () => {
    if (!form || !form.name.trim() || !form.target.trim()) return;
    if (form.schedule.preset === 'custom' && !form.schedule.cron.trim()) return;
    setSaving(true);
    setFormError(null);
    const input: AutomationInput = {
      name: form.name.trim(),
      description: form.description.trim(),
      schedule: {
        ...form.schedule,
        dayOfMonth: Math.min(31, Math.max(1, Number(form.schedule.dayOfMonth) || 1)),
      },
      kind: form.kind,
      target: form.target.trim(),
      enabled: form.enabled,
    };
    try {
      const saved = form.id
        ? await api.automations.update(form.id, input)
        : await api.automations.create(input);
      setAutomations((current) =>
        form.id
          ? current.map((automation) =>
              automation.id === saved.id ? saved : automation,
            )
          : [saved, ...current],
      );
      setForm(null);
      ui.toast(
        form.id
          ? t('Automation updated', 'Automatización actualizada')
          : t('Automation created', 'Automatización creada'),
        'ok',
      );
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : t('Could not save the automation', 'No se pudo guardar la automatización'),
      );
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (automation: Automation) => {
    try {
      const updated = await api.automations.update(automation.id, {
        enabled: !automation.enabled,
      });
      setAutomations((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not update the automation', 'No se pudo actualizar la automatización'),
        'danger',
      );
    }
  };

  const runNow = async (automation: Automation) => {
    setRunningId(automation.id);
    try {
      const result = await api.automations.run(automation.id);
      setAutomations((current) =>
        current.map((item) =>
          item.id === result.automation.id ? result.automation : item,
        ),
      );
      if (result.run.status === 'error') {
        ui.toast(
          t('Run failed: {error}', 'Falló la ejecución: {error}', {
            error:
              result.run.error ?? t('Unknown error', 'Error desconocido'),
          }),
          'danger',
        );
      } else {
        ui.toast(t('Automation finished', 'Automatización finalizada'), 'ok');
      }
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not run the automation', 'No se pudo ejecutar la automatización'),
        'danger',
      );
    } finally {
      setRunningId(null);
    }
  };

  const openRuns = async (automation: Automation) => {
    setRunView({ automation, runs: [] });
    setRunViewLoading(true);
    try {
      const runs = await api.automations.runs(automation.id);
      setRunView({ automation, runs });
    } catch (err) {
      setRunView(null);
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not load the runs', 'No se pudieron cargar las ejecuciones'),
        'danger',
      );
    } finally {
      setRunViewLoading(false);
    }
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
    try {
      await api.automations.remove(automation.id);
      setAutomations((current) =>
        current.filter((item) => item.id !== automation.id),
      );
      ui.toast(t('Automation deleted', 'Automatización eliminada'));
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not delete the automation', 'No se pudo eliminar la automatización'),
        'danger',
      );
    }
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

      {error && <div className="alert">{error}</div>}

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

      {loading ? (
        <div className="automation-grid mt">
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
      ) : filtered.length === 0 ? (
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
                : t('Try another filter.', 'Probá otro filtro.')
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
                      disabled={runningId === automation.id}
                      onClick={() => void runNow(automation)}
                    >
                      <Icon
                        name={runningId === automation.id ? 'refresh' : 'play'}
                        width={12}
                        height={12}
                        className={
                          runningId === automation.id ? 'is-spinning' : undefined
                        }
                      />
                    </button>
                    <button
                      className="icon-btn"
                      type="button"
                      title={t('View runs', 'Ver ejecuciones')}
                      aria-label={t('View runs', 'Ver ejecuciones')}
                      onClick={() => void openRuns(automation)}
                    >
                      <Icon name="eye" width={12} height={12} />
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

      {runView && (
        <div className="modal-backdrop" onMouseDown={() => setRunView(null)}>
          <div
            className="move-dialog automation-runs-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={t('Run history', 'Historial de ejecuciones')}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="move-dialog-head">
              <div className="move-dialog-title">
                <strong>{t('Run history', 'Historial de ejecuciones')}</strong>
                <span className="muted">{runView.automation.name}</span>
              </div>
              <button
                className="icon-btn"
                type="button"
                onClick={() => setRunView(null)}
                aria-label={t('Close', 'Cerrar')}
              >
                <Icon name="x" width={14} height={14} />
              </button>
            </div>
            <div className="move-dialog-body automation-runs-body">
              {runViewLoading ? (
                <Skeleton lines={4} />
              ) : runView.runs.length === 0 ? (
                <p className="connection-empty">
                  {t('No runs yet.', 'Todavía no hay ejecuciones.')}
                </p>
              ) : (
                <div className="automation-runs-list">
                  {runView.runs.map((run, index) => (
                    <details
                      key={run.id}
                      className="automation-run"
                      open={index === 0}
                    >
                      <summary>
                        <span
                          className={`badge ${
                            run.status === 'ok'
                              ? 'badge-ok'
                              : run.status === 'error'
                                ? 'badge-bad'
                                : 'badge-neutral'
                          }`}
                        >
                          {run.status === 'ok'
                            ? t('OK', 'OK')
                            : run.status === 'error'
                              ? t('Failed', 'Falló')
                              : t('Running', 'Ejecutando')}
                        </span>
                        <span className="automation-run-trigger">
                          {run.trigger === 'manual'
                            ? t('Manual', 'Manual')
                            : t('Scheduled', 'Programada')}
                        </span>
                        <span className="automation-run-date">
                          {new Date(run.startedAt).toLocaleString(locale)}
                        </span>
                        <span className="automation-run-duration">
                          {run.durationMs !== null
                            ? `${(run.durationMs / 1000).toFixed(1)}s`
                            : '—'}
                        </span>
                      </summary>
                      {run.error && <div className="alert alert-tight">{run.error}</div>}
                      <pre className="automation-run-output">
                        {run.output || t('No output.', 'Sin salida.')}
                      </pre>
                    </details>
                  ))}
                </div>
              )}
            </div>
          </div>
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
                    'Saved in the local database. Runs execute on the server.',
                    'Se guarda en la base local. Las ejecuciones corren en el servidor.',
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
                      const preset = event.target.value as AutomationSchedulePreset;
                      updateSchedule({
                        preset,
                        cron:
                          preset === 'custom'
                            ? form.schedule.cron
                            : emptySchedule.cron,
                      });
                    }}
                  >
                    {(Object.keys(PRESET_LABELS) as AutomationSchedulePreset[]).map(
                      (preset) => (
                      <option key={preset} value={preset}>
                        {t(PRESET_LABELS[preset][0], PRESET_LABELS[preset][1])}
                      </option>
                    ))}
                  </select>
                  <span className="settings-field-hint">
                    {t(
                      'Uses the server local time.',
                      'Usa la hora local del servidor.',
                    )}
                  </span>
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
                        '5 fields: minute hour day month weekday. Example: 0 9 * * 1-5 (Mon–Fri at 09:00).',
                        '5 campos: minuto hora día mes día-semana. Ejemplo: 0 9 * * 1-5 (lun–vie a las 09:00).',
                      )}
                    </span>
                  </label>
                )}

                <div className="field full automation-cron-generator">
                  <span>
                    {t(
                      'Generate cron from a description',
                      'Generar cron desde una descripción',
                    )}
                  </span>
                  <div className="automation-cron-row">
                    <input
                      value={cronPrompt}
                      placeholder={t(
                        'Weekdays at 9am, except holidays',
                        'Días hábiles a las 9, salvo feriados',
                      )}
                      onChange={(event) => setCronPrompt(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          void generateCronFromPrompt();
                        }
                      }}
                    />
                    <button
                      className="btn"
                      type="button"
                      disabled={cronGenerating || !cronPrompt.trim()}
                      onClick={() => void generateCronFromPrompt()}
                    >
                      <Icon
                        name={cronGenerating ? 'refresh' : 'sparkles'}
                        width={13}
                        height={13}
                        className={cronGenerating ? 'is-spinning' : undefined}
                      />
                      {cronGenerating
                        ? t('Generating…', 'Generando…')
                        : t('Generate cron', 'Generar cron')}
                    </button>
                  </div>
                  <span className="settings-field-hint">
                    {t(
                      'OpenCode converts the description into a five-field cron. The internal session is deleted afterwards.',
                      'OpenCode convierte la descripción en un cron de 5 campos. La sesión interna se borra después.',
                    )}
                  </span>
                  {cronExplanation && (
                    <span className="automation-cron-explanation">
                      {cronExplanation}
                    </span>
                  )}
                  {cronError && (
                    <div className="alert alert-tight">{cronError}</div>
                  )}
                </div>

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
                  {form.kind === 'http' && (
                    <span className="settings-field-hint">
                      {t('Sends a GET request.', 'Envía un request GET.')}
                    </span>
                  )}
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

              {formError && <div className="alert mt">{formError}</div>}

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
