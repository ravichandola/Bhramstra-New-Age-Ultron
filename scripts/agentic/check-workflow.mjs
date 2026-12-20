#!/usr/bin/env node
// Lints the Claude Code workflow files so a broken agent or skill fails CI instead of failing silently in a session.
//
//   pnpm lint:workflow
//
// Checks .claude/agents/*.md, .claude/skills/*/SKILL.md and CLAUDE.md, plus the Codex copies
// (.codex/agents/*.toml, .agents/skills/*/SKILL.md and AGENTS.md):
//   - frontmatter is present and parses (agents and skills)
//   - name is kebab-case and matches the file or folder name; description is there and not too long
//   - an agent's tools are known tool names and its model is a known alias
//   - every relative Markdown link points at a file that exists
// Plain Node with no dependencies, so it reads the small YAML subset these files use (one `key: value` per line).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const KNOWN_TOOLS = new Set([
  'Agent',
  'Bash',
  'Edit',
  'Glob',
  'Grep',
  'NotebookEdit',
  'Read',
  'Skill',
  'TodoWrite',
  'WebFetch',
  'WebSearch',
  'Write',
]);
export const KNOWN_MODELS = new Set(['inherit', 'opus', 'sonnet', 'haiku', 'fable']);
export const MAX_DESCRIPTION = 1024;
const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Splits `---` frontmatter from the body. Returns { data, body, errors }; data is null when there is no frontmatter.
 * Values may be wrapped in single or double quotes. Blank lines and # comments are ignored.
 */
export function parseFrontmatter(text) {
  const normalised = text.replace(/\r\n/g, '\n');
  if (!normalised.startsWith('---\n')) return { data: null, body: normalised, errors: ['missing frontmatter (the file must start with ---)'] };
  const end = normalised.indexOf('\n---', 4);
  if (end === -1) return { data: null, body: normalised, errors: ['frontmatter is not closed with ---'] };
  const data = {};
  const errors = [];
  normalised
    .slice(4, end)
    .split('\n')
    .forEach((line, index) => {
      if (!line.trim() || line.trim().startsWith('#')) return;
      const match = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
      if (!match) {
        errors.push(`frontmatter line ${index + 2} is not "key: value": ${line.trim()}`);
        return;
      }
      const [, key, rawValue] = match;
      const value = rawValue.trim().replace(/^(["'])(.*)\1$/, '$2');
      if (key in data) errors.push(`frontmatter key "${key}" appears twice`);
      data[key] = value;
    });
  const body = normalised.slice(end + 4).replace(/^\n/, '');
  return { data, body, errors };
}

/** Relative link targets in Markdown, outside fenced code blocks, without their #anchor. */
export function relativeLinks(markdown) {
  const prose = markdown.replace(/```[\s\S]*?```/g, '');
  const targets = [];
  for (const match of prose.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = match[1];
    if (/^(https?:|mailto:|#)/.test(target)) continue;
    const file = target.split('#')[0];
    if (file) targets.push(decodeURIComponent(file));
  }
  return targets;
}

function checkLinks(file, markdown, exists) {
  const dir = path.posix.dirname(file);
  return relativeLinks(markdown)
    .filter((target) => !exists(path.posix.normalize(path.posix.join(dir, target))))
    .map((target) => `link to ${target} points at nothing`);
}

function checkNameAndDescription(data, expectedName) {
  const errors = [];
  if (!data.name) errors.push('name is missing');
  else if (!KEBAB.test(data.name)) errors.push(`name "${data.name}" is not kebab-case`);
  else if (data.name !== expectedName) errors.push(`name "${data.name}" does not match "${expectedName}"`);
  if (!data.description) errors.push('description is missing (Claude uses it to decide when to delegate)');
  else if (data.description.length > MAX_DESCRIPTION) errors.push(`description is ${data.description.length} characters; keep it under ${MAX_DESCRIPTION}`);
  return errors;
}

/** Errors in one subagent file, .claude/agents/<name>.md. */
export function checkAgent(file, text, exists) {
  const { data, body, errors } = parseFrontmatter(text);
  if (!data) return errors;
  errors.push(...checkNameAndDescription(data, path.posix.basename(file, '.md')));
  if (data.tools !== undefined) {
    const tools = data.tools.split(',').map((t) => t.trim()).filter(Boolean);
    if (!tools.length) errors.push('tools is empty; leave it out to inherit every tool');
    for (const tool of tools) if (!KNOWN_TOOLS.has(tool) && !tool.startsWith('mcp__')) errors.push(`unknown tool "${tool}"`);
  }
  if (data.model !== undefined && !KNOWN_MODELS.has(data.model)) errors.push(`unknown model "${data.model}" (use ${[...KNOWN_MODELS].join(', ')})`);
  if (body.trim().length < 100) errors.push('the system prompt (body) is missing or too short to guide the agent');
  errors.push(...checkLinks(file, body, exists));
  return errors;
}

/** Errors in one skill, .claude/skills/<name>/SKILL.md. */
export function checkSkill(file, text, exists) {
  const { data, body, errors } = parseFrontmatter(text);
  if (!data) return errors;
  errors.push(...checkNameAndDescription(data, path.posix.basename(path.posix.dirname(file))));
  if (body.trim().length < 100) errors.push('the skill body is missing or too short');
  errors.push(...checkLinks(file, body, exists));
  return errors;
}

/** Reads the top-level `key = "value"` and `key = """..."""` strings of a Codex agent TOML file. */
export function parseSimpleToml(text) {
  const data = {};
  const errors = [];
  const source = text.replace(/\r\n/g, '\n');
  const pattern = /^([A-Za-z_][\w-]*)\s*=\s*(?:"""([\s\S]*?)"""|"((?:[^"\\\n]|\\.)*)")\s*$/gm;
  for (const match of source.matchAll(pattern)) {
    const [, key, multi, single] = match;
    if (key in data) errors.push(`key "${key}" appears twice`);
    data[key] = (multi ?? single).trim();
  }
  return { data, errors };
}

/** Errors in one Codex agent, .codex/agents/<name>.toml. The role name may use underscores; the file uses hyphens. */
export function checkCodexAgent(file, text, exists) {
  const { data, errors } = parseSimpleToml(text);
  const base = path.posix.basename(file, '.toml');
  if (!data.name) errors.push('name is missing');
  else if (data.name.replace(/_/g, '-') !== base) errors.push(`name "${data.name}" does not match "${base}"`);
  if (!data.description) errors.push('description is missing');
  else if (data.description.length > MAX_DESCRIPTION) errors.push(`description is ${data.description.length} characters; keep it under ${MAX_DESCRIPTION}`);
  if (!data.developer_instructions || data.developer_instructions.length < 100) errors.push('developer_instructions is missing or too short to guide the agent');
  else {
    for (const ref of data.developer_instructions.match(/\.claude\/[\w./-]+?\.md/g) ?? []) {
      if (!exists(ref)) errors.push(`developer_instructions mention ${ref}, which does not exist`);
    }
  }
  return errors;
}

/** Errors in a Markdown file with no frontmatter rules, such as CLAUDE.md: only its links are checked. */
export function checkMarkdown(file, text, exists) {
  return checkLinks(file, text, exists);
}

/** Lints every workflow file under root. Returns [{ file, message }], empty when all is well. */
export function checkRepo(root) {
  const rel = (p) => path.relative(root, p).split(path.sep).join('/');
  const exists = (p) => existsSync(path.join(root, p));
  const read = (p) => readFileSync(path.join(root, p), 'utf8');
  const findings = [];
  const add = (file, messages) => messages.forEach((message) => findings.push({ file, message }));

  const agentsDir = path.join(root, '.claude', 'agents');
  if (existsSync(agentsDir)) {
    for (const name of readdirSync(agentsDir).filter((n) => n.endsWith('.md')).sort()) {
      const file = rel(path.join(agentsDir, name));
      add(file, checkAgent(file, read(file), exists));
    }
  }

  const skillsDir = path.join(root, '.claude', 'skills');
  if (existsSync(skillsDir)) {
    for (const name of readdirSync(skillsDir).sort()) {
      if (!statSync(path.join(skillsDir, name)).isDirectory()) continue;
      const file = rel(path.join(skillsDir, name, 'SKILL.md'));
      if (!exists(file)) add(file, ['SKILL.md is missing']);
      else add(file, checkSkill(file, read(file), exists));
    }
  }

  const codexAgentsDir = path.join(root, '.codex', 'agents');
  if (existsSync(codexAgentsDir)) {
    for (const name of readdirSync(codexAgentsDir).filter((n) => n.endsWith('.toml')).sort()) {
      const file = rel(path.join(codexAgentsDir, name));
      add(file, checkCodexAgent(file, read(file), exists));
    }
  }

  const codexSkillsDir = path.join(root, '.agents', 'skills');
  if (existsSync(codexSkillsDir)) {
    for (const name of readdirSync(codexSkillsDir).sort()) {
      if (!statSync(path.join(codexSkillsDir, name)).isDirectory()) continue;
      const file = rel(path.join(codexSkillsDir, name, 'SKILL.md'));
      if (!exists(file)) add(file, ['SKILL.md is missing']);
      else add(file, checkSkill(file, read(file), exists));
    }
  }

  if (exists('AGENTS.md')) add('AGENTS.md', checkMarkdown('AGENTS.md', read('AGENTS.md'), exists));
  if (exists('CLAUDE.md')) add('CLAUDE.md', checkMarkdown('CLAUDE.md', read('CLAUDE.md'), exists));
  return findings;
}

export function formatFindings(findings) {
  return findings.map((f) => `${f.file}: ${f.message}`).join('\n');
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const findings = checkRepo(root);
  if (findings.length) {
    console.error(`Claude workflow files have problems:\n\n${formatFindings(findings)}\n\nSee docs/agentic-workflow.md.`);
    process.exit(1);
  }
  console.log('Workflow files: Claude and Codex agents, skills, CLAUDE.md and AGENTS.md are valid.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
