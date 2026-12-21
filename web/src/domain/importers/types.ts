import type { SavedRequestContent } from '@bhramastra/api-contracts';

/** Hard safety limits so parsing and importing stay fast in the browser. */
export const IMPORT_LIMITS = {
  /** Maximum raw input size (file upload, paste, or URL fetch) in UTF-8 bytes. */
  maxBytes: 2 * 1024 * 1024,
  /** Maximum endpoints extracted from one OpenAPI/Swagger spec. */
  maxEndpoints: 200,
  /** Maximum YAML alias expansions to prevent anchor bombs. */
  maxYamlAliases: 50,
  /** Maximum local JSON pointer `$ref` nesting depth. */
  maxRefDepth: 12,
  /** Maximum schema example synthesis depth. */
  maxExampleDepth: 8,
  /** Maximum schema nodes visited when building one request body example. */
  maxSchemaNodes: 500,
} as const;

export type ImportSourceKind = 'openapi' | 'postman' | 'curl';
export type ImportSeverity = 'supported' | 'warning' | 'manual';

export interface ImportedRequestItem {
  /** Stable identifier within the import plan. */
  id: string;
  /** Folder names under the chosen target collection (e.g. `['Orders']`). */
  folderPath: string[];
  name: string;
  /** Summary-based name used by older OpenAPI imports, for re-import matching only. */
  legacyName?: string;
  method: string;
  url: string;
  content: SavedRequestContent;
  status: ImportSeverity;
  /** Default action after reconciling against the workspace tree. */
  action: 'add' | 'skip';
  existingRequestId?: string;
  warnings: string[];
  missingSecrets: string[];
}

export interface ImportPlan {
  source: ImportSourceKind;
  title: string;
  specVersion?: string;
  baseUrl?: string;
  items: ImportedRequestItem[];
  warnings: string[];
  missingSecrets: string[];
}

export type ImportParseResult = { ok: true; plan: ImportPlan } | { ok: false; error: string };
