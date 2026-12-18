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

export type SkillBrowseEntry = {
  name: string;
  path: string;
  displayPath: string;
  hasSkillMd: boolean;
};

export type SkillBrowseResult = {
  path: string;
  displayPath: string;
  parent: string | null;
  hasSkillMd: boolean;
  entries: SkillBrowseEntry[];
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

export type SkillFile = {
  path: string;
  content: string;
};

export type SkillDetail = SkillSummary & {
  content: string;
  body: string;
  files: SkillFile[];
};

const SKILL_ROOT_DEFS: { source: SkillSource; label: string; rel: string[] }[] = [
  { source: 'agents', label: 'Agents', rel: ['.agents', 'skills'] },
  { source: 'claude', label: 'Claude', rel: ['.claude', 'skills'] },
  { source: 'codex', label: 'Codex', rel: ['.codex', 'skills'] },
  { source: 'gemini', label: 'Gemini', rel: ['.gemini', 'config', 'skills'] },
];

const VALID_SOURCES = new Set<SkillSource>(SKILL_ROOT_DEFS.map((r) => r.source));
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MAX_SKILL_BYTES = 512 * 1024;
const MAX_EXTRA_FILES = 50;
const MAX_EXTRA_FILE_BYTES = 512 * 1024;
const MAX_EXTRA_TOTAL_BYTES = 2 * 1024 * 1024;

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

function normalizeExtraFilePath(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new ConfigError('Skill file path must be a string.', 400);
  }
  const value = raw.trim().replace(/\\/g, '/');
  if (!value) {
    throw new ConfigError('Skill file path is required.', 400);
  }
  if (value.length > 240 || value.includes('\0') || value.startsWith('/')) {
    throw new ConfigError(`Invalid skill file path "${value}".`, 400);
  }
  const segments = value.split('/');
  if (
    segments.some(
      (segment) => !segment || segment === '.' || segment === '..' || segment.startsWith('.'),
    )
  ) {
    throw new ConfigError(`Invalid skill file path "${value}".`, 400);
  }
  if (segments.length === 1 && segments[0].toLowerCase() === 'skill.md') {
    throw new ConfigError('Use the content field for SKILL.md.', 400);
  }
  return segments.join('/');
}

function parseSkillFilesInput(raw: unknown): SkillFile[] | null {
  if (raw === undefined) return null;

  const entries: { path: unknown; content: unknown }[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') {
        throw new ConfigError('Each skill file must have path and content.', 400);
      }
      const record = item as Record<string, unknown>;
      entries.push({ path: record.path, content: record.content });
    }
  } else if (raw && typeof raw === 'object') {
    for (const [filePath, content] of Object.entries(raw as Record<string, unknown>)) {
      entries.push({ path: filePath, content });
    }
  } else {
    throw new ConfigError('Skill files must be an array or object.', 400);
  }

  if (entries.length > MAX_EXTRA_FILES) {
    throw new ConfigError(`Too many skill files (max ${MAX_EXTRA_FILES}).`, 400);
  }

  const seen = new Set<string>();
  const files: SkillFile[] = [];
  let totalBytes = 0;
  for (const entry of entries) {
    const filePath = normalizeExtraFilePath(entry.path);
    if (seen.has(filePath)) {
      throw new ConfigError(`Duplicate skill file "${filePath}".`, 400);
    }
    seen.add(filePath);
    const content = typeof entry.content === 'string' ? entry.content : '';
    const bytes = Buffer.byteLength(content, 'utf8');
    if (bytes > MAX_EXTRA_FILE_BYTES) {
      throw new ConfigError(`Skill file "${filePath}" is too large (max 512 KB).`, 400);
    }
    totalBytes += bytes;
    if (totalBytes > MAX_EXTRA_TOTAL_BYTES) {
      throw new ConfigError('Skill files are too large in total (max 2 MB).', 400);
    }
    files.push({ path: filePath, content });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

function readExtraFiles(dirPath: string): SkillFile[] {
  const files: SkillFile[] = [];
  const walk = (dir: string, prefix: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(dir, entry.name);
      const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(fullPath, relPath);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!prefix && entry.name === 'SKILL.md') continue;
      if (files.length >= MAX_EXTRA_FILES) return;
      try {
        const buffer = fs.readFileSync(fullPath);
        if (buffer.length > MAX_EXTRA_FILE_BYTES || buffer.includes(0)) continue;
        files.push({ path: relPath, content: buffer.toString('utf8') });
      } catch {
        // ignore unreadable files
      }
    }
  };
  walk(dirPath, '');
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

function writeExtraFiles(skillDir: string, files: SkillFile[]): void {
  for (const file of files) {
    const target = path.join(skillDir, ...file.path.split('/'));
    if (!isInsideDir(target, skillDir)) {
      throw new ConfigError(`Invalid skill file path "${file.path}".`, 400);
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.content, 'utf8');
  }
}

function removeEmptySubdirs(dirPath: string): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const child = path.join(dirPath, entry.name);
    removeEmptySubdirs(child);
    try {
      if (fs.readdirSync(child).length === 0) fs.rmdirSync(child);
    } catch {
      // ignore
    }
  }
}

function syncExtraFiles(skillDir: string, files: SkillFile[]): void {
  const desired = new Set(files.map((file) => file.path));
  const existing = readExtraFiles(skillDir);
  writeExtraFiles(skillDir, files);
  for (const file of existing) {
    if (desired.has(file.path)) continue;
    const target = path.join(skillDir, ...file.path.split('/'));
    if (!isInsideDir(target, skillDir)) continue;
    try {
      const lstat = fs.lstatSync(target);
      if (lstat.isFile()) fs.unlinkSync(target);
    } catch {
      // ignore already removed
    }
  }
  removeEmptySubdirs(skillDir);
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
    const id = `${item.primarySource}:${item.slug}`;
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
    files: readExtraFiles(found.realDirPath),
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

function parseLinkTargets(raw: unknown): SkillSource[] {
  if (!Array.isArray(raw)) {
    throw new ConfigError('symlinkTo must be an array of skill directories.', 400);
  }
  const targets: SkillSource[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && VALID_SOURCES.has(item as SkillSource)) {
      if (!targets.includes(item as SkillSource)) targets.push(item as SkillSource);
    }
  }
  if (targets.length === 0) {
    throw new ConfigError('Choose at least one directory for the symlinks.', 400);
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
      let realRootDir = rootDir;
      try {
        realRootDir = fs.realpathSync(rootDir);
      } catch {
        // fall back to the logical root path
      }
      const relativeTarget = path.relative(realRootDir, realDirPath);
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
  const extraFiles = parseSkillFilesInput(input.files) ?? [];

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
  try {
    fs.writeFileSync(skillFile, finalContent, 'utf8');
    if (extraFiles.length > 0) writeExtraFiles(skillDir, extraFiles);
  } catch (err) {
    try {
      fs.rmSync(skillDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failure
    }
    throw err;
  }

  const realDirPath = fs.realpathSync(skillDir);
  if (symlinkTargets.length > 0) {
    syncSymlinks(realDirPath, slug, source, symlinkTargets);
  }

  const created = getSkill(`${source}:${slug}`);
  markSkillCreatedByApp(created.id);
  return { ...created, createdByApp: true };
}

function expandHomePath(raw: string): string {
  if (raw === '~') return homeDir();
  if (raw.startsWith('~/')) return path.join(homeDir(), raw.slice(2));
  return raw;
}

function hasSkillMd(dirPath: string): boolean {
  try {
    return fs.statSync(path.join(dirPath, 'SKILL.md')).isFile();
  } catch {
    return false;
  }
}

export function browseSkillDirs(rawPath: unknown): SkillBrowseResult {
  const input = typeof rawPath === 'string' && rawPath.trim() ? rawPath.trim() : '~';
  const target = path.resolve(expandHomePath(input));
  let stat: fs.Stats;
  try {
    stat = fs.statSync(target);
  } catch {
    throw new ConfigError(`Directory "${input}" does not exist.`, 404);
  }
  if (!stat.isDirectory()) {
    throw new ConfigError(`Path "${input}" is not a directory.`, 400);
  }

  let dirents: fs.Dirent[] = [];
  try {
    dirents = fs.readdirSync(target, { withFileTypes: true });
  } catch {
    throw new ConfigError(`Cannot read directory "${input}".`, 400);
  }
  const entries: SkillBrowseEntry[] = [];
  for (const entry of dirents) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(target, entry.name);
    let isDir = entry.isDirectory();
    if (!isDir && entry.isSymbolicLink()) {
      try {
        isDir = fs.statSync(fullPath).isDirectory();
      } catch {
        isDir = false;
      }
    }
    if (!isDir) continue;
    entries.push({
      name: entry.name,
      path: fullPath,
      displayPath: toDisplayPath(fullPath),
      hasSkillMd: hasSkillMd(fullPath),
    });
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const parentPath = path.dirname(target);
  return {
    path: target,
    displayPath: toDisplayPath(target),
    parent: parentPath === target ? null : parentPath,
    hasSkillMd: hasSkillMd(target),
    entries,
  };
}

export function importSkillFromPath(input: Record<string, unknown>): SkillDetail {
  const rawPath = typeof input.path === 'string' ? input.path.trim() : '';
  if (!rawPath) {
    throw new ConfigError('Skill folder path is required.', 400);
  }
  const sourcePath = path.resolve(expandHomePath(rawPath));
  let stat: fs.Stats;
  try {
    stat = fs.statSync(sourcePath);
  } catch {
    throw new ConfigError(`Skill folder "${rawPath}" does not exist.`, 404);
  }
  if (!stat.isDirectory()) {
    throw new ConfigError(`Skill path "${rawPath}" is not a folder.`, 400);
  }
  const skillFile = path.join(sourcePath, 'SKILL.md');
  let rawContent: string;
  try {
    if (!fs.statSync(skillFile).isFile()) {
      throw new Error('not a file');
    }
    rawContent = fs.readFileSync(skillFile, 'utf8');
  } catch {
    throw new ConfigError(
      `Folder "${rawPath}" does not contain a SKILL.md file at its root.`,
      400,
    );
  }
  if (Buffer.byteLength(rawContent, 'utf8') > MAX_SKILL_BYTES) {
    throw new ConfigError('Skill content is too large (max 512 KB).', 400);
  }

  const parsed = parseSkillFrontmatter(rawContent);
  const folderName = path.basename(sourcePath);
  const name = parsed.name || folderName;
  const slug = normalizeSlug(
    typeof input.slug === 'string' && input.slug.trim() ? input.slug : name,
  );
  const resolvedSource = fs.realpathSync(sourcePath);
  if (input.link === true) {
    const targets =
      input.symlinkTo === undefined || input.symlinkTo === null
        ? SKILL_ROOT_DEFS.map((def) => def.source)
        : parseLinkTargets(input.symlinkTo);
    for (const targetSource of targets) {
      const targetRoot = rootDirFor(targetSource);
      const linkPath = path.join(targetRoot, slug);
      if (!isInsideDir(linkPath, targetRoot)) {
        throw new ConfigError('Invalid skill directory path.', 400);
      }
      let exists = false;
      try {
        fs.lstatSync(linkPath);
        exists = true;
      } catch {
        exists = false;
      }
      if (exists) {
        throw new ConfigError(
          `A skill named "${slug}" already exists in ${toDisplayPath(targetRoot)}.`,
          409,
        );
      }
    }

    const createdLinks: string[] = [];
    try {
      for (const targetSource of targets) {
        const targetRoot = rootDirFor(targetSource);
        fs.mkdirSync(targetRoot, { recursive: true });
        const realRoot = fs.realpathSync(targetRoot);
        const linkPath = path.join(targetRoot, slug);
        const relativeTarget = path.relative(realRoot, resolvedSource);
        fs.symlinkSync(relativeTarget, linkPath);
        createdLinks.push(linkPath);
      }
    } catch (err) {
      for (const linkPath of createdLinks) {
        try {
          fs.unlinkSync(linkPath);
        } catch {
          // ignore cleanup failure
        }
      }
      throw err;
    }

    const scanSource =
      SKILL_ROOT_DEFS.find((def) => targets.includes(def.source))?.source ?? 'agents';
    const created = getSkill(`${scanSource}:${slug}`);
    markSkillCreatedByApp(created.id);
    return { ...created, createdByApp: true };
  }

  const source = parseSource(input.source, 'agents');
  const symlinkTargets =
    input.symlinkTo === undefined || input.symlinkTo === null
      ? SKILL_ROOT_DEFS.map((def) => def.source).filter((item) => item !== source)
      : parseSymlinkTargets(input.symlinkTo, source);
  const rootDir = rootDirFor(source);
  const targetPath = path.join(rootDir, slug);
  if (!isInsideDir(targetPath, rootDir)) {
    throw new ConfigError('Invalid skill directory path.', 400);
  }
  let targetExists = false;
  try {
    fs.lstatSync(targetPath);
    targetExists = true;
  } catch {
    targetExists = false;
  }
  if (targetExists) {
    throw new ConfigError(
      `A skill named "${slug}" already exists in ${toDisplayPath(rootDir)}.`,
      409,
    );
  }

  return createSkill({
    name,
    slug,
    description: parsed.description,
    content: rawContent,
    source,
    symlinkTo: input.symlinkTo,
    files: readExtraFiles(resolvedSource),
  });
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
  const extraFiles = parseSkillFilesInput(input.files);

  const normalized = content.replace(/\r\n/g, '\n');
  fs.writeFileSync(
    found.summary.realFilePath,
    normalized.endsWith('\n') ? normalized : `${normalized}\n`,
    'utf8',
  );

  if (extraFiles !== null) {
    syncExtraFiles(found.realDirPath, extraFiles);
  }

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
