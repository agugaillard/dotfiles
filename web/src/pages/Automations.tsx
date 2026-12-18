import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { EmptyState, Skeleton } from '../components';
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
  type SkillRootInfo,
  type SkillSummary,
} from '../lib/api';
import { scheduleLabel, weekdayLabel, WEEKDAY_OPTIONS } from '../lib/automations';
import { useI18n, type I18nContextValue } from '../lib/i18n';
import { profileStorageKey } from '../lib/profile';
import { useSetViewContext } from '../lib/viewContext';
import { SkillsPanel } from '../SkillsPanel';
import { useUI } from '../ui';

type FormState = {
  id: number | null;
  name: string;
  description: string;
  schedule: AutomationSchedule;
  kind: AutomationKind;
  target: string;
  enabled: boolean;
};

type StatusFilter = 'all' | 'active' | 'paused' | 'failed';
type KindFilter = 'all' | AutomationKind;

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
  { icon: IconName; label: [string, string]; hint: [string, string] }
> = {
  prompt: {
    icon: 'sparkles',
    label: ['Prompt', 'Prompt'],
    hint: ['Run an AI prompt with OpenCode', 'Ejecuta un prompt IA con OpenCode'],
  },
  command: {
    icon: 'terminal',
    label: ['Command', 'Comando'],
    hint: ['Execute a local shell command', 'Ejecuta un comando local en shell'],
  },
  http: {
    icon: 'http',
    label: ['HTTP request', 'Request HTTP'],
    hint: ['Send a scheduled HTTP GET request', 'Envía un request HTTP GET programado'],
  },
};

const PRESET_LABELS: Record<AutomationSchedulePreset, [string, string]> = {
  daily: ['Every day', 'Todos los días'],
  weekdays: ['Weekdays', 'Días hábiles'],
  weekly: ['Weekly', 'Semanal'],
  monthly: ['Monthly', 'Mensual'],
  custom: ['Custom cron', 'Cron'],
};

function lastRunLabel(item: Automation, t: I18nContextValue['t']): string {
  if (!item.lastRunAt) return t('Never run', 'Nunca ejecutada');
  const seconds = Math.max(
    0,
    Math.round((Date.now() - new Date(item.lastRunAt).getTime()) / 1000),
  );
  if (seconds < 45) return t('Just now', 'Recién');
  return t('{age} ago', 'Hace {age}', { age: formatAge(seconds) });
}

function formatDurationMs(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export default function Automations() {
  const { t, locale } = useI18n();
  const ui = useUI();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab: 'automations' | 'skills' =
    searchParams.get('tab') === 'skills' ? 'skills' : 'automations';

  const setActiveTab = (tab: 'automations' | 'skills') => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (tab === 'skills') next.set('tab', 'skills');
        else next.delete('tab');
        return next;
      },
      { replace: true },
    );
  };

  const [automations, setAutomations] = useState<Automation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [runningId, setRunningId] = useState<number | null>(null);

  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [skillRoots, setSkillRoots] = useState<SkillRootInfo[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(true);
  const [skillsError, setSkillsError] = useState<string | null>(null);
  const [createSkillOpen, setCreateSkillOpen] = useState(false);
  const [importSkillOpen, setImportSkillOpen] = useState(false);
  const [selectedPromptSkillId, setSelectedPromptSkillId] = useState('');
  const [insertingSkillContent, setInsertingSkillContent] = useState(false);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [search, setSearch] = useState('');

  const [runView, setRunView] = useState<{
    automation: Automation;
    runs: AutomationRun[];
  } | null>(null);
  const [runViewLoading, setRunViewLoading] = useState(false);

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

  const loadSkills = useCallback(async () => {
    setSkillsLoading(true);
    try {
      const res = await api.skills.list();
      setSkills(res.skills);
      setSkillRoots(res.roots);
      setSkillsError(null);
    } catch (err) {
      setSkillsError(
        err instanceof Error
          ? err.message
          : t('Could not load local skills', 'No se pudieron cargar las skills locales'),
      );
    } finally {
      setSkillsLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
    void loadSkills();
  }, [load, loadSkills]);

  useEffect(() => {
    try {
      localStorage.removeItem(profileStorageKey('xj-automations'));
    } catch {
      // ignore storage failures
    }
  }, []);

  useEffect(() => {
    if (!form && !runView) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (form && !saving) setForm(null);
        else if (runView) setRunView(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [form, saving, runView]);

  const counts = useMemo(() => {
    let active = 0;
    let paused = 0;
    let failed = 0;
    for (const item of automations) {
      if (item.enabled) active += 1;
      else paused += 1;
      if (item.lastStatus === 'error') failed += 1;
    }
    return { all: automations.length, active, paused, failed };
  }, [automations]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return automations.filter((item) => {
      if (statusFilter === 'active' && !item.enabled) return false;
      if (statusFilter === 'paused' && item.enabled) return false;
      if (statusFilter === 'failed' && item.lastStatus !== 'error') return false;
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (!q) return true;
      return `${item.name} ${item.description} ${item.target} ${item.kind}`
        .toLowerCase()
        .includes(q);
    });
  }, [automations, statusFilter, kindFilter, search]);

  useSetViewContext({
    page: activeTab === 'skills' ? 'Skills' : 'Automations',
    route: activeTab === 'skills' ? '/automations?tab=skills' : '/automations',
    summary:
      activeTab === 'skills'
        ? `${skills.length} local skills`
        : `${counts.active} active / ${counts.all} total`,
    details: {
      Automations: String(counts.all),
      Active: String(counts.active),
      Skills: String(skills.length),
      Failed: counts.failed > 0 ? String(counts.failed) : undefined,
    },
  });

  const buildSkillReferenceLine = useCallback(
    (skill: SkillSummary) =>
      t(
        'Use the "{name}" skill ({path}) and follow its instructions.',
        'Usa la skill "{name}" ({path}) y sigue sus instrucciones.',
        { name: skill.name, path: skill.displayFilePath },
      ),
    [t],
  );

  const openCreate = () => {
    setFormError(null);
    setCronPrompt('');
    setCronExplanation('');
    setCronError(null);
    setSelectedPromptSkillId('');
    setForm({ ...emptyForm, schedule: { ...emptySchedule } });
  };

  const openCreateWithSkill = (skill: SkillSummary) => {
    setFormError(null);
    setCronPrompt('');
    setCronExplanation('');
    setCronError(null);
    setSelectedPromptSkillId(skill.id);
    setForm({
      ...emptyForm,
      schedule: { ...emptySchedule },
      kind: 'prompt',
      name: skill.name,
      description: skill.description.slice(0, 140),
      target: `${buildSkillReferenceLine(skill)}\n\n`,
    });
  };

  const insertSkillReference = () => {
    const skill = skills.find((item) => item.id === selectedPromptSkillId);
    if (!skill || !form) return;
    const line = buildSkillReferenceLine(skill);
    const existing = form.target.trim();
    const nextTarget = existing ? `${line}\n\n${existing}` : `${line}\n\n`;
    setForm({ ...form, target: nextTarget });
    ui.toast(t('Skill reference added', 'Referencia a la skill agregada'), 'ok');
  };

  const insertSkillContent = async () => {
    const skill = skills.find((item) => item.id === selectedPromptSkillId);
    if (!skill || !form || insertingSkillContent) return;
    setInsertingSkillContent(true);
    try {
      const detail = await api.skills.get(skill.id);
      const snippet = (detail.body || detail.content).trim();
      const existing = form.target.trim();
      const nextTarget = existing ? `${existing}\n\n${snippet}` : snippet;
      setForm({ ...form, target: nextTarget });
      ui.toast(
        t('Skill instructions inserted', 'Instrucciones de la skill insertadas'),
        'ok',
      );
    } catch (err) {
      ui.toast(err instanceof Error ? err.message : String(err), 'danger');
    } finally {
      setInsertingSkillContent(false);
    }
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
          ? current.map((automation) => (automation.id === saved.id ? saved : automation))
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
      setRunView((current) =>
        current && current.automation.id === updated.id
          ? { ...current, automation: updated }
          : current,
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

  const runNow = async (automation: Automation) => {
    setRunningId(automation.id);
    try {
      const result = await api.automations.run(automation.id);
      setAutomations((current) =>
        current.map((item) => (item.id === result.automation.id ? result.automation : item)),
      );
      if (runView && runView.automation.id === automation.id) {
        const freshRuns = await api.automations.runs(automation.id).catch(() => null);
        setRunView({
          automation: result.automation,
          runs: freshRuns ?? [result.run, ...runView.runs],
        });
      }
      if (result.run.status === 'error') {
        ui.toast(
          t('Run failed: {error}', 'Falló la ejecución: {error}', {
            error: result.run.error ?? t('Unknown error', 'Error desconocido'),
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

  const remove = async (automation: Automation) => {
    const ok = await ui.confirm({
      title: t('Delete automation', 'Eliminar automatización'),
      message: t('Delete "{name}"?', '¿Eliminar "{name}"?', { name: automation.name }),
      confirmLabel: t('Delete', 'Eliminar'),
      cancelLabel: t('Cancel', 'Cancelar'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.automations.remove(automation.id);
      setAutomations((current) => current.filter((item) => item.id !== automation.id));
      if (runView?.automation.id === automation.id) setRunView(null);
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

  const copyOutput = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      ui.toast(t('Output copied', 'Salida copiada'), 'ok');
    } catch {
      ui.toast(t('Could not copy output', 'No se pudo copiar la salida'), 'danger');
    }
  };

  const targetLabel =
    form?.kind === 'command'
      ? t('Command', 'Comando')
      : form?.kind === 'http'
        ? t('URL', 'URL')
        : t('Prompt', 'Prompt');

  const runStats = useMemo(() => {
    if (!runView || runView.runs.length === 0) return null;
    const total = runView.runs.length;
    const ok = runView.runs.filter((r) => r.status === 'ok').length;
    const failed = runView.runs.filter((r) => r.status === 'error').length;
    const durations = runView.runs
      .map((r) => r.durationMs)
      .filter((d): d is number => typeof d === 'number');
    const avgMs =
      durations.length > 0
        ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
        : null;
    return { total, ok, failed, avgMs };
  }, [runView]);

  return (
    <div className="auto-page">
      <div className="auto-section-head">
        <div
          className="auto-section-tabs"
          role="tablist"
          aria-label={t('Automations sections', 'Secciones de automatizaciones')}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'automations'}
            className={`auto-section-tab${activeTab === 'automations' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('automations')}
          >
            <Icon name="clock" width={13} height={13} />
            <span>{t('Automations', 'Automatizaciones')}</span>
            <span className="auto-pill-count mono">{counts.all}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'skills'}
            className={`auto-section-tab${activeTab === 'skills' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('skills')}
          >
            <Icon name="sparkles" width={13} height={13} />
            <span>{t('Skills', 'Skills')}</span>
            <span className="auto-pill-count mono">{skills.length}</span>
          </button>
        </div>

        <div className="auto-section-actions">
          {activeTab === 'skills' ? (
            <>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void loadSkills()}
                disabled={skillsLoading}
                title={t('Rescan local skill directories', 'Reescanear carpetas de skills locales')}
              >
                <Icon
                  name="refresh"
                  width={12}
                  height={12}
                  className={skillsLoading ? 'sql-spin' : undefined}
                />
                <span>{t('Refresh', 'Actualizar')}</span>
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setImportSkillOpen(true)}
              >
                <Icon name="download" width={12} height={12} />
                <span>{t('Import skill', 'Importar skill')}</span>
              </button>
              <button
                className="btn btn-sm btn-primary auto-new-btn"
                type="button"
                onClick={() => setCreateSkillOpen(true)}
              >
                <Icon name="plus" width={13} height={13} />
                <span>{t('New skill', 'Nueva skill')}</span>
              </button>
            </>
          ) : (
            <button
              className="btn btn-sm btn-primary auto-new-btn"
              type="button"
              onClick={openCreate}
            >
              <Icon name="plus" width={13} height={13} />
              <span>{t('New automation', 'Nueva automatización')}</span>
            </button>
          )}
        </div>
      </div>

      {activeTab === 'skills' ? (
        <SkillsPanel
          skills={skills}
          roots={skillRoots}
          loading={skillsLoading}
          error={skillsError}
          createOpen={createSkillOpen}
          onOpenCreate={() => setCreateSkillOpen(true)}
          onCloseCreate={() => setCreateSkillOpen(false)}
          importOpen={importSkillOpen}
          onCloseImport={() => setImportSkillOpen(false)}
          onReload={loadSkills}
          onUseInAutomation={openCreateWithSkill}
        />
      ) : (
        <>
          <div className="auto-bar">
            <div className="auto-bar-left">
              <div className="auto-status-pills" role="tablist">
                {(
                  [
                    ['all', t('All', 'Todas'), counts.all],
                    ['active', t('Active', 'Activas'), counts.active],
                    ['paused', t('Paused', 'Pausadas'), counts.paused],
                    ...(counts.failed > 0
                      ? [['failed', t('Failed', 'Con error'), counts.failed] as const]
                      : []),
                  ] as const
                ).map(([id, label, count]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={statusFilter === id}
                    className={`auto-filter-pill${statusFilter === id ? ' is-active' : ''}${
                      id === 'failed' ? ' is-danger' : ''
                    }`}
                    onClick={() => setStatusFilter(id)}
                  >
                    <span>{label}</span>
                    <span className="auto-pill-count mono">{count}</span>
                  </button>
                ))}
              </div>

              <div className="auto-kind-select-wrap">
                <select
                  className="auto-kind-select"
                  aria-label={t('Filter by action type', 'Filtrar por tipo de acción')}
                  value={kindFilter}
                  onChange={(event) => setKindFilter(event.target.value as KindFilter)}
                >
                  <option value="all">{t('All types', 'Todos los tipos')}</option>
                  <option value="prompt">{t('Prompt', 'Prompt')}</option>
                  <option value="command">{t('Command', 'Comando')}</option>
                  <option value="http">{t('HTTP request', 'Request HTTP')}</option>
                </select>
              </div>
            </div>

            <div className="auto-bar-right">
              <div className="auto-search">
                <Icon name="search" width={13} height={13} />
                <input
                  value={search}
                  placeholder={t('Filter automations…', 'Filtrar automatizaciones…')}
                  onChange={(event) => setSearch(event.target.value)}
                />
                {search && (
                  <button
                    type="button"
                    className="auto-search-clear"
                    onClick={() => setSearch('')}
                    aria-label={t('Clear search', 'Limpiar búsqueda')}
                  >
                    <Icon name="x" width={11} height={11} />
                  </button>
                )}
              </div>
            </div>
          </div>

          {error && <div className="alert">{error}</div>}

      {loading ? (
        <div className="auto-surface auto-loading-pad">
          <Skeleton lines={5} height={22} />
        </div>
      ) : automations.length === 0 ? (
        <div className="auto-surface auto-empty-wrap">
          <EmptyState
            icon="clock"
            title={t('No automations yet', 'Aún no hay automatizaciones')}
            description={t(
              'Schedule prompts, shell commands, or HTTP checks to run automatically on the server.',
              'Programa prompts, comandos de shell o checks HTTP para ejecutarse automáticamente en el servidor.',
            )}
            action={
              <button className="btn btn-primary" type="button" onClick={openCreate}>
                <Icon name="plus" width={13} height={13} />
                {t('Create your first automation', 'Crea tu primera automatización')}
              </button>
            }
          />
        </div>
      ) : filtered.length === 0 ? (
        <div className="auto-surface auto-empty-wrap">
          <EmptyState
            icon="search"
            title={t('No matching automations', 'No hay automatizaciones coincidentes')}
            description={t(
              'Try adjusting your status, type, or search filter.',
              'Prueba ajustando el filtro de estado, tipo o búsqueda.',
            )}
            action={
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => {
                  setStatusFilter('all');
                  setKindFilter('all');
                  setSearch('');
                }}
              >
                {t('Clear filters', 'Limpiar filtros')}
              </button>
            }
          />
        </div>
      ) : (
        <div className="auto-surface">
          {filtered.map((automation) => {
            const kind = KIND_META[automation.kind];
            const isRunning = runningId === automation.id;
            return (
              <article
                key={automation.id}
                className={`auto-row${automation.enabled ? '' : ' is-paused'}`}
              >
                <div className="auto-row-identity">
                  <span className={`auto-kind-badge is-${automation.kind}`}>
                    <Icon name={kind.icon} width={15} height={15} />
                  </span>
                  <div className="auto-row-text">
                    <div className="auto-row-title-line">
                      <strong>{automation.name}</strong>
                      <span className={`auto-kind-pill is-${automation.kind}`}>
                        {t(kind.label[0], kind.label[1])}
                      </span>
                      {!automation.enabled && (
                        <span className="auto-paused-pill">{t('Paused', 'Pausada')}</span>
                      )}
                    </div>
                    {automation.description && (
                      <p className="auto-row-desc">{automation.description}</p>
                    )}
                    <code className="auto-row-target mono" title={automation.target}>
                      {automation.target}
                    </code>
                  </div>
                </div>

                <div className="auto-row-schedule">
                  <span className="auto-schedule-line">
                    <Icon name="clock" width={12} height={12} />
                    <span>{scheduleLabel(automation.schedule, t)}</span>
                  </span>
                  <button
                    type="button"
                    className="auto-last-run-btn"
                    onClick={() => void openRuns(automation)}
                    title={t('Inspect run history', 'Ver historial de ejecuciones')}
                  >
                    <span
                      className={`auto-status-dot${
                        automation.lastStatus ? ` is-${automation.lastStatus}` : ''
                      }`}
                    />
                    <span>{lastRunLabel(automation, t)}</span>
                    {automation.runCount > 0 && (
                      <span className="auto-run-counter mono">· {automation.runCount}</span>
                    )}
                  </button>
                </div>

                <div className="auto-row-actions">
                  <button
                    className="btn btn-sm auto-run-btn"
                    type="button"
                    disabled={isRunning}
                    onClick={() => void runNow(automation)}
                  >
                    <Icon
                      name={isRunning ? 'refresh' : 'play'}
                      width={12}
                      height={12}
                      className={isRunning ? 'sql-spin' : undefined}
                    />
                    <span>{isRunning ? t('Running…', 'Ejecutando…') : t('Run', 'Ejecutar')}</span>
                  </button>

                  <button
                    className="auto-icon-btn"
                    type="button"
                    title={t('Run history', 'Historial de ejecuciones')}
                    aria-label={t('Run history', 'Historial de ejecuciones')}
                    onClick={() => void openRuns(automation)}
                  >
                    <Icon name="clock" width={13} height={13} />
                  </button>

                  <button
                    className="auto-icon-btn"
                    type="button"
                    title={t('Edit', 'Editar')}
                    aria-label={t('Edit', 'Editar')}
                    onClick={() => openEdit(automation)}
                  >
                    <Icon name="edit" width={13} height={13} />
                  </button>

                  <button
                    className="auto-icon-btn is-danger"
                    type="button"
                    title={t('Delete', 'Eliminar')}
                    aria-label={t('Delete', 'Eliminar')}
                    onClick={() => void remove(automation)}
                  >
                    <Icon name="trash" width={13} height={13} />
                  </button>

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
                      onChange={() => void toggle(automation)}
                    />
                    <span />
                  </label>
                </div>
              </article>
            );
          })}
        </div>
      )}

        </>
      )}

      {/* Slide-over Run History Drawer */}
      {runView && (
        <div className="drawer-backdrop" onClick={() => setRunView(null)}>
          <aside
            className="drawer auto-runs-drawer"
            onClick={(event) => event.stopPropagation()}
            aria-label={t('Run history', 'Historial de ejecuciones')}
          >
            <header className="drawer-head">
              <div className="auto-drawer-title">
                <h2>{runView.automation.name}</h2>
                <p className="muted">
                  {scheduleLabel(runView.automation.schedule, t)}
                </p>
              </div>
              <div className="auto-drawer-actions">
                <button
                  className="btn btn-sm btn-primary auto-run-btn"
                  type="button"
                  disabled={runningId === runView.automation.id}
                  onClick={() => void runNow(runView.automation)}
                >
                  <Icon
                    name={runningId === runView.automation.id ? 'refresh' : 'play'}
                    width={12}
                    height={12}
                    className={runningId === runView.automation.id ? 'sql-spin' : undefined}
                  />
                  <span>{t('Run now', 'Ejecutar')}</span>
                </button>
                <button
                  className="icon-btn"
                  type="button"
                  onClick={() => setRunView(null)}
                  aria-label={t('Close', 'Cerrar')}
                >
                  <Icon name="x" width={14} height={14} />
                </button>
              </div>
            </header>

            {runStats && (
              <div className="auto-drawer-stats">
                <div className="auto-drawer-stat">
                  <span>{t('Runs', 'Ejecuciones')}</span>
                  <strong className="mono">{runStats.total}</strong>
                </div>
                <div className="auto-drawer-stat">
                  <span>{t('Succeeded', 'Exitosas')}</span>
                  <strong className="mono is-ok">{runStats.ok}</strong>
                </div>
                <div className="auto-drawer-stat">
                  <span>{t('Failed', 'Fallidas')}</span>
                  <strong className={`mono${runStats.failed > 0 ? ' is-bad' : ''}`}>
                    {runStats.failed}
                  </strong>
                </div>
                <div className="auto-drawer-stat">
                  <span>{t('Avg duration', 'Duración prom.')}</span>
                  <strong className="mono">{formatDurationMs(runStats.avgMs)}</strong>
                </div>
              </div>
            )}

            <div className="auto-drawer-body">
              {runViewLoading ? (
                <Skeleton lines={5} height={20} />
              ) : runView.runs.length === 0 ? (
                <EmptyState
                  icon="clock"
                  title={t('No runs yet', 'Todavía no hay ejecuciones')}
                  description={t(
                    'Trigger a manual run above or wait for the next scheduled execution.',
                    'Ejecuta manualmente arriba o espera a la próxima ejecución programada.',
                  )}
                />
              ) : (
                <div className="auto-runs-timeline">
                  {runView.runs.map((run, index) => (
                    <details key={run.id} className="auto-run-item" open={index === 0}>
                      <summary>
                        <span className={`auto-run-pill is-${run.status}`}>
                          <span className="auto-run-pill-dot" />
                          {run.status === 'ok'
                            ? t('OK', 'OK')
                            : run.status === 'error'
                              ? t('Failed', 'Falló')
                              : t('Running', 'En curso')}
                        </span>
                        <span className="auto-run-trigger">
                          {run.trigger === 'manual'
                            ? t('Manual', 'Manual')
                            : t('Scheduled', 'Programada')}
                        </span>
                        <span className="auto-run-date">
                          {new Date(run.startedAt).toLocaleString(locale)}
                        </span>
                        <span className="auto-run-dur mono">
                          {formatDurationMs(run.durationMs)}
                        </span>
                      </summary>

                      <div className="auto-run-content">
                        {run.error && <div className="alert alert-tight">{run.error}</div>}
                        <div className="auto-run-output-wrap">
                          {run.output && (
                            <button
                              type="button"
                              className="auto-copy-output-btn"
                              title={t('Copy output', 'Copiar salida')}
                              onClick={() => void copyOutput(run.output)}
                            >
                              <Icon name="copy" width={12} height={12} />
                            </button>
                          )}
                          <pre className="auto-run-output mono">
                            {run.output || t('No output.', 'Sin salida.')}
                          </pre>
                        </div>
                      </div>
                    </details>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Create / Edit Modal */}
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
                    'Saved locally. Scheduled runs execute on the server.',
                    'Guardada localmente. Las ejecuciones programadas corren en el servidor.',
                  )}
                </span>
              </div>
              <button
                className="icon-btn"
                type="button"
                onClick={closeForm}
                aria-label={t('Close', 'Cerrar')}
              >
                <Icon name="x" width={14} height={14} />
              </button>
            </div>

            <form
              className="move-dialog-body move-form"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <div className="auto-kind-picker">
                {(['prompt', 'command', 'http'] as AutomationKind[]).map((kindId) => {
                  const meta = KIND_META[kindId];
                  const active = form.kind === kindId;
                  return (
                    <button
                      key={kindId}
                      type="button"
                      className={`auto-kind-option${active ? ' is-active' : ''}`}
                      onClick={() => setForm({ ...form, kind: kindId })}
                    >
                      <span className={`auto-kind-badge is-${kindId}`}>
                        <Icon name={meta.icon} width={14} height={14} />
                      </span>
                      <span className="auto-kind-option-text">
                        <strong>{t(meta.label[0], meta.label[1])}</strong>
                        <small>{t(meta.hint[0], meta.hint[1])}</small>
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="form-grid">
                <label className="field full">
                  <span>{t('Name *', 'Nombre *')}</span>
                  <input
                    required
                    autoFocus
                    maxLength={120}
                    value={form.name}
                    placeholder={t('Morning PR digest', 'Resumen matutino de PRs')}
                    onChange={(event) => setForm({ ...form, name: event.target.value })}
                  />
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
                    onChange={(event) => setForm({ ...form, description: event.target.value })}
                  />
                </label>

                <div className="field full">
                  <span>{t('Schedule', 'Programación')}</span>
                  <div className="auto-preset-bar">
                    {(Object.keys(PRESET_LABELS) as AutomationSchedulePreset[]).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className={`auto-preset-btn${
                          form.schedule.preset === preset ? ' is-active' : ''
                        }`}
                        onClick={() =>
                          updateSchedule({
                            preset,
                            cron:
                              preset === 'custom' ? form.schedule.cron : emptySchedule.cron,
                          })
                        }
                      >
                        {t(PRESET_LABELS[preset][0], PRESET_LABELS[preset][1])}
                      </button>
                    ))}
                  </div>
                </div>

                {form.schedule.preset !== 'custom' && (
                  <label className="field">
                    <span>{t('Time (server local)', 'Hora (local del servidor)')}</span>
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
                      className="mono"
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
                    {t('Generate cron with AI', 'Generar cron con IA')}
                  </span>
                  <div className="automation-cron-row">
                    <input
                      value={cronPrompt}
                      placeholder={t(
                        'Every weekday at 9am, or every 15 minutes',
                        'Todos los días hábiles a las 9, o cada 15 minutos',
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
                      className="btn btn-sm"
                      type="button"
                      disabled={cronGenerating || !cronPrompt.trim()}
                      onClick={() => void generateCronFromPrompt()}
                    >
                      <Icon
                        name={cronGenerating ? 'refresh' : 'sparkles'}
                        width={13}
                        height={13}
                        className={cronGenerating ? 'sql-spin' : undefined}
                      />
                      {cronGenerating
                        ? t('Generating…', 'Generando…')
                        : t('Generate', 'Generar')}
                    </button>
                  </div>
                  {cronExplanation && (
                    <span className="automation-cron-explanation">{cronExplanation}</span>
                  )}
                  {cronError && <div className="alert alert-tight">{cronError}</div>}
                </div>

                {form.kind === 'prompt' && skills.length > 0 && (
                  <div className="field full auto-skill-injector">
                    <span>{t('Use a local skill', 'Usar una skill local')}</span>
                    <div className="auto-skill-injector-row">
                      <select
                        value={selectedPromptSkillId}
                        onChange={(event) => setSelectedPromptSkillId(event.target.value)}
                        aria-label={t('Select a local skill', 'Seleccionar una skill local')}
                      >
                        <option value="">
                          {t('Choose a skill…', 'Elegir una skill…')}
                        </option>
                        {skills.map((skill) => (
                          <option key={skill.id} value={skill.id}>
                            {skill.name} ({skill.displayFilePath})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={!selectedPromptSkillId}
                        onClick={insertSkillReference}
                        title={t(
                          'Prepend a reference to the skill SKILL.md path',
                          'Agregar una referencia a la ruta SKILL.md de la skill',
                        )}
                      >
                        <Icon name="sparkles" width={12} height={12} />
                        <span>{t('Reference', 'Referenciar')}</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={!selectedPromptSkillId || insertingSkillContent}
                        onClick={() => void insertSkillContent()}
                        title={t(
                          'Insert the full Markdown instructions from SKILL.md',
                          'Insertar las instrucciones Markdown completas de SKILL.md',
                        )}
                      >
                        <Icon name="file" width={12} height={12} />
                        <span>
                          {insertingSkillContent
                            ? t('Loading…', 'Cargando…')
                            : t('Insert text', 'Insertar texto')}
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                <label className="field full">
                  <span>{targetLabel}</span>
                  <textarea
                    className={form.kind !== 'prompt' ? 'mono' : undefined}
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
                              'Resume mis PRs abiertos y lista primero el más viejo.',
                            )
                    }
                    onChange={(event) => setForm({ ...form, target: event.target.value })}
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
                    onChange={(event) => setForm({ ...form, enabled: event.target.checked })}
                  />
                  {t('Enabled immediately', 'Activar de inmediato')}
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
