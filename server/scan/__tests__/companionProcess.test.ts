import { describe, expect, it } from 'vitest';

import { commandLineQuery, queryEnv } from '../companionProcess.ts';

describe('asking the system about a process', () => {
  it('uses PowerShell on Windows and ps elsewhere', () => {
    expect(commandLineQuery('win32', 42)[0]).toBe('powershell');
    expect(commandLineQuery('darwin', 42)).toEqual(['ps', ['-p', '42', '-o', 'command=']]);
  });

  it('drops an inherited PowerShell module path, whatever its spelling', () => {
    expect(queryEnv({ PSModulePath: 'a', PSMODULEPATH: 'b', Path: 'c' })).toEqual({ Path: 'c' });
  });
});
