// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { checkAgent, checkMarkdown, checkRepo, checkSkill, formatFindings, parseFrontmatter, relativeLinks } from './check-workflow.mjs';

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
    const findings = checkRepo(root);
    expect(formatFindings(findings).split('\n')).toEqual([
      '.claude/agents/bad.md: name "wrong" does not match "bad"',
      '.claude/skills/empty/SKILL.md: SKILL.md is missing',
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
