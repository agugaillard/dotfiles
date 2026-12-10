import type { OrcaProject } from './api';

export type OrcaProjectFilter = { host: string; path: string };

export function parseOrcaFilters(raw: string): OrcaProjectFilter[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      // Host ids can contain colons (ssh:..., runtime:...), so prefer the
      // separator that starts the path.
      let separator = -1;
      for (let index = 0; index < line.length; index += 1) {
        if (line[index] !== ':') continue;
        const rest = line.slice(index + 1);
        if (
          rest.startsWith('/') ||
          rest.startsWith('~') ||
          /^[A-Za-z]:[\\/]/.test(rest)
        ) {
          separator = index;
          break;
        }
      }
      if (separator === -1) separator = line.indexOf(':');
      if (separator === -1) return { host: '*', path: line };
      return {
        host: line.slice(0, separator).trim() || '*',
        path: line.slice(separator + 1).trim(),
      };
    })
    .filter((filter) => filter.path);
}

function globRegExp(pattern: string): RegExp {
  let out = '';
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index] ?? '';
    if (char === '*') {
      // Path filters are user-facing globs: `*` should match across folders
      // too, so `local:*Hub*` and `local:~/Dev/*/Hub/*` both work.
      out += '.*';
      if (pattern[index + 1] === '*') index += 1;
    } else if (char === '?') {
      out += '[^/]';
    } else {
      out += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${out}$`, 'i');
}

function homeRelativePath(path: string): string {
  return path
    .replace(/^\/Users\/[^/]+/, '~')
    .replace(/^\/home\/[^/]+/, '~')
    .replace(/^\/root(?=\/|$)/, '~');
}

function orcaPathMatches(pattern: string, path: string): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
  const candidate = pattern.trim().replace(/\\/g, '/');
  if (!candidate) return true;
  // `host:*` is the natural way to say "every project on this host".
  if (candidate === '*' || candidate === '**') return true;
  const regex = globRegExp(candidate);
  return (
    regex.test(normalized) ||
    regex.test(homeRelativePath(normalized)) ||
    (candidate.startsWith('~/') && regex.test(homeRelativePath(normalized)))
  );
}

function orcaHostMatches(pattern: string, project: OrcaProject): boolean {
  const candidates = [
    project.hostName,
    project.hostId,
    project.hostId.replace(/^runtime:/i, ''),
    project.environment ?? 'local',
  ].filter(Boolean);
  const regex = globRegExp(pattern.trim() || '*');
  return candidates.some((candidate) => regex.test(candidate));
}

export function projectMatchesFilters(
  project: OrcaProject,
  filters: OrcaProjectFilter[],
): boolean {
  if (filters.length === 0) return true;
  return filters.some(
    (filter) =>
      orcaHostMatches(filter.host, project) &&
      (orcaPathMatches(filter.path, project.path) ||
        project.workspaces.some((workspace) =>
          orcaPathMatches(filter.path, workspace.path),
        )),
  );
}
