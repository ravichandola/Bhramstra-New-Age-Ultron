import {
  SPEC_HUB_LIMITS,
  type SpecField,
  type SpecMethod,
  type SpecOperationSnapshot,
  type SpecParam,
  type SpecResponse,
  type SpecSecurityScheme,
  type SpecSnapshot,
} from '@bhramastra/api-contracts';

type Obj = Record<string, unknown>;

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'] as const;
const MAX_REF_DEPTH = 12;

export const isRecord = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasOwn = (o: Obj, key: string) => Object.prototype.hasOwnProperty.call(o, key);

function unescapePointer(segment: string): string {
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // Keep raw segment if percent-encoding is malformed.
  }
  return decoded.replace(/~1/g, '/').replace(/~0/g, '~');
}

export function resolveLocalRef(
  root: Obj,
  value: unknown,
  depth = 0,
  seen = new Set<string>(),
): { value: unknown; error?: string; ref?: string; external?: boolean } {
  if (!isRecord(value) || typeof value.$ref !== 'string') return { value };
  const ref = value.$ref.trim();
  if (!ref.startsWith('#/')) {
    return { value: undefined, error: `External $ref "${ref}" is skipped for safety.`, ref, external: true };
  }
  if (depth >= MAX_REF_DEPTH || seen.has(ref)) {
    return { value: undefined, error: `Circular or deeply nested $ref "${ref}" was skipped.`, ref };
  }
  let cursor: unknown = root;
  for (const part of ref.slice(2).split('/').map(unescapePointer)) {
    if (Array.isArray(cursor)) {
      const idx = /^\d+$/.test(part) ? Number(part) : -1;
      if (idx < 0 || idx >= cursor.length) {
        return { value: undefined, error: `Unresolved local $ref "${ref}".`, ref };
      }
      cursor = cursor[idx];
    } else if (isRecord(cursor) && hasOwn(cursor, part)) {
      cursor = cursor[part];
    } else {
      return { value: undefined, error: `Unresolved local $ref "${ref}".`, ref };
    }
  }
  const nextSeen = new Set(seen);
  nextSeen.add(ref);
  return resolveLocalRef(root, cursor, depth + 1, nextSeen);
}

function schemaTypeOf(schema: Obj): { type: string; nullable: boolean } {
  let nullable = Boolean(schema.nullable);
  const raw = schema.type;
  if (Array.isArray(raw)) {
    if (raw.includes('null')) nullable = true;
    const picked = raw.find((t) => typeof t === 'string' && t !== 'null');
    if (typeof picked === 'string') return { type: picked, nullable };
  }
  if (typeof raw === 'string') return { type: raw, nullable };
  if (isRecord(schema.properties)) return { type: 'object', nullable };
  if (schema.items !== undefined) return { type: 'array', nullable };
  return { type: 'any', nullable };
}

function formatExample(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value.slice(0, 500);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).slice(0, 500);
  try {
    return JSON.stringify(value).slice(0, 500);
  } catch {
    return undefined;
  }
}

export function extractFieldsFromSchema(root: Obj, schemaInput: unknown, depth = 0): SpecField[] {
  if (depth >= SPEC_HUB_LIMITS.maxFieldsDepth) return [];
  const resolved = resolveLocalRef(root, schemaInput).value;
  if (!isRecord(resolved)) return [];

  // Merge allOf properties so composed request/response schemas diff and validate accurately.
  if (Array.isArray(resolved.allOf) && resolved.allOf.length > 0) {
    const merged = new Map<string, SpecField>();
    for (const branch of resolved.allOf) {
      for (const field of extractFieldsFromSchema(root, branch, depth)) {
        merged.set(field.name, field);
      }
    }
    for (const field of extractOwnProperties(root, resolved, depth)) {
      merged.set(field.name, field);
    }
    return [...merged.values()].slice(0, SPEC_HUB_LIMITS.maxFieldsPerObject);
  }

  const { type } = schemaTypeOf(resolved);
  if (type === 'array' && resolved.items !== undefined) {
    return extractFieldsFromSchema(root, resolved.items, depth + 1);
  }
  return extractOwnProperties(root, resolved, depth);
}

function extractOwnProperties(root: Obj, schema: Obj, depth: number): SpecField[] {
  if (!isRecord(schema.properties)) return [];
  const requiredSet = new Set(
    Array.isArray(schema.required) ? schema.required.filter((item): item is string => typeof item === 'string') : [],
  );
  const fields: SpecField[] = [];
  for (const [rawName, rawProp] of Object.entries(schema.properties)) {
    if (fields.length >= SPEC_HUB_LIMITS.maxFieldsPerObject) break;
    if (rawName === '__proto__' || rawName === 'constructor' || rawName === 'prototype') continue;
    const prop = resolveLocalRef(root, rawProp).value;
    if (!isRecord(prop)) {
      fields.push({ name: rawName.slice(0, 200), type: 'any', required: requiredSet.has(rawName) });
      continue;
    }
    const { type, nullable } = schemaTypeOf(prop);
    const enumValues = Array.isArray(prop.enum)
      ? prop.enum.slice(0, 50).map((entry) => String(entry).slice(0, 200))
      : undefined;
    const example = prop.example !== undefined
      ? formatExample(prop.example)
      : Array.isArray(prop.examples) && prop.examples.length > 0
        ? formatExample(prop.examples[0])
        : prop.default !== undefined
          ? formatExample(prop.default)
          : undefined;

    let children: SpecField[] | undefined;
    if (depth + 1 < SPEC_HUB_LIMITS.maxFieldsDepth) {
      if (type === 'object' && isRecord(prop.properties)) {
        children = extractFieldsFromSchema(root, prop, depth + 1);
      } else if (type === 'array' && prop.items !== undefined) {
        const inner = extractFieldsFromSchema(root, prop.items, depth + 1);
        if (inner.length > 0) children = inner;
      } else if (Array.isArray(prop.allOf)) {
        const inner = extractFieldsFromSchema(root, prop, depth + 1);
        if (inner.length > 0) children = inner;
      }
    }

    fields.push({
      name: rawName.slice(0, 200),
      type: type.slice(0, 60),
      required: requiredSet.has(rawName),
      ...(nullable ? { nullable: true } : {}),
      ...(typeof prop.format === 'string' && prop.format ? { format: prop.format.slice(0, 60) } : {}),
      ...(typeof prop.description === 'string' && prop.description ? { description: prop.description.slice(0, 500) } : {}),
      ...(enumValues && enumValues.length > 0 ? { enumValues } : {}),
      ...(example !== undefined ? { example } : {}),
      ...(children && children.length > 0 ? { children } : {}),
    });
  }
  return fields;
}

function safeJsonExample(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  try {
    const text = JSON.stringify(value, null, 2);
    return text.length <= 64 * 1024 ? text : undefined;
  } catch {
    return undefined;
  }
}

function pickMediaEntry(content: Obj): [string, Obj] | null {
  const entries = Object.entries(content).filter((e): e is [string, Obj] => isRecord(e[1]));
  if (entries.length === 0) return null;
  return (
    entries.find(([mime]) => mime.toLowerCase().startsWith('application/json'))
    ?? entries.find(([mime]) => mime.toLowerCase().includes('+json'))
    ?? entries.find(([mime]) => mime.toLowerCase().startsWith('application/x-www-form-urlencoded'))
    ?? entries.find(([mime]) => mime.toLowerCase().startsWith('multipart/'))
    ?? entries[0]!
  );
}

function mediaExample(root: Obj, media: Obj): unknown {
  if (media.example !== undefined) return media.example;
  if (isRecord(media.examples)) {
    for (const entry of Object.values(media.examples)) {
      const resolved = resolveLocalRef(root, entry).value;
      if (isRecord(resolved) && resolved.value !== undefined) return resolved.value;
    }
  }
  return undefined;
}

function extractServers(doc: Obj, isSwagger2: boolean): string[] {
  if (isSwagger2) {
    const host = typeof doc.host === 'string' ? doc.host.trim() : '';
    if (!host) return [];
    const schemes = Array.isArray(doc.schemes) ? doc.schemes : [];
    const scheme = schemes.includes('https') ? 'https' : schemes.includes('http') ? 'http' : 'https';
    const basePath = typeof doc.basePath === 'string' && doc.basePath !== '/' ? doc.basePath.trim() : '';
    const prefix = basePath ? (basePath.startsWith('/') ? basePath : `/${basePath}`) : '';
    return [`${scheme}://${host}${prefix}`.replace(/\/+$/, '').slice(0, 1000)];
  }
  if (!Array.isArray(doc.servers)) return [];
  return doc.servers
    .filter((s): s is Obj => isRecord(s) && typeof s.url === 'string' && s.url.trim() !== '')
    .map((s) => (s.url as string).trim().slice(0, 1000))
    .slice(0, 20);
}

function extractSecuritySchemes(doc: Obj, isSwagger2: boolean): SpecSecurityScheme[] {
  const raw = isSwagger2
    ? (isRecord(doc.securityDefinitions) ? doc.securityDefinitions : {})
    : (isRecord(doc.components) && isRecord(doc.components.securitySchemes) ? doc.components.securitySchemes : {});
  const out: SpecSecurityScheme[] = [];
  for (const [name, entry] of Object.entries(raw)) {
    if (out.length >= 30) break;
    const scheme = resolveLocalRef(doc, entry).value;
    if (!isRecord(scheme) || typeof scheme.type !== 'string') continue;
    const flows = isRecord(scheme.flows) ? scheme.flows : undefined;
    const flow = flows && (isRecord(flows.clientCredentials) ? flows.clientCredentials : isRecord(flows.authorizationCode) ? flows.authorizationCode : undefined);
    out.push({
      name: name.slice(0, 120),
      type: scheme.type.slice(0, 60),
      ...(typeof scheme.scheme === 'string' ? { scheme: scheme.scheme.slice(0, 60) } : {}),
      ...(typeof scheme.in === 'string' ? { in: scheme.in.slice(0, 40) } : {}),
      ...(typeof scheme.name === 'string' ? { headerOrParamName: scheme.name.slice(0, 120) } : {}),
      ...(typeof scheme.tokenUrl === 'string'
        ? { tokenUrl: scheme.tokenUrl.slice(0, 1000) }
        : flow && typeof flow.tokenUrl === 'string'
          ? { tokenUrl: flow.tokenUrl.slice(0, 1000) }
          : {}),
      ...(typeof scheme.authorizationUrl === 'string'
        ? { authorizationUrl: scheme.authorizationUrl.slice(0, 1000) }
        : flow && typeof flow.authorizationUrl === 'string'
          ? { authorizationUrl: flow.authorizationUrl.slice(0, 1000) }
          : {}),
    });
  }
  return out;
}

function extractParameters(root: Obj, pathItem: Obj, op: Obj, isSwagger2: boolean): SpecParam[] {
  const combined = new Map<string, SpecParam>();
  const add = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      const p = resolveLocalRef(root, raw).value;
      if (!isRecord(p) || typeof p.name !== 'string' || typeof p.in !== 'string') continue;
      if (p.in !== 'path' && p.in !== 'query' && p.in !== 'header' && p.in !== 'cookie') continue;
      const schema = isRecord(resolveLocalRef(root, p.schema).value) ? (resolveLocalRef(root, p.schema).value as Obj) : p;
      const { type } = schemaTypeOf(schema);
      const enumValues = Array.isArray(schema.enum)
        ? schema.enum.slice(0, 50).map((e) => String(e).slice(0, 200))
        : undefined;
      const ex = p.example !== undefined
        ? formatExample(p.example)
        : schema.example !== undefined
          ? formatExample(schema.example)
          : schema.default !== undefined
            ? formatExample(schema.default)
            : isSwagger2 && p.default !== undefined
              ? formatExample(p.default)
              : undefined;
      const key = `${p.in}:${p.in === 'header' ? p.name.toLowerCase() : p.name}`;
      combined.set(key, {
        name: p.name.slice(0, 200),
        in: p.in,
        required: p.in === 'path' ? true : Boolean(p.required),
        type: type.slice(0, 60),
        ...(typeof p.description === 'string' && p.description ? { description: p.description.slice(0, 500) } : {}),
        ...(enumValues && enumValues.length > 0 ? { enumValues } : {}),
        ...(ex !== undefined ? { example: ex } : {}),
      });
    }
  };
  add(pathItem.parameters);
  add(op.parameters);
  return [...combined.values()].slice(0, SPEC_HUB_LIMITS.maxParamsPerOp);
}

function extractRequestBody(root: Obj, pathItem: Obj, op: Obj, isSwagger2: boolean): {
  contentType?: string;
  required: boolean;
  fields: SpecField[];
  exampleJson?: string;
} {
  if (isSwagger2) {
    const params = [
      ...(Array.isArray(pathItem.parameters) ? pathItem.parameters : []),
      ...(Array.isArray(op.parameters) ? op.parameters : []),
    ];
    for (const raw of params) {
      const p = resolveLocalRef(root, raw).value;
      if (isRecord(p) && p.in === 'body') {
        const fields = extractFieldsFromSchema(root, p.schema);
        const consumes = Array.isArray(op.consumes) && typeof op.consumes[0] === 'string' ? op.consumes[0] : 'application/json';
        return {
          contentType: consumes.slice(0, 120),
          required: Boolean(p.required),
          fields,
        };
      }
    }
    return { required: false, fields: [] };
  }

  const reqBody = resolveLocalRef(root, op.requestBody).value;
  if (!isRecord(reqBody) || !isRecord(reqBody.content)) return { required: false, fields: [] };
  const picked = pickMediaEntry(reqBody.content);
  if (!picked) return { required: Boolean(reqBody.required), fields: [] };
  const [contentType, media] = picked;
  const example = mediaExample(root, media);
  return {
    contentType: contentType.split(';')[0]?.trim().slice(0, 120),
    required: Boolean(reqBody.required),
    fields: extractFieldsFromSchema(root, media.schema),
    ...(example !== undefined ? { exampleJson: safeJsonExample(example) } : {}),
  };
}

function extractResponses(root: Obj, op: Obj, isSwagger2: boolean): SpecResponse[] {
  if (!isRecord(op.responses)) return [];
  const out: SpecResponse[] = [];
  for (const [status, rawResp] of Object.entries(op.responses)) {
    if (out.length >= SPEC_HUB_LIMITS.maxResponsesPerOp) break;
    if (!/^(default|[1-5](\d\d|xx))$/i.test(status)) continue;
    const resp = resolveLocalRef(root, rawResp).value;
    if (!isRecord(resp)) {
      out.push({ status, fields: [] });
      continue;
    }
    if (isSwagger2) {
      const produces = Array.isArray(op.produces) && typeof op.produces[0] === 'string' ? op.produces[0] : 'application/json';
      const exObj = isRecord(resp.examples) ? Object.values(resp.examples)[0] : undefined;
      out.push({
        status,
        ...(typeof resp.description === 'string' && resp.description ? { description: resp.description.slice(0, 500) } : {}),
        contentType: produces.slice(0, 120),
        fields: extractFieldsFromSchema(root, resp.schema),
        ...(exObj !== undefined ? { exampleJson: safeJsonExample(exObj) } : {}),
      });
      continue;
    }
    const content = isRecord(resp.content) ? pickMediaEntry(resp.content) : null;
    if (!content) {
      out.push({
        status,
        ...(typeof resp.description === 'string' && resp.description ? { description: resp.description.slice(0, 500) } : {}),
        fields: [],
      });
      continue;
    }
    const [mime, media] = content;
    const example = mediaExample(root, media);
    out.push({
      status,
      ...(typeof resp.description === 'string' && resp.description ? { description: resp.description.slice(0, 500) } : {}),
      contentType: mime.split(';')[0]?.trim().slice(0, 120),
      fields: extractFieldsFromSchema(root, media.schema),
      ...(example !== undefined ? { exampleJson: safeJsonExample(example) } : {}),
    });
  }
  return out;
}

/**
 * Normalizes a parsed Swagger 2.0 / OpenAPI 3.0 / 3.1 object into a compact, deterministic `SpecSnapshot`.
 * External `$ref`s are never followed.
 */
export function normalizeOpenApiSpec(doc: Obj): SpecSnapshot | null {
  const swaggerVersion = typeof doc.swagger === 'string' ? doc.swagger.trim() : '';
  const openApiVersion = typeof doc.openapi === 'string' ? doc.openapi.trim() : '';
  const isSwagger2 = swaggerVersion === '2.0';
  const isOpenApi3 = /^3\.[01]\b/.test(openApiVersion);
  if (!isSwagger2 && !isOpenApi3) return null;

  const info = isRecord(doc.info) ? doc.info : {};
  const title = typeof info.title === 'string' && info.title.trim()
    ? info.title.trim().slice(0, SPEC_HUB_LIMITS.maxTitleChars)
    : 'Untitled API';
  const version = typeof info.version === 'string' && info.version.trim()
    ? info.version.trim().slice(0, 80)
    : '1.0.0';
  const description = typeof info.description === 'string' && info.description.trim()
    ? info.description.trim().slice(0, 2000)
    : undefined;

  const rootSecurity = Array.isArray(doc.security) ? doc.security : [];
  const operations: SpecOperationSnapshot[] = [];

  if (isRecord(doc.paths)) {
    for (const [rawPath, rawPathItem] of Object.entries(doc.paths)) {
      if (!rawPath.startsWith('/')) continue;
      const pathItem = resolveLocalRef(doc, rawPathItem).value;
      if (!isRecord(pathItem)) continue;

      for (const methodKey of HTTP_METHODS) {
        if (operations.length >= SPEC_HUB_LIMITS.maxOperations) break;
        const rawOp = pathItem[methodKey];
        if (!isRecord(rawOp)) continue;

        const securityList = Array.isArray(rawOp.security) ? rawOp.security : rootSecurity;
        const schemeNames = new Set<string>();
        let allowsAnonymous = securityList.length === 0;
        for (const req of securityList) {
          if (!isRecord(req)) continue;
          const keys = Object.keys(req);
          if (keys.length === 0) {
            allowsAnonymous = true;
          } else {
            for (const k of keys) schemeNames.add(k.slice(0, 120));
          }
        }

        const body = extractRequestBody(doc, pathItem, rawOp, isSwagger2);
        operations.push({
          method: methodKey.toUpperCase() as SpecMethod,
          pathTemplate: rawPath.slice(0, 500),
          ...(typeof rawOp.operationId === 'string' && rawOp.operationId.trim()
            ? { operationId: rawOp.operationId.trim().slice(0, 200) }
            : {}),
          ...(typeof rawOp.summary === 'string' && rawOp.summary.trim()
            ? { summary: rawOp.summary.trim().slice(0, 300) }
            : {}),
          ...(typeof rawOp.description === 'string' && rawOp.description.trim()
            ? { description: rawOp.description.trim().slice(0, 1000) }
            : {}),
          tags: Array.isArray(rawOp.tags)
            ? rawOp.tags.filter((t): t is string => typeof t === 'string' && t.trim() !== '').map((t) => t.trim().slice(0, 100)).slice(0, 20)
            : [],
          deprecated: Boolean(rawOp.deprecated),
          securityRequired: schemeNames.size > 0 && !allowsAnonymous,
          securitySchemes: [...schemeNames].slice(0, 20),
          parameters: extractParameters(doc, pathItem, rawOp, isSwagger2),
          ...(body.contentType ? { requestBodyContentType: body.contentType } : {}),
          requestBodyRequired: body.required,
          requestBodyFields: body.fields,
          ...(body.exampleJson ? { requestBodyExampleJson: body.exampleJson } : {}),
          responses: extractResponses(doc, rawOp, isSwagger2),
        });
      }
    }
  }

  return {
    format: 1,
    specVersion: isSwagger2 ? 'Swagger 2.0' : `OpenAPI ${openApiVersion}`,
    title,
    version,
    ...(description ? { description } : {}),
    servers: extractServers(doc, isSwagger2),
    securitySchemes: extractSecuritySchemes(doc, isSwagger2),
    operations,
  };
}
