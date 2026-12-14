import { describe, expect, it } from 'vitest';

import { companionInstallCommand, companionReleaseUrl, terminalName } from '../installCommand';

const ID = 'abcdefghijklmnopabcdefghijklmnop';

describe('companion install command', () => {
  it('pipes the shell script with the extension id on macOS and Linux', () => {
    const command = companionInstallCommand('Mozilla/5.0 (Macintosh; Intel Mac OS X)', ID, 'https://x.test/r');
    expect(command).toBe(`curl -fsSL https://x.test/r/install.sh | sh -s -- ${ID}`);
    expect(terminalName(command)).toBe('Terminal');
  });

  it('uses PowerShell on Windows', () => {
    const command = companionInstallCommand('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', ID, 'https://x.test/r');
    expect(command).toBe(`$env:BHRAMASTRA_EXTENSION_ID='${ID}'; irm https://x.test/r/install.ps1 | iex`);
    expect(terminalName(command)).toBe('PowerShell');
  });

  it('takes a configured release address and otherwise the published one', () => {
    expect(companionReleaseUrl('https://mirror.test/dl/')).toBe('https://mirror.test/dl');
    expect(companionReleaseUrl('')).toMatch(/^https:\/\/github\.com\/.+\/releases\/latest\/download$/);
  });
});
