import type { SkillSummary } from '../lib/api';

export type SkillReference = {
  name: string;
  path: string;
};

const SKILL_TOKEN_SOURCE = String.raw`\{\{skill:([a-z0-9][a-z0-9._-]{0,63})\}\}`;
const SKILL_TOKEN_RE = new RegExp(SKILL_TOKEN_SOURCE, 'g');
const SKILL_TOKEN_STRIP_RE = new RegExp(
  String.raw`[ \t]*` + SKILL_TOKEN_SOURCE + String.raw`[ \t]*`,
  'g',
);

export function skillTokenRegex(): RegExp {
  return new RegExp(SKILL_TOKEN_SOURCE, 'g');
}

export function formatSkillToken(slug: string): string {
  return `{{skill:${slug}}}`;
}

export function uniqueSkillsBySlug(skills: SkillSummary[]): SkillSummary[] {
  const seen = new Set<string>();
  return skills.filter((skill) => {
    const key = skill.slug.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function buildSkillLookup(
  skills: SkillSummary[],
): Map<string, SkillSummary> {
  const lookup = new Map<string, SkillSummary>();
  for (const skill of skills) {
    const key = skill.slug.toLowerCase();
    if (!lookup.has(key)) lookup.set(key, skill);
  }
  return lookup;
}

export function cleanComposerText(value: string): string {
  return value
    .replace(SKILL_TOKEN_STRIP_RE, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .trim();
}

export function extractSkillReferences(
  value: string,
  skills: SkillSummary[] | Map<string, SkillSummary>,
): SkillReference[] {
  const lookup = Array.isArray(skills) ? buildSkillLookup(skills) : skills;
  const references: SkillReference[] = [];
  const seen = new Set<string>();
  for (const match of value.matchAll(skillTokenRegex())) {
    const slug = (match[1] ?? '').toLowerCase();
    const skill = lookup.get(slug);
    if (!skill) continue;
    const key = `${skill.name}\0${skill.filePath}`;
    if (seen.has(key)) continue;
    seen.add(key);
    references.push({ name: skill.name, path: skill.filePath });
  }
  return references;
}

export function stripSkillTokens(value: string): string {
  return value.replace(SKILL_TOKEN_RE, '');
}
