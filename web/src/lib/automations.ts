import type { I18nContextValue } from './i18n';
import { profileStorageKey } from './profile';

export type AutomationKind = 'prompt' | 'command' | 'http';
export type SchedulePreset = 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'custom';
export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export type AutomationSchedule = {
  preset: SchedulePreset;
  time: string;
  weekday: Weekday;
  dayOfMonth: number;
  cron: string;
};

export type Automation = {
  id: string;
  name: string;
  description: string;
  schedule: AutomationSchedule;
  kind: AutomationKind;
  target: string;
  enabled: boolean;
  lastRunAt: string | null;
  lastStatus: 'ok' | 'error' | null;
  runCount: number;
  createdAt: string;
};

const STORAGE_KEY = profileStorageKey('xj-automations');

const WEEKDAYS: { value: Weekday; label: [string, string] }[] = [
  { value: 'mon', label: ['Monday', 'lunes'] },
  { value: 'tue', label: ['Tuesday', 'martes'] },
  { value: 'wed', label: ['Wednesday', 'miércoles'] },
  { value: 'thu', label: ['Thursday', 'jueves'] },
  { value: 'fri', label: ['Friday', 'viernes'] },
  { value: 'sat', label: ['Saturday', 'sábado'] },
  { value: 'sun', label: ['Sunday', 'domingo'] },
];

export const WEEKDAY_OPTIONS = WEEKDAYS;

function validAutomation(value: unknown): value is Automation {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<Automation>;
  return (
    typeof item.id === 'string' &&
    typeof item.name === 'string' &&
    typeof item.target === 'string' &&
    typeof item.enabled === 'boolean' &&
    typeof item.schedule === 'object' &&
    item.schedule !== null
  );
}

export function readAutomations(): Automation[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter(validAutomation) : [];
  } catch {
    return null;
  }
}

export function writeAutomations(automations: Automation[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(automations));
  } catch {
    // ignore storage failures
  }
}

export function scheduleLabel(
  schedule: AutomationSchedule,
  t: I18nContextValue['t'],
): string {
  if (schedule.preset === 'daily') {
    return t('Every day at {time}', 'Todos los días a las {time}', { time: schedule.time });
  }
  if (schedule.preset === 'weekdays') {
    return t('Weekdays at {time}', 'Días hábiles a las {time}', { time: schedule.time });
  }
  if (schedule.preset === 'weekly') {
    const day = WEEKDAYS.find((item) => item.value === schedule.weekday) ?? WEEKDAYS[0];
    return t('Every {day} at {time}', 'Todos los {day} a las {time}', {
      day: t(day.label[0], day.label[1]),
      time: schedule.time,
    });
  }
  if (schedule.preset === 'monthly') {
    return t('Day {day} of each month at {time}', 'Día {day} de cada mes a las {time}', {
      day: schedule.dayOfMonth,
      time: schedule.time,
    });
  }
  return t('Cron: {cron}', 'Cron: {cron}', { cron: schedule.cron });
}

export function weekdayLabel(
  weekday: Weekday,
  t: I18nContextValue['t'],
): string {
  const day = WEEKDAYS.find((item) => item.value === weekday) ?? WEEKDAYS[0];
  return t(day.label[0], day.label[1]);
}

export function demoAutomations(t: I18nContextValue['t']): Automation[] {
  const now = Date.now();
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const createdAt = new Date(now - 21 * 86_400_000).toISOString();

  return [
    {
      id: 'demo-morning-pr-digest',
      name: t('Morning PR digest', 'Resumen matutino de PRs'),
      description: t(
        'Summarize the PRs waiting for review and post the list in #eng-standup.',
        'Resume los PRs pendientes de review y publicá la lista en #eng-standup.',
      ),
      schedule: {
        preset: 'weekdays',
        time: '09:00',
        weekday: 'mon',
        dayOfMonth: 1,
        cron: '0 9 * * 1-5',
      },
      kind: 'prompt',
      target: t(
        'List every open PR waiting for my review, grouped by repo, and call out the oldest one.',
        'Listá todos los PRs abiertos que esperan mi review, agrupados por repo, y marcá el más viejo.',
      ),
      enabled: true,
      lastRunAt: ago(128),
      lastStatus: 'ok',
      runCount: 42,
      createdAt,
    },
    {
      id: 'demo-jira-triage',
      name: t('Jira triage', 'Triage de Jira'),
      description: t(
        'Review my assigned Jira issues and list what changed since yesterday.',
        'Revisá mis issues asignados en Jira y listá qué cambió desde ayer.',
      ),
      schedule: {
        preset: 'weekdays',
        time: '08:30',
        weekday: 'mon',
        dayOfMonth: 1,
        cron: '30 8 * * 1-5',
      },
      kind: 'prompt',
      target: t(
        'Summarize my Jira queue and suggest the next three things I should do.',
        'Resumí mi cola de Jira y sugerí las próximas tres cosas que debería hacer.',
      ),
      enabled: true,
      lastRunAt: ago(1_580),
      lastStatus: 'ok',
      runCount: 18,
      createdAt,
    },
    {
      id: 'demo-nightly-audit',
      name: t('Nightly dependency audit', 'Auditoría nocturna de dependencias'),
      description: t(
        'Run an audit on the main services and flag high-severity findings.',
        'Ejecutá una auditoría en los servicios principales y marcá los hallazgos de severidad alta.',
      ),
      schedule: {
        preset: 'daily',
        time: '02:00',
        weekday: 'mon',
        dayOfMonth: 1,
        cron: '0 2 * * *',
      },
      kind: 'command',
      target: 'npm audit --omit=dev',
      enabled: true,
      lastRunAt: ago(360),
      lastStatus: 'error',
      runCount: 12,
      createdAt,
    },
    {
      id: 'demo-rotate-secrets',
      name: t('Rotate staging secrets', 'Rotar secretos de staging'),
      description: t(
        'Rotate the staging application secret and notify the team.',
        'Rotá el secreto de la aplicación de staging y avisá al equipo.',
      ),
      schedule: {
        preset: 'monthly',
        time: '03:00',
        weekday: 'mon',
        dayOfMonth: 1,
        cron: '0 3 1 * *',
      },
      kind: 'command',
      target: 'aws secretsmanager rotate-secret --secret-id staging/app',
      enabled: false,
      lastRunAt: ago(20 * 1_440),
      lastStatus: 'ok',
      runCount: 3,
      createdAt,
    },
    {
      id: 'demo-weekly-health',
      name: t('Weekly service health', 'Salud semanal de servicios'),
      description: t(
        'Fetch the weekly service health report and share a short summary.',
        'Obtené el reporte semanal de salud de servicios y compartí un resumen corto.',
      ),
      schedule: {
        preset: 'weekly',
        time: '17:00',
        weekday: 'fri',
        dayOfMonth: 1,
        cron: '0 17 * * 5',
      },
      kind: 'http',
      target: 'https://status.internal/api/weekly-report',
      enabled: false,
      lastRunAt: ago(3 * 1_440),
      lastStatus: 'ok',
      runCount: 8,
      createdAt,
    },
  ];
}
