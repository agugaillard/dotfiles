type CronField = {
  values: Set<number>;
  wildcard: boolean;
};

function parseField(raw: string, min: number, max: number): CronField | null {
  if (!raw) return null;
  const values = new Set<number>();
  const wildcard = raw === '*';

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
    if (rangePart === '*') {
      start = min;
      end = max;
    } else if (rangePart.includes('-')) {
      const [startPart, endPart, ...more] = rangePart.split('-');
      if (more.length > 0) return null;
      start = Number(startPart);
      end = Number(endPart);
    } else {
      start = Number(rangePart);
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
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const minute = parseField(parts[0] ?? '', 0, 59);
  const hour = parseField(parts[1] ?? '', 0, 23);
  const dayOfMonth = parseField(parts[2] ?? '', 1, 31);
  const month = parseField(parts[3] ?? '', 1, 12);
  const dayOfWeek = parseField(parts[4] ?? '', 0, 7);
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
