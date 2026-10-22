// Agent Skills (https://agentskills.io) for the InfonexAgent build loop.
//
// Progressive disclosure: the system prompt only ever carries a one-line
// index (name + description per skill). The agent pulls a skill's full
// SKILL.md — or a bundled resource file — into context on demand via the
// use_skill tool, so skill bodies never sit in the prompt permanently.
//
// Skills live in server/skills/<name>/SKILL.md with optional resource files
// (themes/*.md, reference/*.md, templates/*). Sourced from
// https://github.com/anthropics/skills (Apache 2.0 / source-available; each
// skill folder keeps its LICENSE.txt).

import { readFileSync, readdirSync, existsSync, statSync } from 'fs';
import path from 'path';

export interface SkillMeta {
  name: string;
  description: string;
  resources: string[];
}

const SKILLS_DIR = path.join(process.cwd(), 'server/skills');
// Keep a single load bounded so one tool call can't blow the context window.
const MAX_FILE_BYTES = 64 * 1024;
const TEXT_EXTENSIONS = new Set(['.md', '.txt', '.js', '.html', '.css', '.py', '.json', '.xml', '.ts']);

let cachedIndex: SkillMeta[] | null = null;

function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const match = raw.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!match) return { meta: {}, body: raw };
  const meta: Record<string, string> = {};
  let currentKey: string | null = null;
  for (const line of match[1].split('\n')) {
    const kv = line.match(/^([A-Za-z_-]+):\s*(.*)$/);
    if (kv) {
      currentKey = kv[1];
      // "|-"/">-" style block scalars: value continues on indented lines
      meta[currentKey] = kv[2].replace(/^[|>]-?\s*$/, '').trim();
    } else if (currentKey && /^\s+\S/.test(line)) {
      meta[currentKey] = (meta[currentKey] ? meta[currentKey] + ' ' : '') + line.trim();
    }
  }
  return { meta, body: raw.slice(match[0].length) };
}

function listResourceFiles(skillDir: string): string[] {
  const resources: string[] = [];
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(path.join(dir, entry.name), rel);
      } else if (
        entry.name !== 'SKILL.md' &&
        entry.name !== 'LICENSE.txt' &&
        TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())
      ) {
        resources.push(rel);
      }
    }
  };
  walk(skillDir, '');
  return resources.sort();
}

/** All installed skills with name, description, and resource file listing. */
export function listSkills(): SkillMeta[] {
  if (cachedIndex) return cachedIndex;
  const skills: SkillMeta[] = [];
  if (!existsSync(SKILLS_DIR)) return skills;
  for (const entry of readdirSync(SKILLS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillFile = path.join(SKILLS_DIR, entry.name, 'SKILL.md');
    if (!existsSync(skillFile)) continue;
    try {
      const { meta } = parseFrontmatter(readFileSync(skillFile, 'utf-8'));
      skills.push({
        name: meta.name || entry.name,
        description: (meta.description || '').slice(0, 500),
        resources: listResourceFiles(path.join(SKILLS_DIR, entry.name)),
      });
    } catch (err) {
      console.warn(`[Skills] Failed to index skill ${entry.name}:`, err);
    }
  }
  cachedIndex = skills.sort((a, b) => a.name.localeCompare(b.name));
  return cachedIndex;
}

/**
 * One-line-per-skill index for the system prompt. Deliberately tiny — the
 * bodies are only loaded via use_skill.
 */
export function renderSkillsIndex(): string {
  const skills = listSkills();
  if (skills.length === 0) return '';
  const lines = skills.map(s => `- ${s.name}: ${s.description.split('. ')[0]}`);
  return [
    'AVAILABLE SKILLS (expert playbooks — load on demand, never guess their contents):',
    ...lines,
    'When a task matches a skill, call use_skill with its name BEFORE doing the work, then follow the returned instructions. Skills may list resource files (themes, references, templates) — load one with use_skill {name, resource} only when the instructions point you to it.',
  ].join('\n');
}

export interface SkillLoadResult {
  success: boolean;
  skill?: string;
  resource?: string;
  content?: string;
  resources?: string[];
  error?: string;
}

/**
 * Load a skill's SKILL.md, or one of its bundled resource files.
 * Paths are validated against the skill directory (no traversal).
 */
export function loadSkill(name: string, resource?: string): SkillLoadResult {
  const skills = listSkills();
  const meta = skills.find(s => s.name === name);
  const dirName = meta ? name : null;
  if (!dirName || !/^[a-z0-9-]+$/.test(dirName)) {
    return {
      success: false,
      error: `Unknown skill "${name}". Available: ${skills.map(s => s.name).join(', ')}`,
    };
  }

  const skillDir = path.join(SKILLS_DIR, dirName);
  let target = path.join(skillDir, 'SKILL.md');
  if (resource) {
    const resolved = path.resolve(skillDir, resource);
    if (!resolved.startsWith(skillDir + path.sep)) {
      return { success: false, error: 'Invalid resource path.' };
    }
    if (!meta!.resources.includes(resource)) {
      return {
        success: false,
        error: `Unknown resource "${resource}" in skill "${name}". Available: ${meta!.resources.join(', ') || '(none)'}`,
      };
    }
    target = resolved;
  }

  try {
    const size = statSync(target).size;
    let content = readFileSync(target, 'utf-8');
    if (size > MAX_FILE_BYTES) {
      content = content.slice(0, MAX_FILE_BYTES) + '\n\n[…truncated — file exceeds the 64KB load cap]';
    }
    if (!resource) {
      // Strip frontmatter (already surfaced in the index) to save tokens.
      content = parseFrontmatter(content).body;
    }
    return {
      success: true,
      skill: name,
      resource,
      content,
      resources: resource ? undefined : meta!.resources,
    };
  } catch (err: any) {
    return { success: false, error: `Failed to load skill: ${err.message}` };
  }
}
