import { describe, expect, it } from 'vitest';
import { createStarterRepository } from '@bhramastra/api-core';
import {
  buildWorkspaceRepoFiles,
  clearSessionGitToken,
  convertFileFormat,
  exportRepositoryBundleJson,
  getSessionGitToken,
  setSessionGitToken,
} from './nativeGit';

describe('nativeGit domain helpers', () => {
  it('converts between human-readable YAML and canonical JSON', () => {
    const yaml = 'name: Login API\nmethod: POST\nurl: "{{baseUrl}}/login"\n';
    const toJson = convertFileFormat({ path: 'bhramastra-api/requests/login.yaml', content: yaml, format: 'yaml' }, 'json');
    expect(toJson.ok).toBe(true);
    if (!toJson.ok) return;
    expect(toJson.path).toBe('bhramastra-api/requests/login.json');
    expect(JSON.parse(toJson.content)).toMatchObject({ name: 'Login API', method: 'POST' });

    const backToYaml = convertFileFormat({ path: toJson.path, content: toJson.content, format: 'json' }, 'yaml');
    expect(backToYaml.ok).toBe(true);
    if (!backToYaml.ok) return;
    expect(backToYaml.path).toBe('bhramastra-api/requests/login.yaml');
    expect(backToYaml.content).toContain('name: Login API');
  });

  it('builds readable repository files from workspace items without secret values', () => {
    const files = buildWorkspaceRepoFiles({
      format: 'yaml',
      requests: [{
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Login API',
        folderPath: 'Auth',
        revision: 2,
        content: {
          format: 1,
          definition: {
            method: 'POST',
            url: '{{baseUrl}}/api/login',
            headers: [],
            query: [],
            body: { kind: 'none' },
            auth: { type: 'bearer', values: { token: { secret: 'API_TOKEN' } } },
            settings: {
              followRedirects: false,
              maxRedirects: 5,
              timeouts: { connectMs: 5000, headersMs: 10000, totalMs: 30000 },
            },
          },
          variables: [],
        },
      }],
      suites: [],
      environments: [{
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Staging',
        kind: 'staging',
        allowedHosts: ['api.staging.example.com'],
        values: { baseUrl: 'https://api.staging.example.com', apiToken: { secret: 'API_TOKEN' } },
      }],
      specs: [],
    });

    expect(files.map((f) => f.path)).toEqual([
      'bhramastra-api/requests/auth/login-api.yaml',
      'bhramastra-api/environments/staging.yaml',
    ]);
    expect(files[1]!.content).toContain('API_TOKEN');
  });

  it('keeps remote access tokens strictly in session memory', () => {
    setSessionGitToken('ws-token', 'ghp_memory_only');
    expect(getSessionGitToken('ws-token')).toBe('ghp_memory_only');
    clearSessionGitToken('ws-token');
    expect(getSessionGitToken('ws-token')).toBe('');
  });

  it('exports a portable JSON repository bundle', () => {
    const repo = createStarterRepository('ws-export', 'Ravi');
    const bundle = JSON.parse(exportRepositoryBundleJson(repo)) as {
      format: string;
      branch: string;
      files: Record<string, string>;
    };
    expect(bundle.format).toBe('bhramastra-native-git-bundle');
    expect(bundle.branch).toBe('main');
    expect(Object.keys(bundle.files)).toContain('bhramastra-api/requests/auth/login.yaml');
  });
});
