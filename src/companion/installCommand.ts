/**
 * The one command a person pastes to install the companion. It carries this extension's own id, so the
 * installer lets exactly this extension talk to it and nobody has to look the id up.
 */
import publishedReleaseUrl from '../../packaging/release-url.txt?raw';

export function companionReleaseUrl(configured: string | undefined = import.meta.env.WXT_COMPANION_RELEASE_URL): string {
  return (configured || publishedReleaseUrl).trim().replace(/\/$/, '');
}

export function companionInstallCommand(userAgent: string, extensionId: string, releaseUrl = companionReleaseUrl()): string {
  return /Windows/.test(userAgent)
    ? `$env:BHRAMASTRA_EXTENSION_ID='${extensionId}'; irm ${releaseUrl}/install.ps1 | iex`
    : `curl -fsSL ${releaseUrl}/install.sh | sh -s -- ${extensionId}`;
}

/** The program the command is pasted into. */
export const terminalName = (command: string): string => (command.startsWith('$env:') ? 'PowerShell' : 'Terminal');
