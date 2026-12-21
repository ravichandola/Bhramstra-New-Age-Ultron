// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  allowedHostPatternSchema,
  environmentInputSchema,
  isUrlAllowedByHosts,
  isValidAllowedHostPattern,
} from './environment.ts';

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
});
