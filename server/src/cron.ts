type CronField = {
  values: Set<number>;
  wildcard: boolean;
};

const MONTH_NAMES: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

const WEEKDAY_NAMES: Record<string, number> = {
  SUN: 0,
  MON: 1,
  TUE: 2,
  WED: 3,
  THU: 4,
  FRI: 5,
  SAT: 6,
};

const ALIASES: Record<string, string> = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
};

function normalizeExpression(expression: string): string {
  const trimmed = expression.trim().toLowerCase();
  return ALIASES[trimmed] ?? expression.trim();
}

function parseValue(
  raw: string,
  names?: Record<string, number>,
): number {
  const text = raw.trim().toUpperCase();
  if (names && text in names) return names[text] ?? Number.NaN;
  return Number(text);
}

function parseField(
  raw: string,
  min: number,
  max: number,
  names?: Record<string, number>,
): CronField | null {
  if (!raw) return null;
  const values = new Set<number>();
  const wildcard = raw === '*' || raw === '?';

  for (const part of raw.split(',')) {
    const [rangePart, stepPart, ...extra] = part.split('/');
    if (extra.length > 0) return null;

    let step = 1;
    if (stepPart !== undefined) {
      step = Number(stepPart);
      if (!Number.isInteger(step) || step < 1) return null;
    }

    let start: number;
    let end: number;
    if (rangePart === '*' || rangePart === '?') {
      start = min;
      end = max;
    } else if (rangePart.includes('-')) {
      const [startPart, endPart, ...more] = rangePart.split('-');
      if (more.length > 0) return null;
      start = parseValue(startPart ?? '', names);
      end = parseValue(endPart ?? '', names);
    } else {
      start = parseValue(rangePart ?? '', names);
      end = stepPart === undefined ? start : max;
    }

    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < min ||
      end > max ||
      start > end
    ) {
      return null;
    }

    for (let value = start; value <= end; value += step) {
      values.add(max === 7 && value === 7 ? 0 : value);
    }
  }

  return values.size > 0 ? { values, wildcard } : null;
}

function parseCron(
  expression: string,
): [CronField, CronField, CronField, CronField, CronField] | null {
  const parts = normalizeExpression(expression).split(/\s+/);
  if (parts.length !== 5) return null;
  const minute = parseField(parts[0] ?? '', 0, 59);
  const hour = parseField(parts[1] ?? '', 0, 23);
  const dayOfMonth = parseField(parts[2] ?? '', 1, 31);
  const month = parseField(parts[3] ?? '', 1, 12, MONTH_NAMES);
  const dayOfWeek = parseField(parts[4] ?? '', 0, 7, WEEKDAY_NAMES);
  if (!minute || !hour || !dayOfMonth || !month || !dayOfWeek) return null;
  return [minute, hour, dayOfMonth, month, dayOfWeek];
}

export function isValidCron(expression: string): boolean {
  return parseCron(expression) !== null;
}

export function cronMatches(expression: string, date: Date): boolean {
  const parsed = parseCron(expression);
  if (!parsed) return false;
  const [minute, hour, dayOfMonth, month, dayOfWeek] = parsed;
  if (!minute.values.has(date.getMinutes())) return false;
  if (!hour.values.has(date.getHours())) return false;
  if (!month.values.has(date.getMonth() + 1)) return false;

  const domMatches = dayOfMonth.values.has(date.getDate());
  const dowMatches = dayOfWeek.values.has(date.getDay());
  if (!dayOfMonth.wildcard && !dayOfWeek.wildcard) {
    return domMatches || dowMatches;
  }
  return domMatches && dowMatches;
}
