import {
  type SpecSnapshot,
  type SpecValidationReport,
} from '@bhramastra/api-contracts';
import {
  normalizeOpenApiSpec,
  snapshotToOpenApiObject,
  validateOpenApiSpec,
} from '@bhramastra/api-core';
import { stringify as stringifyYaml } from 'yaml';
import { parseSpecDocument } from './importers/parseDocument';

export type SpecFormat = 'yaml' | 'json';

export interface SpecRevisionSummary {
  revision: number;
  version: string;
  contentHash: string;
  format: SpecFormat;
  note: string;
  operationCount: number;
  errorCount: number;
  warningCount: number;
  createdAt: string;
  createdByName: string | null;
}

export interface SpecRevision extends SpecRevisionSummary {
  source: string;
  snapshot: SpecSnapshot;
  validation: SpecValidationReport;
}

export interface SpecSummary {
  id: string;
  title: string;
  latestRevision: number;
  latestVersion: string;
  operationCount: number;
  errorCount: number;
  warningCount: number;
  updatedAt: string;
  updatedByName: string | null;
}

export interface SpecDocument {
  id: string;
  workspaceId: string;
  title: string;
  revisions: SpecRevision[];
  updatedAt: string;
}

export type ParsedSpecResult =
  | {
      ok: true;
      format: SpecFormat;
      snapshot: SpecSnapshot;
      validation: SpecValidationReport;
      contentHash: string;
    }
  | { ok: false; error: string };

/** Deterministic lightweight FNV-1a hex digest fallback when SubtleCrypto is unavailable. */
function fallbackHash(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`.repeat(4);
}

export async function sha256Hex(text: string): Promise<string> {
  try {
    if (typeof globalThis.crypto?.subtle?.digest === 'function') {
      const data = new TextEncoder().encode(text);
      const buf = await globalThis.crypto.subtle.digest('SHA-256', data);
      return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // Fall back to deterministic hash in constrained environments.
  }
  return fallbackHash(text);
}

export function detectSpecFormat(raw: string): SpecFormat {
  const trimmed = raw.trim();
  return trimmed.startsWith('{') || trimmed.startsWith('[') ? 'json' : 'yaml';
}

/** Parses, normalizes, and validates a Swagger 2.0 / OpenAPI 3.0 / 3.1 document entirely in the browser. */
export function parseAndValidateSpec(raw: string): {
  ok: true;
  format: SpecFormat;
  snapshot: SpecSnapshot;
  validation: SpecValidationReport;
} | { ok: false; error: string } {
  const parsed = parseSpecDocument(raw);
  if (!parsed.ok) return parsed;
  const format = detectSpecFormat(raw);
  const validation = validateOpenApiSpec(parsed.data);
  const snapshot = normalizeOpenApiSpec(parsed.data);
  if (!snapshot) {
    return {
      ok: false,
      error: validation.issues[0]?.message ?? 'Expected Swagger 2.0 or OpenAPI 3.0 / 3.1 document.',
    };
  }
  return { ok: true, format, snapshot, validation };
}

export async function parseSpecWithHash(raw: string): Promise<ParsedSpecResult> {
  const result = parseAndValidateSpec(raw);
  if (!result.ok) return result;
  const contentHash = await sha256Hex(raw.trim());
  return { ...result, contentHash };
}

/** Serializes a `SpecSnapshot` back into clean YAML or JSON OpenAPI 3.0.3 source text. */
export function serializeSnapshot(snapshot: SpecSnapshot, format: SpecFormat): string {
  const obj = snapshotToOpenApiObject(snapshot);
  if (format === 'json') return JSON.stringify(obj, null, 2);
  return stringifyYaml(obj, { indent: 2, lineWidth: 100 });
}

/** Converts raw OpenAPI source between YAML and JSON when valid. */
export function convertSpecFormat(raw: string, target: SpecFormat): { ok: true; text: string } | { ok: false; error: string } {
  const parsed = parseSpecDocument(raw);
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    text: target === 'json'
      ? JSON.stringify(parsed.data, null, 2)
      : stringifyYaml(parsed.data, { indent: 2, lineWidth: 100 }),
  };
}

/** Ready-to-edit starter blueprint demonstrating `/api/login` contract design. */
export const STARTER_LOGIN_SPEC_YAML = `openapi: 3.0.3
info:
  title: Auth Service API
  version: 1.0.0
  description: API blueprint for authentication endpoints.
servers:
  - url: https://api.example.com
paths:
  /api/login:
    post:
      operationId: loginUser
      summary: Sign in with email and password
      tags:
        - Auth
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required:
                - email
                - password
              properties:
                email:
                  type: string
                  format: email
                  example: qa@example.com
                password:
                  type: string
                  format: password
      responses:
        '200':
          description: Login successful
          content:
            application/json:
              schema:
                type: object
                required:
                  - token
                  - userId
                properties:
                  token:
                    type: string
                  userId:
                    type: string
        '401':
          description: Invalid credentials
          content:
            application/json:
              schema:
                type: object
                properties:
                  error:
                    type: string
`;

export function toSpecSummary(doc: SpecDocument): SpecSummary {
  const latest = doc.revisions[doc.revisions.length - 1]!;
  return {
    id: doc.id,
    title: doc.title,
    latestRevision: latest.revision,
    latestVersion: latest.version,
    operationCount: latest.operationCount,
    errorCount: latest.errorCount,
    warningCount: latest.warningCount,
    updatedAt: doc.updatedAt,
    updatedByName: latest.createdByName,
  };
}
