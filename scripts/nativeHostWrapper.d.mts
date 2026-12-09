export function normalizeOrigin(raw: string): string;
export function parseInstallArgs(argv: string[]): { extensionId: string; allowOrigins: string[] | null; addOrigins: string[] };
export function resolveOrigins(parsed: { allowOrigins: string[] | null; addOrigins?: string[] }, installed?: string[]): string[];
export function buildWrapper(options: { nodePath: string; nativeHostPath: string; allowOrigins?: string[] }): string;
export function readWrapperOrigins(content: string | null | undefined): string[];
