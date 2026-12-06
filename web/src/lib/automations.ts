import type {
  AutomationSchedule,
  AutomationWeekday,
} from './api';
import type { I18nContextValue } from './i18n';

const WEEKDAYS: { value: AutomationWeekday; label: [string, string] }[] = [
  { value: 'mon', label: ['Monday', 'lunes'] },
  { value: 'tue', label: ['Tuesday', 'martes'] },
  { value: 'wed', label: ['Wednesday', 'miércoles'] },
  { value: 'thu', label: ['Thursday', 'jueves'] },
  { value: 'fri', label: ['Friday', 'viernes'] },
  { value: 'sat', label: ['Saturday', 'sábado'] },
  { value: 'sun', label: ['Sunday', 'domingo'] },
];

export const WEEKDAY_OPTIONS = WEEKDAYS;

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
  weekday: AutomationWeekday,
  t: I18nContextValue['t'],
): string {
  const day = WEEKDAYS.find((item) => item.value === weekday) ?? WEEKDAYS[0];
  return t(day.label[0], day.label[1]);
}
