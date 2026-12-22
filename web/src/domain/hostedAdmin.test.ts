import { describe, expect, it } from 'vitest';
import { formatBytes, formatMinutes, isValidProofHost, isValidRetention, retentionSummary } from './hostedAdmin';

describe('hosted admin helpers', () => {
  it('accepts retention from 0 to 90 days only', () => {
    expect(['0', '1', '90', ' 45 '].every(isValidRetention)).toBe(true);
    expect(['91', '-1', '', '1.5', 'abc', '100'].some(isValidRetention)).toBe(false);
  });
  it('says plainly what retention does', () => {
    expect(retentionSummary(0)).toBe('Response bodies are not kept.');
    expect(retentionSummary(1)).toBe('Response bodies are kept for 1 day.');
    expect(retentionSummary(30)).toBe('Response bodies are kept for 30 days.');
  });
  it('formats minutes and bytes', () => {
    expect(formatMinutes(90)).toBe('1.5');
    expect(formatMinutes(0)).toBe('0');
    expect(formatMinutes(1800)).toBe('30');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5 MB');
  });
  it('checks hosts like the database does', () => {
    expect(isValidProofHost('API.example.com')).toBe(true);
    for (const bad of ['https://a.com', 'a.com:443', 'localhost', '10.0.0.1', 'a b.com', '']) expect(isValidProofHost(bad)).toBe(false);
  });
});
