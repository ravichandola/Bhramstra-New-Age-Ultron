export function normalizeOrigin(raw: string): string;
export function parseInstallArgs(argv: string[]): { extensionId: string; allowOrigins: string[] | null };
export function buildWrapper(options: { nodePath: string; nativeHostPath: string; allowOrigins?: string[] }): string;
export function readWrapperOrigins(content: string | null | undefined): string[];
