import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ConfigError,
  listCreatedSkillIds,
  markSkillCreatedByApp,
  unmarkSkillCreatedByApp,
} from './db.js';

export type SkillSource = 'agents' | 'claude' | 'codex' | 'gemini';

export type SkillRootInfo = {
  source: SkillSource;
  label: string;
  dir: string;
  displayDir: string;
  exists: boolean;
};

export type SkillSourceRef = {
  source: SkillSource;
  path: string;
  displayPath: string;
  isSymlink: boolean;
};

export type SkillSummary = {
  id: string;
  slug: string;
  name: string;
  description: string;
  primarySource: SkillSource;
  sources: SkillSourceRef[];
  filePath: string;
  displayFilePath: string;
  realFilePath: string;
  displayRealFilePath: string;
  isExternalSymlink: boolean;
  createdByApp: boolean;
  updatedAt: string;
  sizeBytes: number;
  extraFiles: string[];
};

export type SkillDetail = SkillSummary & {
  content: string;
  body: string;
};

const SKILL_ROOT_DEFS: { source: SkillSource; label: string; rel: string[] }[] = [
  { source: 'agents', label: 'Agents', rel: ['.agents', 'skills'] },
  { source: 'claude', label: 'Claude', rel: ['.claude', 'skills'] },
  { source: 'codex', label: 'Codex', rel: ['.codex', 'skills'] },
  { source: 'gemini', label: 'Gemini', rel: ['.gemini', 'config', 'skills'] },
];

function skillIdFor(source: SkillSource, slug: string): string {
  return source === 'agents' ? slug : `${source}:${slug}`;
}

const VALID_SOURCES = new Set<SkillSource>(SKILL_ROOT_DEFS.map((r) => r.source));
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MAX_SKILL_BYTES = 512 * 1024;

function homeDir(): string {
  return os.homedir();
}

function toDisplayPath(fullPath: string): string {
  const home = homeDir();
  if (fullPath === home) return '~';
  if (fullPath.startsWith(home + path.sep)) {
    return `~/${fullPath.slice(home.length + 1)}`;
  }
  return fullPath;
}

export function listSkillRoots(): SkillRootInfo[] {
  const home = homeDir();
  return SKILL_ROOT_DEFS.map((def) => {
    const dir = path.join(home, ...def.rel);
    let exists = false;
    try {
      exists = fs.statSync(dir).isDirectory();
    } catch {
      exists = false;
    }
    return {
      source: def.source,
      label: def.label,
      dir,
      displayDir: toDisplayPath(dir),
      exists,
    };
  });
}

function rootDirFor(source: SkillSource): string {
  const def = SKILL_ROOT_DEFS.find((item) => item.source === source);
  if (!def) throw new ConfigError(`Unknown skill directory "${source}".`, 400);
  return path.join(homeDir(), ...def.rel);
}

function isInsideDir(targetPath: string, parentDir: string): boolean {
  const rel = path.relative(parentDir, targetPath);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function isInsideAnySkillRoot(realDirPath: string): boolean {
  for (const def of SKILL_ROOT_DEFS) {
    const root = path.join(homeDir(), ...def.rel);
    let resolvedRoot = root;
    try {
      resolvedRoot = fs.realpathSync(root);
    } catch {
      // root does not exist yet
    }
    if (isInsideDir(realDirPath, resolvedRoot) || isInsideDir(realDirPath, root)) {
      return true;
    }
  }
  return false;
}

export function parseSkillFrontmatter(raw: string): {
  name: string;
  description: string;
  body: string;
} {
  const normalized = raw.replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/);
  if (!match) {
    return {
      name: '',
      description: extractFallbackDescription(normalized),
      body: normalized.trim(),
    };
  }
  const fm = match[1] ?? '';
  const body = (match[2] ?? '').trim();
  const fields: Record<string, string> = {};
  const lines = fm.split('\n');
  let activeKey: string | null = null;
  for (const line of lines) {
    if (activeKey && /^\s+/.test(line)) {
      const part = line.trim();
      fields[activeKey] = fields[activeKey] ? `${fields[activeKey]} ${part}` : part;
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) {
      activeKey = null;
      continue;
    }
    const key = kv[1].toLowerCase();
    let value = (kv[2] ?? '').trim();
    if (value === '|' || value === '>' || value === '|-' || value === '>-') {
      fields[key] = '';
      activeKey = key;
      continue;
    }
    activeKey = null;
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    fields[key] = value;
  }

  return {
    name: fields.name?.trim() ?? '',
    description: fields.description?.trim() || extractFallbackDescription(body),
    body,
  };
}

function extractFallbackDescription(markdown: string): string {
  for (const line of markdown.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#') || trimmed.startsWith('```') || trimmed.startsWith('---')) {
      continue;
    }
    return trimmed.slice(0, 220);
  }
  return '';
}

function yamlScalar(value: string): string {
  const cleaned = value.replace(/\r?\n+/g, ' ').trim();
  if (!cleaned) return '""';
  if (/[:#[\]{}&*!|>'"%@`]/.test(cleaned) || /^\s|\s$/.test(cleaned)) {
    return JSON.stringify(cleaned);
  }
  return cleaned;
}

function ensureFrontmatter(
  rawContent: string,
  name: string,
  description: string,
): string {
  const normalized = rawContent.replace(/\r\n/g, '\n');
  if (/^---\n[\s\S]*?\n---(?:\n|$)/.test(normalized)) {
    return normalized.endsWith('\n') ? normalized : `${normalized}\n`;
  }
  const lines = ['---', `name: ${yamlScalar(name)}`];
  if (description.trim()) {
    lines.push(`description: ${yamlScalar(description)}`);
  }
  lines.push('---', '');
  const body = normalized.trim();
  if (body) lines.push(body, '');
  return lines.join('\n');
}

function listExtraFiles(dirPath: string): string[] {
  try {
    return fs
      .readdirSync(dirPath, { withFileTypes: true })
      .filter((entry) => !entry.name.startsWith('.') && entry.name !== 'SKILL.md')
      .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
      .sort((a, b) => a.localeCompare(b))
      .slice(0, 12);
  } catch {
    return [];
  }
}

type ScannedSkill = {
  summary: SkillSummary;
  realDirPath: string;
};

function scanSkills(): ScannedSkill[] {
  const byRealFile = new Map<
    string,
    {
      slug: string;
      primarySource: SkillSource;
      primaryIsSymlink: boolean;
      filePath: string;
      realFilePath: string;
      realDirPath: string;
      sources: SkillSourceRef[];
    }
  >();

  for (const def of SKILL_ROOT_DEFS) {
    const rootDir = path.join(homeDir(), ...def.rel);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(rootDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const entryPath = path.join(rootDir, entry.name);
      let lstat: fs.Stats;
      let stat: fs.Stats;
      try {
        lstat = fs.lstatSync(entryPath);
        stat = fs.statSync(entryPath);
      } catch {
        continue;
      }
      if (!stat.isDirectory()) continue;

      const skillFile = path.join(entryPath, 'SKILL.md');
      try {
        if (!fs.statSync(skillFile).isFile()) continue;
      } catch {
        continue;
      }

      let realFilePath: string;
      try {
        realFilePath = fs.realpathSync(skillFile);
      } catch {
        continue;
      }
      const realDirPath = path.dirname(realFilePath);
      const sourceRef: SkillSourceRef = {
        source: def.source,
        path: entryPath,
        displayPath: toDisplayPath(entryPath),
        isSymlink: lstat.isSymbolicLink(),
      };

      const existing = byRealFile.get(realFilePath);
      if (existing) {
        if (!existing.sources.some((s) => s.source === def.source && s.path === entryPath)) {
          existing.sources.push(sourceRef);
        }
        // Prefer the real (non-symlink) directory over any symlink alias.
        if (existing.primaryIsSymlink && !sourceRef.isSymlink) {
          existing.primarySource = def.source;
          existing.slug = entry.name;
          existing.filePath = skillFile;
          existing.primaryIsSymlink = false;
        }
      } else {
        byRealFile.set(realFilePath, {
          slug: entry.name,
          primarySource: def.source,
          primaryIsSymlink: sourceRef.isSymlink,
          filePath: skillFile,
          realFilePath,
          realDirPath,
          sources: [sourceRef],
        });
      }
    }
  }

  const createdSkillIds = new Set(listCreatedSkillIds());
  const results: ScannedSkill[] = [];
  for (const item of byRealFile.values()) {
    let raw = '';
    let stat: fs.Stats;
    try {
      stat = fs.statSync(item.realFilePath);
      raw = fs.readFileSync(item.realFilePath, 'utf8');
    } catch {
      continue;
    }
    const parsed = parseSkillFrontmatter(raw);
    const id = skillIdFor(item.primarySource, item.slug);
    results.push({
      realDirPath: item.realDirPath,
      summary: {
        id,
        slug: item.slug,
        name: parsed.name || item.slug,
        description: parsed.description,
        primarySource: item.primarySource,
        sources: item.sources,
        filePath: item.filePath,
        displayFilePath: toDisplayPath(item.filePath),
        realFilePath: item.realFilePath,
        displayRealFilePath: toDisplayPath(item.realFilePath),
        isExternalSymlink: !isInsideAnySkillRoot(item.realDirPath),
        createdByApp: createdSkillIds.has(id),
        updatedAt: stat.mtime.toISOString(),
        sizeBytes: stat.size,
        extraFiles: listExtraFiles(item.realDirPath),
      },
    });
  }

  results.sort((a, b) => a.summary.name.localeCompare(b.summary.name));
  return results;
}

export function listSkills(): { roots: SkillRootInfo[]; skills: SkillSummary[] } {
  return {
    roots: listSkillRoots(),
    skills: scanSkills().map((item) => item.summary),
  };
}

function findScannedSkill(id: string): ScannedSkill {
  const cleanId = id.trim();
  const found = scanSkills().find((item) => item.summary.id === cleanId);
  if (!found) {
    throw new ConfigError('Skill not found.', 404);
  }
  return found;
}

export function getSkill(id: string): SkillDetail {
  const found = findScannedSkill(id);
  const raw = fs.readFileSync(found.summary.realFilePath, 'utf8');
  const parsed = parseSkillFrontmatter(raw);
  return {
    ...found.summary,
    content: raw,
    body: parsed.body,
  };
}

function normalizeSlug(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  const slug = value
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  if (!slug || !SLUG_RE.test(slug) || slug === '.' || slug === '..') {
    throw new ConfigError(
      'Skill slug must use lowercase letters, numbers, hyphens, or underscores.',
      400,
    );
  }
  return slug;
}

function parseSource(raw: unknown, fallback: SkillSource = 'agents'): SkillSource {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw === 'string' && VALID_SOURCES.has(raw as SkillSource)) {
    return raw as SkillSource;
  }
  throw new ConfigError(`Invalid skill directory "${String(raw)}".`, 400);
}

function parseSymlinkTargets(raw: unknown, primary: SkillSource): SkillSource[] {
  if (!Array.isArray(raw)) return [];
  const targets: SkillSource[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && VALID_SOURCES.has(item as SkillSource) && item !== primary) {
      if (!targets.includes(item as SkillSource)) targets.push(item as SkillSource);
    }
  }
  return targets;
}

function syncSymlinks(
  realDirPath: string,
  slug: string,
  primarySource: SkillSource,
  desiredTargets: SkillSource[],
): void {
  const desiredSet = new Set<SkillSource>(desiredTargets);

  for (const def of SKILL_ROOT_DEFS) {
    if (def.source === primarySource) continue;
    const rootDir = path.join(homeDir(), ...def.rel);
    const linkPath = path.join(rootDir, slug);

    let existsLstat: fs.Stats | null = null;
    try {
      existsLstat = fs.lstatSync(linkPath);
    } catch {
      existsLstat = null;
    }

    if (desiredSet.has(def.source)) {
      if (existsLstat) {
        // Already exists — leave untouched if it already points here or is a real dir
        continue;
      }
      fs.mkdirSync(rootDir, { recursive: true });
      const relativeTarget = path.relative(rootDir, realDirPath);
      fs.symlinkSync(relativeTarget, linkPath);
    } else if (existsLstat?.isSymbolicLink()) {
      // Only remove symlink if it points to this skill's real directory
      try {
        if (fs.realpathSync(linkPath) === realDirPath) {
          fs.unlinkSync(linkPath);
        }
      } catch {
        // ignore broken or mismatched symlink
      }
    }
  }
}

export function createSkill(input: Record<string, unknown>): SkillDetail {
  const rawName = typeof input.name === 'string' ? input.name.trim() : '';
  const slug = normalizeSlug(input.slug || rawName);
  const name = rawName || slug;
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  const rawContent = typeof input.content === 'string' ? input.content : '';
  if (Buffer.byteLength(rawContent, 'utf8') > MAX_SKILL_BYTES) {
    throw new ConfigError('Skill content is too large (max 512 KB).', 400);
  }

  const source = parseSource(input.source, 'agents');
  const symlinkTargets =
    input.symlinkTo === undefined || input.symlinkTo === null
      ? SKILL_ROOT_DEFS.map((def) => def.source).filter((item) => item !== source)
      : parseSymlinkTargets(input.symlinkTo, source);
  const rootDir = rootDirFor(source);
  const skillDir = path.join(rootDir, slug);
  if (!isInsideDir(skillDir, rootDir)) {
    throw new ConfigError('Invalid skill directory path.', 400);
  }

  if (fs.existsSync(skillDir)) {
    throw new ConfigError(`A skill named "${slug}" already exists in ${toDisplayPath(rootDir)}.`, 409);
  }

  const finalContent = ensureFrontmatter(rawContent, name, description);
  fs.mkdirSync(skillDir, { recursive: true });
  const skillFile = path.join(skillDir, 'SKILL.md');
  fs.writeFileSync(skillFile, finalContent, 'utf8');

  const realDirPath = fs.realpathSync(skillDir);
  if (symlinkTargets.length > 0) {
    syncSymlinks(realDirPath, slug, source, symlinkTargets);
  }

  const created = getSkill(skillIdFor(source, slug));
  markSkillCreatedByApp(created.id);
  return { ...created, createdByApp: true };
}

export function updateSkill(id: string, input: Record<string, unknown>): SkillDetail {
  const found = findScannedSkill(id);
  const content = typeof input.content === 'string' ? input.content : null;
  if (content === null) {
    throw new ConfigError('Skill content is required.', 400);
  }
  if (Buffer.byteLength(content, 'utf8') > MAX_SKILL_BYTES) {
    throw new ConfigError('Skill content is too large (max 512 KB).', 400);
  }

  const normalized = content.replace(/\r\n/g, '\n');
  fs.writeFileSync(
    found.summary.realFilePath,
    normalized.endsWith('\n') ? normalized : `${normalized}\n`,
    'utf8',
  );

  if (Array.isArray(input.symlinkTo)) {
    const symlinkTargets = parseSymlinkTargets(input.symlinkTo, found.summary.primarySource);
    syncSymlinks(
      found.realDirPath,
      found.summary.slug,
      found.summary.primarySource,
      symlinkTargets,
    );
  }

  return getSkill(found.summary.id);
}

export function deleteSkill(id: string): { ok: boolean; keptExternalTarget: boolean } {
  const found = findScannedSkill(id);

  // Remove any symlinks across all scanned roots first.
  for (const ref of found.summary.sources) {
    try {
      const lstat = fs.lstatSync(ref.path);
      if (lstat.isSymbolicLink()) {
        fs.unlinkSync(ref.path);
      }
    } catch {
      // ignore already removed
    }
  }

  unmarkSkillCreatedByApp(found.summary.id);

  // If the real directory lives OUTSIDE the agent skill roots (for example
  // ~/Dev/me/skills/personal), never delete the user's external source repo.
  if (found.summary.isExternalSymlink) {
    return { ok: true, keptExternalTarget: true };
  }

  // Remove real directories that live directly inside scanned agent roots.
  for (const ref of found.summary.sources) {
    const rootDir = rootDirFor(ref.source);
    if (!isInsideDir(ref.path, rootDir)) continue;
    try {
      if (fs.existsSync(ref.path)) {
        fs.rmSync(ref.path, { recursive: true, force: true });
      }
    } catch {
      // ignore if already removed
    }
  }

  return { ok: true, keptExternalTarget: false };
}
