import { getAppSettings } from './db.js';

function globToRegExp(pattern: string): RegExp {
  let source = '';
  for (const char of pattern) {
    if (char === '*') {
      source += '.*';
    } else if (char === '?') {
      source += '.';
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${source}$`, 'i');
}

export function parseAwsProfileFilters(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

export function awsProfileMatchesFilters(
  name: string,
  filters: string[],
): boolean {
  if (filters.length === 0) return true;
  return filters.some((pattern) => globToRegExp(pattern).test(name));
}

export function currentAwsProfileFilters(): string[] {
  return parseAwsProfileFilters(getAppSettings().awsProfileFilters);
}

export function filterAwsProfileNames<T extends string>(
  names: T[],
  filters: string[] = currentAwsProfileFilters(),
): T[] {
  if (filters.length === 0) return names;
  return names.filter((name) => awsProfileMatchesFilters(name, filters));
}
