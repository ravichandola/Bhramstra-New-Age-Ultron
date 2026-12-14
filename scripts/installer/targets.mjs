/** The computers a companion package is built for. Adding one means adding an entry here. */
export const NODE_VERSION = '24.24.0';

export const TARGETS = [
  { id: 'darwin-arm64', nodeArchive: (v) => `node-v${v}-darwin-arm64.tar.gz`, nodePath: 'bin/node', nodeFileName: 'node' },
  { id: 'darwin-x64', nodeArchive: (v) => `node-v${v}-darwin-x64.tar.gz`, nodePath: 'bin/node', nodeFileName: 'node' },
  { id: 'linux-x64', nodeArchive: (v) => `node-v${v}-linux-x64.tar.gz`, nodePath: 'bin/node', nodeFileName: 'node' },
  { id: 'win-x64', nodeArchive: (v) => `node-v${v}-win-x64.zip`, nodePath: 'node.exe', nodeFileName: 'node.exe' },
];

export const archiveName = (targetId) => `bhramastra-companion-${targetId}.tar.gz`;

/** The target for a computer as Node names it, or undefined. */
export function targetFor(platform, arch) {
  const os = platform === 'win32' ? 'win' : platform;
  return TARGETS.find((t) => t.id === `${os}-${arch}`);
}
