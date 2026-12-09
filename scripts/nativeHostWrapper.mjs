/**
 * Pure helpers for scripts/install-native-host.mjs: reading the installer arguments and building the
 * wrapper script that Chrome launches. Kept free of file access so it can be unit tested.
 */

const EXTENSION_ID = /^[a-p]{32}$/;

/** Turn a typed address into a bare origin, or throw with a message that names the bad value. */
export function normalizeOrigin(raw) {
  let url;
  try {
    url = new URL(String(raw).trim());
  } catch {
    throw new Error(`"${raw}" is not an address. Use something like https://staging.example.com`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`"${raw}" must start with http:// or https://`);
  }
  return url.origin;
}

/**
 * Read `<extension-id> [--allow-origin <origin>]... [--clear-allowed-origins]`.
 * `allowOrigins` is null when no flag was given, so the caller can keep what is already installed.
 */
export function parseInstallArgs(argv) {
  const args = argv.filter((arg) => arg && arg !== '--');
  let extensionId;
  let clear = false;
  const origins = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--allow-origin') {
      const value = args[i + 1];
      if (!value || value.startsWith('--')) throw new Error('--allow-origin needs an address after it.');
      origins.push(...value.split(',').filter((part) => part.trim()).map(normalizeOrigin));
      i += 1;
    } else if (arg.startsWith('--allow-origin=')) {
      origins.push(...arg.slice('--allow-origin='.length).split(',').filter((part) => part.trim()).map(normalizeOrigin));
    } else if (arg === '--clear-allowed-origins') {
      clear = true;
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option ${arg}.`);
    } else if (!extensionId) {
      extensionId = arg.trim();
    } else {
      throw new Error(`Unexpected argument ${arg}.`);
    }
  }
  if (!extensionId || !EXTENSION_ID.test(extensionId)) {
    throw new Error('A 32-letter Chrome extension id is required (letters a-p, from chrome://extensions).');
  }
  if (clear && origins.length > 0) {
    throw new Error('Use either --allow-origin or --clear-allowed-origins, not both.');
  }
  return { extensionId, allowOrigins: clear ? [] : origins.length > 0 ? [...new Set(origins)] : null };
}

/** The wrapper script Chrome runs; allowed origins go to the companion as BHRAMASTRA_ALLOWED_ORIGIN. */
export function buildWrapper({ nodePath, nativeHostPath, allowOrigins = [] }) {
  const lines = ['#!/bin/sh'];
  if (allowOrigins.length > 0) {
    lines.push(`export BHRAMASTRA_ALLOWED_ORIGIN='${allowOrigins.join(',')}'`);
  }
  lines.push(`exec "${nodePath}" "${nativeHostPath}" "$@"`);
  return `${lines.join('\n')}\n`;
}

/** The origins an earlier install wrote into a wrapper, so a reinstall does not silently drop them. */
export function readWrapperOrigins(content) {
  const match = /^export BHRAMASTRA_ALLOWED_ORIGIN=(?:'([^'\n]*)'|"([^"\n]*)")$/m.exec(content ?? '');
  if (!match) return [];
  return (match[1] ?? match[2]).split(',').map((part) => part.trim()).filter(Boolean);
}
