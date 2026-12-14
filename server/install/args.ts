import { isExtensionId, normalizeOrigin } from './origins.ts';

export const USAGE = `Usage: install.mjs [install|uninstall] <32-letter-extension-id>... [options]
  --payload <folder>          install the unpacked release package (copies it to ~/.bhramastra/app)
  --add-origin <address>      also let the companion test this address; addresses allowed earlier stay
  --allow-origin <address>    replace every allowed address with just these
  --clear-allowed-origins     remove every address allowed by an earlier install
  --purge                     uninstall only: also delete runs, reports and saved logins
With no origin option, addresses allowed by an earlier install are kept.`;

export interface InstallArgs {
  command: 'install' | 'uninstall';
  extensionIds: string[];
  payloadDir?: string;
  /** Replacement list, or null to keep what is installed. */
  allowOrigins: string[] | null;
  addOrigins: string[];
  purge: boolean;
}

export function parseArgs(argv: string[]): InstallArgs {
  const args = argv.filter((arg) => arg && arg !== '--');
  const command = args[0] === 'uninstall' ? 'uninstall' : 'install';
  if (args[0] === 'install' || args[0] === 'uninstall') args.shift();

  const ids: string[] = [];
  const allow: string[] = [];
  const add: string[] = [];
  let payloadDir: string | undefined;
  let clear = false;
  let purge = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    const named = ['--allow-origin', '--add-origin', '--payload'].find((flag) => arg === flag || arg.startsWith(`${flag}=`));
    if (named) {
      let value = arg.slice(named.length + 1);
      if (arg === named) {
        value = args[i + 1] ?? '';
        if (!value || value.startsWith('--')) throw new Error(`${named} needs ${named === '--payload' ? 'a folder' : 'an address'} after it.`);
        i += 1;
      }
      if (named === '--payload') payloadDir = value;
      else (named === '--allow-origin' ? allow : add).push(...value.split(',').filter((part) => part.trim()).map(normalizeOrigin));
    } else if (arg === '--clear-allowed-origins') {
      clear = true;
    } else if (arg === '--purge') {
      purge = true;
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option ${arg}.`);
    } else if (isExtensionId(arg.trim())) {
      ids.push(arg.trim());
    } else {
      throw new Error(`"${arg}" is not a Chrome extension id (32 letters a-p, from chrome://extensions).`);
    }
  }

  if (command === 'install' && ids.length === 0) {
    throw new Error('A 32-letter Chrome extension id is required (letters a-p, from chrome://extensions).');
  }
  if (clear && allow.length > 0) throw new Error('Use either --allow-origin or --clear-allowed-origins, not both.');

  return {
    command,
    extensionIds: [...new Set(ids)],
    ...(payloadDir ? { payloadDir } : {}),
    allowOrigins: clear ? [] : allow.length > 0 ? [...new Set(allow)] : null,
    addOrigins: [...new Set(add)],
    purge,
  };
}

/** The list to install: the replacement list if one was given, else what is installed, plus the added origins. */
export function resolveOrigins(args: Pick<InstallArgs, 'allowOrigins' | 'addOrigins'>, installed: string[] = []): string[] {
  return [...new Set([...(args.allowOrigins ?? installed), ...args.addOrigins])];
}
