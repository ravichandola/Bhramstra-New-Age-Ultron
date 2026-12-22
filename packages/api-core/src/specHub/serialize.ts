import type { SpecField, SpecSnapshot } from '@bhramastra/api-contracts';

function fieldsToSchema(fields: readonly SpecField[]): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const field of fields) {
    const prop: Record<string, unknown> = { type: field.type === 'any' ? 'string' : field.type };
    if (field.format) prop.format = field.format;
    if (field.nullable) prop.nullable = true;
    if (field.description) prop.description = field.description;
    if (field.enumValues && field.enumValues.length > 0) prop.enum = field.enumValues;
    if (field.children && field.children.length > 0) {
      if (field.type === 'array') prop.items = fieldsToSchema(field.children);
      else {
        const nested = fieldsToSchema(field.children);
        prop.properties = nested.properties;
        if (nested.required) prop.required = nested.required;
      }
    } else if (field.type === 'array') {
      prop.items = { type: 'string' };
    }
    properties[field.name] = prop;
    if (field.required) required.push(field.name);
  }
  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
  };
}

/** Converts a structured `SpecSnapshot` into a clean OpenAPI 3.0.3 document object. */
export function snapshotToOpenApiObject(snapshot: SpecSnapshot): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of snapshot.operations) {
    const pathItem = (paths[op.pathTemplate] ??= {});
    const opObj: Record<string, unknown> = {
      ...(op.operationId ? { operationId: op.operationId } : {}),
      ...(op.summary ? { summary: op.summary } : {}),
      ...(op.description ? { description: op.description } : {}),
      ...(op.tags.length > 0 ? { tags: op.tags } : {}),
      ...(op.deprecated ? { deprecated: true } : {}),
    };

    if (op.parameters.length > 0) {
      opObj.parameters = op.parameters.map((p) => ({
        name: p.name,
        in: p.in,
        required: p.in === 'path' ? true : p.required,
        schema: {
          type: p.type === 'any' ? 'string' : p.type,
          ...(p.enumValues && p.enumValues.length > 0 ? { enum: p.enumValues } : {}),
        },
        ...(p.description ? { description: p.description } : {}),
        ...(p.example !== undefined ? { example: p.example } : {}),
      }));
    }

    if (op.securitySchemes.length > 0) {
      opObj.security = op.securitySchemes.map((s) => ({ [s]: [] }));
    }

    if (op.requestBodyFields.length > 0 && op.method !== 'GET' && op.method !== 'HEAD') {
      opObj.requestBody = {
        required: op.requestBodyRequired,
        content: {
          [op.requestBodyContentType || 'application/json']: {
            schema: fieldsToSchema(op.requestBodyFields),
          },
        },
      };
    }

    const responses: Record<string, unknown> = {};
    for (const r of op.responses) {
      const respObj: Record<string, unknown> = { description: r.description || `Response ${r.status}` };
      if (r.fields.length > 0) {
        respObj.content = {
          [r.contentType || 'application/json']: {
            schema: fieldsToSchema(r.fields),
          },
        };
      }
      responses[r.status] = respObj;
    }
    opObj.responses = Object.keys(responses).length > 0 ? responses : { '200': { description: 'OK' } };
    pathItem[op.method.toLowerCase()] = opObj;
  }

  const components: Record<string, unknown> = {};
  if (snapshot.securitySchemes.length > 0) {
    const schemes: Record<string, unknown> = {};
    for (const s of snapshot.securitySchemes) {
      schemes[s.name] = {
        type: s.type,
        ...(s.scheme ? { scheme: s.scheme } : {}),
        ...(s.in ? { in: s.in } : {}),
        ...(s.headerOrParamName ? { name: s.headerOrParamName } : {}),
        ...(s.tokenUrl ? { tokenUrl: s.tokenUrl } : {}),
        ...(s.authorizationUrl ? { authorizationUrl: s.authorizationUrl } : {}),
      };
    }
    components.securitySchemes = schemes;
  }

  return {
    openapi: '3.0.3',
    info: {
      title: snapshot.title,
      version: snapshot.version,
      ...(snapshot.description ? { description: snapshot.description } : {}),
    },
    ...(snapshot.servers.length > 0 ? { servers: snapshot.servers.map((url) => ({ url })) } : {}),
    paths,
    ...(Object.keys(components).length > 0 ? { components } : {}),
  };
}
