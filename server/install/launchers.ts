/**
 * The small script Chrome runs as the native messaging host. It sets the companion's settings and starts
 * nativeHost.mjs. One implementation per shell, behind the same interface.
 */

export interface LauncherSettings {
  nodePath: string;
  hostScript: string;
  allowOrigins: string[];
  /** Installed browser the companion drives ('chrome' or 'msedge'). Unset: Playwright's own Chromium. */
  browserChannel?: string;
}

export interface LauncherScript {
  readonly fileName: string;
  build(settings: LauncherSettings): string;
  /** The origins an earlier install wrote, so a reinstall does not silently drop them. */
  readOrigins(content: string): string[];
}

const ORIGIN_VAR = 'BHRAMASTRA_ALLOWED_ORIGIN';
const CHANNEL_VAR = 'BHRAMASTRA_BROWSER_CHANNEL';

const variables = (s: LauncherSettings): Array<[string, string]> => [
  ...(s.allowOrigins.length > 0 ? [[ORIGIN_VAR, s.allowOrigins.join(',')] as [string, string]] : []),
  ...(s.browserChannel ? [[CHANNEL_VAR, s.browserChannel] as [string, string]] : []),
];

const splitList = (value: string): string[] => value.split(',').map((part) => part.trim()).filter(Boolean);

const shellQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

export const posixLauncher: LauncherScript = {
  fileName: 'bhramastra-native-host.sh',
  build: (s) =>
    [
      '#!/bin/sh',
      ...variables(s).map(([name, value]) => `export ${name}=${shellQuote(value)}`),
      `exec ${shellQuote(s.nodePath)} ${shellQuote(s.hostScript)} "$@"`,
      '',
    ].join('\n'),
  readOrigins(content) {
    const match = new RegExp(`^export ${ORIGIN_VAR}=(?:'([^'\\n]*)'|"([^"\\n]*)")$`, 'm').exec(content);
    return match ? splitList(match[1] ?? match[2] ?? '') : [];
  },
};

export const windowsLauncher: LauncherScript = {
  fileName: 'bhramastra-native-host.cmd',
  build: (s) =>
    [
      '@echo off',
      ...variables(s).map(([name, value]) => `set "${name}=${value.replace(/%/g, '%%')}"`),
      `"${s.nodePath}" "${s.hostScript}" %*`,
      '',
    ].join('\r\n'),
  readOrigins(content) {
    const match = new RegExp(`^set "${ORIGIN_VAR}=([^"\\r\\n]*)"`, 'm').exec(content);
    return match ? splitList((match[1] ?? '').replace(/%%/g, '%')) : [];
  },
};
