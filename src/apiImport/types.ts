/**
 * The format-independent model of an imported API. Importers write it, generation rules read it. Nothing here
 * knows about Postman, OpenAPI, test cases or storage, so a new format or rule does not change these shapes.
 */

export type ApiFormat = 'openapi-3' | 'swagger-2' | 'postman';

export type SchemaType = 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array';

export interface SchemaNode {
  type?: SchemaType;
  format?: string;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: boolean;
  exclusiveMaximum?: boolean;
  multipleOf?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
  properties?: Record<string, SchemaNode>;
  required?: string[];
  items?: SchemaNode;
  example?: unknown;
  default?: unknown;
  readOnly?: boolean;
  /** An external `$ref` that was not fetched. */
  unresolved?: string;
  /** A construct the generator does not take apart. */
  unsupported?: 'oneOf' | 'anyOf' | 'not' | 'recursive';
}

export type ParameterLocation = 'path' | 'query' | 'header' | 'cookie';

export interface ApiParameter {
  name: string;
  in: ParameterLocation;
  required: boolean;
  schema: SchemaNode;
  example?: unknown;
}

export interface ApiBody {
  contentType: string;
  required: boolean;
  schema?: SchemaNode;
  example?: unknown;
}

export interface ApiResponse {
  /** "200", "4XX" or "default". */
  status: string;
  contentType?: string;
  schema?: SchemaNode;
}

/** A saved request with its response (a Postman "example"). */
export interface ApiExample {
  name: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  pathValues: Record<string, string>;
  body?: unknown;
  status?: number;
  contentType?: string;
}

/** A declarative check read from a Postman test script, without running it. */
export interface ApiAssertion {
  text: string;
  status?: number;
  maxMs?: number;
  header?: string;
  field?: { path: string; equals: unknown };
}

/** How the file says the API authenticates. Names and addresses only, never a credential. */
export interface AuthScheme {
  type: 'apiKey' | 'bearer' | 'basic' | 'oauth2';
  /** For an API key: its header or query name, and where it goes. */
  name?: string;
  in?: 'header' | 'query';
  flow?: 'clientCredentials' | 'password' | 'authorizationCode';
  tokenUrl?: string;
  authorizationUrl?: string;
  scopes?: string[];
}

export interface ApiOperation {
  /** Stable identity inside its source; re-imports of the same source give the same key. */
  key: string;
  name: string;
  method: string;
  /** Path template with `{name}` parameters. */
  path: string;
  operationId?: string;
  /** Postman folders, or OpenAPI tags. */
  folder: string[];
  /** Where it was found in the file. */
  location: string;
  parameters: ApiParameter[];
  body?: ApiBody;
  responses: ApiResponse[];
  examples: ApiExample[];
  assertions: ApiAssertion[];
  /** Things a reviewer has to look at: unsupported scripts, unresolved references. */
  reviewNotes: string[];
  /** How the operation authenticates, by scheme name only. */
  auth: string[];
}

export interface ImportIssue {
  kind: 'skipped' | 'unsupported';
  location: string;
  reason: string;
}

export interface ApiInventory {
  format: ApiFormat;
  formatLabel: string;
  title: string;
  /** Identifies the source across re-imports and new versions of the file. */
  sourceKey: string;
  operations: ApiOperation[];
  issues: ImportIssue[];
  /** Server addresses the file documents. */
  servers: string[];
  authSchemes: AuthScheme[];
}

/** A problem that stops the whole import, with its place in the file when known. */
export class ApiImportError extends Error {
  constructor(message: string, readonly line?: number, readonly column?: number) {
    super(line ? `${message} (line ${line}, column ${column ?? 1})` : message);
    this.name = 'ApiImportError';
  }
}
