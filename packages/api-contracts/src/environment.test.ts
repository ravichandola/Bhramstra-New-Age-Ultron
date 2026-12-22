// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  ENVIRONMENT_AUTH_PROFILES_LIMIT,
  allowedHostPatternSchema,
  authProfilesSchema,
  environmentInputSchema,
  isUrlAllowedByHosts,
  isValidAllowedHostPattern,
} from './environment.ts';
import { savedRequestContentSchema } from './savedRequest.ts';

describe('environment contracts & allowed hosts (WB-ENV-01, WB-ADM-01)', () => {
  it('validates exact hosts, subdomain wildcards, and optional ports while refusing bare * and URLs', () => {
    for (const valid of ['api.example.com', '*.staging.example.com', 'localhost:3000', '127.0.0.1:8080', '[::1]:9000']) {
      expect(isValidAllowedHostPattern(valid), valid).toBe(true);
      expect(allowedHostPatternSchema.safeParse(valid).success, valid).toBe(true);
    }
    for (const invalid of ['', '*', '*.', '*.com', '*.*.example.com', 'https://api.test', 'api.test/path', 'user@api.test', 'api.test:99999', 'a b.test']) {
      expect(isValidAllowedHostPattern(invalid), invalid).toBe(false);
    }
  });

  it('matches URLs against allowedHosts accurately', () => {
    expect(isUrlAllowedByHosts('https://anything.test/path', [])).toBe(true);
    expect(isUrlAllowedByHosts('https://api.staging.example.com/v1', ['api.staging.example.com'])).toBe(true);
    expect(isUrlAllowedByHosts('https://other.example.com/v1', ['api.staging.example.com'])).toBe(false);
    expect(isUrlAllowedByHosts('https://a.staging.example.com/', ['*.staging.example.com'])).toBe(true);
    expect(isUrlAllowedByHosts('https://staging.example.com/', ['*.staging.example.com'])).toBe(false);
    expect(isUrlAllowedByHosts('https://evil-staging.example.com/', ['*.staging.example.com'])).toBe(false);
    expect(isUrlAllowedByHosts('http://localhost:3000/api', ['localhost:3000'])).toBe(true);
    expect(isUrlAllowedByHosts('http://localhost:4000/api', ['localhost:3000'])).toBe(false);
  });

  it('validates environment inputs with plain values and {secret} references', () => {
    const parsed = environmentInputSchema.parse({
      name: 'Staging',
      runner: 'browser',
      allowedHosts: ['api.staging.example.com'],
      kind: 'staging',
      disposable: true,
      values: [
        { key: 'baseUrl', value: 'https://api.staging.example.com', enabled: true },
        { key: 'apiToken', value: { secret: 'token' }, enabled: true },
      ],
    });
    expect(parsed.values).toHaveLength(2);
    expect(parsed).not.toHaveProperty('authProfiles');
    expect(environmentInputSchema.safeParse({
      name: 'Bad',
      runner: 'browser',
      allowedHosts: [],
      kind: 'development',
      disposable: false,
      values: [
        { key: 'x', value: '1', enabled: true },
        { key: 'x', value: '2', enabled: true },
      ],
    }).success).toBe(false);
    expect(environmentInputSchema.safeParse({
      name: 'Bad',
      runner: 'browser',
      allowedHosts: [],
      kind: 'development',
      disposable: false,
      values: [{ key: '$guid', value: '1', enabled: true }],
    }).success).toBe(false);
  });

  it('validates named auth profiles as secret references', () => {
    const valid = authProfilesSchema.parse({
      admin: { type: 'bearer', values: { token: { secret: 'admin_token' } } },
      user: { type: 'api_key', values: { location: 'header', name: 'X-Api-Key', value: { secret: 'user_key' } } },
    });
    expect(Object.keys(valid)).toEqual(['admin', 'user']);

    expect(authProfilesSchema.safeParse({
      admin: { type: 'profile', values: { name: 'user' } },
    }).success).toBe(false);
    expect(authProfilesSchema.safeParse({
      admin: { type: 'bearer', values: { token: 'literal-secret' } },
    }).success).toBe(false);
    expect(authProfilesSchema.safeParse({
      BadName: { type: 'none' },
    }).success).toBe(false);
    const tooMany = Object.fromEntries(Array.from({ length: ENVIRONMENT_AUTH_PROFILES_LIMIT + 1 }, (_, i) => [`p${i}`, { type: 'none' }]));
    expect(authProfilesSchema.safeParse(tooMany).success).toBe(false);
  });

  it('validates saved profile auth (WB-EXT-01)', () => {
    const saved = savedRequestContentSchema.parse({
      format: 1,
      definition: {
        method: 'GET',
        url: 'https://api.test/me',
        query: [],
        headers: [],
        auth: { type: 'profile', values: { name: 'admin' } },
        body: { kind: 'none' },
        settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1000, headersMs: 2000, totalMs: 3000 } },
      },
      variables: [],
    });
    expect(saved.definition.auth).toEqual({ type: 'profile', values: { name: 'admin' } });
  });
});
