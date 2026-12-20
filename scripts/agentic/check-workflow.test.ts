// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { checkAgent, checkCodexAgent, checkMarkdown, checkRepo, checkSkill, formatFindings, parseFrontmatter, parseSimpleToml, relativeLinks } from './check-workflow.mjs';

const BODY = 'You are a careful reviewer. Read the diff, find real defects, and report each with a file and line. '.repeat(2);
const agent = (front: string, body = BODY) => `---\n${front}\n---\n\n${body}`;
const nothingExists = () => false;

describe('parseFrontmatter', () => {
  it('reads key: value lines and strips quotes', () => {
    const { data, body, errors } = parseFrontmatter(`---\nname: architect\ndescription: "Designs things: carefully"\nmodel: 'opus'\n---\nBody here\n`);
    expect(errors).toEqual([]);
    expect(data).toEqual({ name: 'architect', description: 'Designs things: carefully', model: 'opus' });
    expect(body).toBe('Body here\n');
  });

  it('ignores blank lines and comments, and accepts Windows line endings', () => {
    const { data, errors } = parseFrontmatter('---\r\n# comment\r\n\r\nname: x\r\n---\r\nb');
    expect(errors).toEqual([]);
    expect(data).toEqual({ name: 'x' });
  });

  it('reports missing, unclosed and malformed frontmatter, and repeated keys', () => {
    expect(parseFrontmatter('# Title').errors[0]).toMatch(/missing frontmatter/);
    expect(parseFrontmatter('---\nname: x\n').errors[0]).toMatch(/not closed/);
    expect(parseFrontmatter('---\n- item\n---\n').errors[0]).toMatch(/line 2 is not "key: value"/);
    expect(parseFrontmatter('---\nname: a\nname: b\n---\n').errors[0]).toMatch(/appears twice/);
  });
});

describe('relativeLinks', () => {
  it('returns relative targets without anchors, skipping URLs, anchors and code blocks', () => {
    const md = [
      'See [plan](references/plan.md#steps) and [doc](../../docs/a%20b.md "title").',
      '[site](https://example.com) [mail](mailto:a@b.c) [here](#top)',
      '```md',
      '[not a link](inside/code.md)',
      '```',
    ].join('\n');
    expect(relativeLinks(md)).toEqual(['references/plan.md', '../../docs/a b.md']);
  });
});

describe('checkAgent', () => {
  const file = '.claude/agents/code-reviewer.md';

  it('accepts a complete agent', () => {
    expect(checkAgent(file, agent('name: code-reviewer\ndescription: Reviews a diff for defects.\ntools: Read, Grep, Glob, Bash\nmodel: opus'), nothingExists)).toEqual([]);
  });

  it('accepts MCP tools and a missing tools line', () => {
    expect(checkAgent(file, agent('name: code-reviewer\ndescription: d\ntools: Read, mcp__github__get_pr'), nothingExists)).toEqual([]);
    expect(checkAgent(file, agent('name: code-reviewer\ndescription: d'), nothingExists)).toEqual([]);
  });

  it('requires a name that matches the file and is kebab-case', () => {
    expect(checkAgent(file, agent('description: d'), nothingExists)).toContain('name is missing');
    expect(checkAgent(file, agent('name: reviewer\ndescription: d'), nothingExists)[0]).toMatch(/does not match "code-reviewer"/);
    expect(checkAgent(file, agent('name: Code_Reviewer\ndescription: d'), nothingExists)[0]).toMatch(/not kebab-case/);
  });

  it('requires a description of sensible length', () => {
    expect(checkAgent(file, agent('name: code-reviewer'), nothingExists)[0]).toMatch(/description is missing/);
    expect(checkAgent(file, agent(`name: code-reviewer\ndescription: ${'x'.repeat(1100)}`), nothingExists)[0]).toMatch(/1100 characters/);
  });

  it('refuses unknown tools, an empty tools line and unknown models', () => {
    expect(checkAgent(file, agent('name: code-reviewer\ndescription: d\ntools: Read, Telepathy'), nothingExists)).toEqual(['unknown tool "Telepathy"']);
    expect(checkAgent(file, agent('name: code-reviewer\ndescription: d\ntools:'), nothingExists)[0]).toMatch(/tools is empty/);
    expect(checkAgent(file, agent('name: code-reviewer\ndescription: d\nmodel: gpt-4'), nothingExists)[0]).toMatch(/unknown model "gpt-4"/);
  });

  it('requires a real system prompt', () => {
    expect(checkAgent(file, agent('name: code-reviewer\ndescription: d', 'Short.'), nothingExists)[0]).toMatch(/too short/);
  });

  it('reports broken relative links, resolved from the agent folder', () => {
    const text = agent('name: code-reviewer\ndescription: d', `${BODY}\nSee [rules](../skills/x/rules.md) and [gone](../nope.md).`);
    const exists = (p: string) => p === '.claude/skills/x/rules.md';
    expect(checkAgent(file, text, exists)).toEqual(['link to ../nope.md points at nothing']);
  });

  it('stops at frontmatter errors when there is no frontmatter', () => {
    expect(checkAgent(file, BODY, nothingExists)).toEqual(['missing frontmatter (the file must start with ---)']);
  });
});

describe('checkSkill and checkMarkdown', () => {
  it('matches the skill name to its folder and checks its links', () => {
    const file = '.claude/skills/feature-workflow/SKILL.md';
    const text = agent('name: feature-workflow\ndescription: Runs a feature end to end.', `${BODY}\n[t](references/t.md)`);
    expect(checkSkill(file, text, (p: string) => p === '.claude/skills/feature-workflow/references/t.md')).toEqual([]);
    expect(checkSkill(file, text, nothingExists)).toEqual(['link to references/t.md points at nothing']);
    expect(checkSkill(file, agent('name: other\ndescription: d'), nothingExists)[0]).toMatch(/does not match "feature-workflow"/);
  });

  it('checks only links in plain Markdown', () => {
    expect(checkMarkdown('CLAUDE.md', '# Guide\n[a](docs/a.md)', (p: string) => p === 'docs/a.md')).toEqual([]);
    expect(checkMarkdown('CLAUDE.md', '[a](docs/missing.md)', nothingExists)).toEqual(['link to docs/missing.md points at nothing']);
  });
});

const INSTRUCTIONS = 'Act as the reviewer. Read the diff, check correctness and report each finding with a file and line number.';
const toml = (name: string, extra = '') => `name = "${name}"\ndescription = "Does a thing"\ndeveloper_instructions = \"\"\"\n${INSTRUCTIONS}${extra}\n\"\"\"\n`;

describe('parseSimpleToml and checkCodexAgent', () => {
  it('reads single-line and triple-quoted strings', () => {
    const { data, errors } = parseSimpleToml(toml('code_reviewer'));
    expect(errors).toEqual([]);
    expect(data).toEqual({ name: 'code_reviewer', description: 'Does a thing', developer_instructions: INSTRUCTIONS });
  });

  it('reports a repeated key', () => {
    expect(parseSimpleToml('name = "a"\nname = "b"\n').errors).toEqual(['key "name" appears twice']);
  });

  it('accepts an underscore role name for a hyphenated file', () => {
    expect(checkCodexAgent('.codex/agents/code-reviewer.toml', toml('code_reviewer'), nothingExists)).toEqual([]);
  });

  it('reports a wrong name, missing fields and short instructions', () => {
    expect(checkCodexAgent('.codex/agents/a.toml', toml('b'), nothingExists)).toEqual(['name "b" does not match "a"']);
    expect(checkCodexAgent('.codex/agents/a.toml', '', nothingExists)).toEqual([
      'name is missing',
      'description is missing',
      'developer_instructions is missing or too short to guide the agent',
    ]);
  });

  it('reports a referenced Claude file that does not exist', () => {
    const text = toml('a', ' See .claude/agents/a.md.');
    expect(checkCodexAgent('.codex/agents/a.toml', text, nothingExists)).toEqual(['developer_instructions mention .claude/agents/a.md, which does not exist']);
    expect(checkCodexAgent('.codex/agents/a.toml', text, (p: string) => p === '.claude/agents/a.md')).toEqual([]);
  });
});

describe('checkRepo', () => {
  let root: string | undefined;
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  const write = (rel: string, text: string) => {
    const full = path.join(root!, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, text);
  };

  it('finds problems across agents, skills and CLAUDE.md, and a skill folder with no SKILL.md', () => {
    root = mkdtempSync(path.join(tmpdir(), 'workflow-lint-'));
    write('.claude/agents/good.md', agent('name: good\ndescription: d'));
    write('.claude/agents/bad.md', agent('name: wrong\ndescription: d'));
    write('.claude/agents/notes.txt', 'ignored');
    write('.claude/skills/ok/SKILL.md', agent('name: ok\ndescription: d'));
    mkdirSync(path.join(root, '.claude/skills/empty'), { recursive: true });
    write('CLAUDE.md', '[x](docs/missing.md)');
    write('.codex/agents/bad.toml', toml('wrong'));
    write('.agents/skills/ok/SKILL.md', agent('name: ok\ndescription: d'));
    write('.agents/skills/bad/SKILL.md', agent('name: other\ndescription: d'));
    write('AGENTS.md', '[x](docs/gone.md)');
    const findings = checkRepo(root);
    expect(formatFindings(findings).split('\n')).toEqual([
      '.claude/agents/bad.md: name "wrong" does not match "bad"',
      '.claude/skills/empty/SKILL.md: SKILL.md is missing',
      '.codex/agents/bad.toml: name "wrong" does not match "bad"',
      '.agents/skills/bad/SKILL.md: name "other" does not match "bad"',
      'AGENTS.md: link to docs/gone.md points at nothing',
      'CLAUDE.md: link to docs/missing.md points at nothing',
    ]);
  });

  it('passes a repository with no Claude files', () => {
    root = mkdtempSync(path.join(tmpdir(), 'workflow-lint-'));
    expect(checkRepo(root)).toEqual([]);
  });

  it("passes on this repository's own workflow files", () => {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
    expect(formatFindings(checkRepo(repoRoot))).toBe('');
  });
});
