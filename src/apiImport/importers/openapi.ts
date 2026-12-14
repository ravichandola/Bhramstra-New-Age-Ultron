import { isObj, list, obj, str, type Obj } from '../object';
import { redactText, redactValue } from '../secrets';
import type { ApiBody, ApiInventory, AuthScheme, ApiOperation, ApiParameter, ApiResponse, ImportIssue, ParameterLocation } from '../types';
import { SchemaReader } from './schemaReader';
import type { ApiSpecImporter } from './types';

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
export const MAX_OPERATIONS = 500;

/** What differs between Swagger 2.0 and OpenAPI 3.x; the walk over paths is shared. */
interface Dialect {
  format: ApiInventory['format'];
  label(document: Obj): string;
  servers(document: Obj): string[];
  body(operation: Obj, parameters: Obj[], document: Obj, reader: SchemaReader, at: string): ApiBody | undefined;
  response(response: Obj, operation: Obj, document: Obj, reader: SchemaReader, at: string): Omit<ApiResponse, 'status'>;
  parameterSchema(parameter: Obj): unknown;
}

/** JSON first: it is what field-level cases can be built for. */
const preferJson = (types: string[]): string | undefined => types.find((t) => /json/i.test(t)) ?? types[0];

const firstExample = (holder: Obj, reader: SchemaReader, at: string): unknown => {
  if (holder.example !== undefined) return holder.example;
  const first = Object.values(obj(holder.examples))[0];
  return first === undefined ? undefined : reader.deref(first, at)?.value;
};

const openApi3: Dialect = {
  format: 'openapi-3',
  label: (d) => `OpenAPI ${str(d.openapi)}`,
  servers: (d) => list(d.servers).map((s) => redactText(str(obj(s).url))).filter(Boolean),
  parameterSchema: (p) => p.schema ?? obj(Object.values(obj(p.content))[0]).schema,
  body(operation, _parameters, _document, reader, at) {
    if (operation.requestBody === undefined) return undefined;
    const body = reader.deref(operation.requestBody, `${at}.requestBody`);
    const contentType = preferJson(Object.keys(obj(body?.content)));
    if (!body || !contentType) return undefined;
    const media = obj(obj(body.content)[contentType]);
    const example = firstExample(media, reader, `${at}.requestBody`);
    return {
      contentType,
      required: body.required === true,
      ...(media.schema ? { schema: reader.read(media.schema, `${at}.requestBody.content.${contentType}.schema`) } : {}),
      ...(example !== undefined ? { example: redactValue('body', example) } : {}),
    };
  },
  response(response, _operation, _document, reader, at) {
    const contentType = preferJson(Object.keys(obj(response.content)));
    if (!contentType) return {};
    const schema = obj(obj(response.content)[contentType]).schema;
    return { contentType, ...(schema ? { schema: reader.read(schema, `${at}.content.${contentType}.schema`) } : {}) };
  },
};

const swagger2: Dialect = {
  format: 'swagger-2',
  label: () => 'Swagger 2.0',
  servers: (d) => {
    const scheme = list(d.schemes).includes('https') || !list(d.schemes).length ? 'https' : 'http';
    const address = `${str(d.host) ? `${scheme}://${str(d.host)}` : ''}${str(d.basePath).replace(/\/$/, '')}`;
    return address ? [redactText(address)] : [];
  },
  parameterSchema: (p) => p,
  body(operation, parameters, document, reader, at) {
    const consumes = list(operation.consumes ?? document.consumes).map(str);
    const whole = parameters.find((p) => p.in === 'body');
    if (whole) {
      return {
        contentType: preferJson(consumes) ?? 'application/json',
        required: whole.required === true,
        schema: reader.read(whole.schema, `${at}.parameters.body.schema`),
        ...(whole['x-example'] !== undefined ? { example: redactValue('body', whole['x-example']) } : {}),
      };
    }
    const form = parameters.filter((p) => p.in === 'formData');
    if (!form.length) return undefined;
    const fields = form.filter((p) => p.type !== 'file');
    return {
      contentType: consumes[0] ?? 'application/x-www-form-urlencoded',
      required: form.some((p) => p.required === true),
      schema: {
        type: 'object',
        properties: Object.fromEntries(fields.map((p) => [str(p.name), reader.read(p, `${at}.parameters.${str(p.name)}`, 0, str(p.name))])),
        required: fields.filter((p) => p.required === true).map((p) => str(p.name)),
      },
    };
  },
  response(response, operation, document, reader, at) {
    if (!response.schema) return {};
    const contentType = preferJson(list(operation.produces ?? document.produces).map(str));
    return { ...(contentType ? { contentType } : {}), schema: reader.read(response.schema, `${at}.schema`) };
  },
};

function securityNames(operation: Obj, document: Obj): string[] {
  const requirements = list(operation.security ?? document.security);
  const schemes = obj(obj(document.components).securitySchemes ?? document.securityDefinitions);
  const names = requirements.flatMap((r) => Object.keys(obj(r)));
  return [...new Set(names)].map((name) => {
    const scheme = obj(schemes[name]);
    const kind = str(scheme.scheme) || str(scheme.type);
    return kind ? `${name} (${kind})` : name;
  });
}

const FLOWS: Record<string, AuthScheme['flow']> = {
  clientCredentials: 'clientCredentials', application: 'clientCredentials', password: 'password',
  authorizationCode: 'authorizationCode', accessCode: 'authorizationCode',
};

function authSchemes(document: Obj): AuthScheme[] {
  const declared = Object.values(obj(obj(document.components).securitySchemes ?? document.securityDefinitions)).map(obj);
  return declared.flatMap((s): AuthScheme[] => {
    const type = str(s.type);
    if (type === 'apiKey' && str(s.name)) return s.in === 'cookie' ? [] : [{ type: 'apiKey', name: str(s.name), in: s.in === 'query' ? 'query' : 'header' }];
    if (type === 'basic' || (type === 'http' && /^basic$/i.test(str(s.scheme)))) return [{ type: 'basic' }];
    if (type === 'http') return [{ type: 'bearer' }];
    if (type !== 'oauth2' && type !== 'openIdConnect') return [];
    // OpenAPI 3 keys the flows by name; Swagger 2 has one flow on the scheme itself.
    const flows: [string, Obj][] = s.flows ? Object.entries(obj(s.flows)).map(([name, f]) => [name, obj(f)]) : [[str(s.flow), s]];
    const known = flows.filter(([name]) => FLOWS[name]);
    if (!known.length) return [{ type: 'oauth2' }];
    return known.map(([name, f]) => ({
      type: 'oauth2', flow: FLOWS[name]!,
      ...(str(f.tokenUrl) ? { tokenUrl: redactText(str(f.tokenUrl)) } : {}),
      ...(str(f.authorizationUrl) ? { authorizationUrl: redactText(str(f.authorizationUrl)) } : {}),
      scopes: Object.keys(obj(f.scopes)),
    }));
  });
}

function readWith(dialect: Dialect, document: Obj): ApiInventory {
  const issues: ImportIssue[] = [];
  const reader = new SchemaReader(document, issues);
  const info = obj(document.info);
  const title = redactText(str(info.title)) || 'Untitled API';
  if (!isObj(document.paths) && !document.webhooks) issues.push({ kind: 'skipped', location: 'paths', reason: 'The file defines no paths.' });
  if (document.webhooks) issues.push({ kind: 'unsupported', location: 'webhooks', reason: 'Webhooks are calls the API makes, so no cases are generated.' });

  const operations: ApiOperation[] = [];
  for (const [path, rawItem] of Object.entries(obj(document.paths))) {
    if (path.startsWith('x-')) continue;
    const item = reader.deref(rawItem, `paths.${path}`);
    if (!item) continue;
    for (const method of Object.keys(item).filter((k) => METHODS.includes(k))) {
      const at = `paths.${path}.${method}`;
      if (operations.length >= MAX_OPERATIONS) {
        issues.push({ kind: 'skipped', location: at, reason: `Only the first ${MAX_OPERATIONS} operations are imported.` });
        continue;
      }
      const operation = obj(item[method]);
      // An operation's own parameter replaces the path's one with the same place and name.
      const merged = new Map<string, Obj>();
      for (const raw of [...list(item.parameters), ...list(operation.parameters)]) {
        const p = reader.deref(raw, `${at}.parameters`);
        if (p) merged.set(`${str(p.in)}:${str(p.name)}`, p);
      }
      const raws = [...merged.values()];
      const parameters: ApiParameter[] = raws
        .filter((p) => ['path', 'query', 'header', 'cookie'].includes(str(p.in)))
        .map((p) => {
          const name = str(p.name);
          const example = p['x-example'] ?? firstExample(p, reader, `${at}.parameters.${name}`);
          return {
            name,
            in: str(p.in) as ParameterLocation,
            required: p.required === true || p.in === 'path',
            schema: reader.read(dialect.parameterSchema(p), `${at}.parameters.${name}`, 0, name),
            ...(example !== undefined ? { example: redactValue(name, example) } : {}),
          };
        });
      const responses: ApiResponse[] = Object.entries(obj(operation.responses))
        .filter(([status]) => !status.startsWith('x-'))
        .map(([status, raw]) => {
          const response = reader.deref(raw, `${at}.responses.${status}`);
          return { status, ...(response ? dialect.response(response, operation, document, reader, `${at}.responses.${status}`) : {}) };
        });
      if (operation.callbacks) issues.push({ kind: 'unsupported', location: `${at}.callbacks`, reason: 'Callbacks are not tested.' });
      const body = dialect.body(operation, raws, document, reader, at);
      const operationId = str(operation.operationId) || undefined;
      operations.push({
        key: `${method.toUpperCase()} ${path}`,
        name: redactText(str(operation.summary)) || operationId || `${method.toUpperCase()} ${path}`,
        method: method.toUpperCase(),
        path: redactText(path),
        ...(operationId ? { operationId } : {}),
        folder: list(operation.tags).map(str).filter(Boolean),
        location: at,
        parameters,
        ...(body ? { body } : {}),
        responses,
        examples: [],
        assertions: [],
        reviewNotes: operation.deprecated === true ? ['The specification marks this operation as deprecated.'] : [],
        auth: securityNames(operation, document),
      });
    }
  }
  return {
    format: dialect.format,
    formatLabel: dialect.label(document),
    title,
    sourceKey: `${dialect.format}:${title}`,
    operations,
    issues,
    servers: dialect.servers(document),
    authSchemes: authSchemes(document),
  };
}

export const openApiImporter: ApiSpecImporter = {
  accepts: (d) => /^3\./.test(str(obj(d).openapi)),
  read: (d) => readWith(openApi3, obj(d)),
};

export const swaggerImporter: ApiSpecImporter = {
  accepts: (d) => String(obj(d).swagger) === '2.0' || obj(d).swagger === 2,
  read: (d) => readWith(swagger2, obj(d)),
};
