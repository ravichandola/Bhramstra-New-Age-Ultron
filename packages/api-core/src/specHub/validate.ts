import {
  type SpecMethod,
  type SpecValidationIssue,
  type SpecValidationReport,
} from '@bhramastra/api-contracts';
import { isCredentialName, looksLikeCredentialLiteral } from '@bhramastra/api-contracts';
import { isRecord, resolveLocalRef } from './normalize.ts';

type Obj = Record<string, unknown>;

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
const VALID_STATUS = /^(default|[1-5](\d\d|xx))$/i;
const PATH_ITEM_META_KEYS = new Set(['summary', 'description', 'servers', 'parameters', '$ref']);

function extractTemplateParams(pathTemplate: string): string[] {
  const names: string[] = [];
  for (const match of pathTemplate.matchAll(/\{([^}\s]+)\}/g)) {
    if (match[1]) names.push(match[1]);
  }
  return names;
}

function scanRefsAndSecrets(
  root: Obj,
  node: unknown,
  location: string,
  issues: SpecValidationIssue[],
  depth = 0,
  seen = new WeakSet<object>(),
): void {
  if (depth > 16 || node === null || typeof node !== 'object') return;
  if (seen.has(node)) return;
  seen.add(node);

  if (Array.isArray(node)) {
    node.forEach((item, idx) => scanRefsAndSecrets(root, item, `${location}[${idx}]`, issues, depth + 1, seen));
    return;
  }

  const obj = node as Obj;
  if (typeof obj.$ref === 'string') {
    const resolved = resolveLocalRef(root, obj);
    if (resolved.error) {
      issues.push({
        code: resolved.external ? 'external_ref' : 'unresolved_ref',
        severity: resolved.external ? 'warning' : 'error',
        message: resolved.error,
        location,
      });
    }
  }

  for (const [key, value] of Object.entries(obj)) {
    if (key === 'example' && typeof value === 'string' && value.trim()) {
      if (looksLikeCredentialLiteral(value)) {
        issues.push({
          code: 'secret_in_example',
          severity: 'warning',
          message: 'Example value looks like a real credential or token. Use a placeholder or remove it.',
          location: `${location}.example`,
        });
      }
    } else if ((key === 'example' || key === 'default') && isRecord(value)) {
      for (const [propKey, propVal] of Object.entries(value)) {
        if (typeof propVal === 'string' && propVal.trim() && isCredentialName(propKey) && !/^\{\{/.test(propVal.trim())) {
          issues.push({
            code: 'credential_example',
            severity: 'warning',
            message: `Example value for credential-named field "${propKey}" should not be stored in the spec.`,
            location: `${location}.${key}.${propKey}`,
          });
        }
      }
    }
    if (value !== null && typeof value === 'object') {
      scanRefsAndSecrets(root, value, `${location}.${key}`, issues, depth + 1, seen);
    }
  }
}

/**
 * Automatically validates a parsed Swagger 2.0 / OpenAPI 3.0 / 3.1 document.
 * Checks structure, paths, parameters, responses, duplicate operationIds, refs, security schemes, and credential leaks.
 */
export function validateOpenApiSpec(doc: Obj): SpecValidationReport {
  const issues: SpecValidationIssue[] = [];

  const swaggerVersion = typeof doc.swagger === 'string' ? doc.swagger.trim() : '';
  const openApiVersion = typeof doc.openapi === 'string' ? doc.openapi.trim() : '';
  const isSwagger2 = swaggerVersion === '2.0';
  const isOpenApi3 = /^3\.[01]\b/.test(openApiVersion);

  if (!isSwagger2 && !isOpenApi3) {
    issues.push({
      code: 'unsupported_version',
      severity: 'error',
      message: swaggerVersion || openApiVersion
        ? `Unsupported spec version "${swaggerVersion || openApiVersion}". Use Swagger 2.0 or OpenAPI 3.0 / 3.1.`
        : 'Missing "openapi" (3.0 / 3.1) or "swagger" (2.0) version field.',
      location: swaggerVersion ? 'swagger' : 'openapi',
    });
  }

  // info object
  if (!isRecord(doc.info)) {
    issues.push({
      code: 'missing_info',
      severity: 'error',
      message: 'Spec must include an "info" object with title and version.',
      location: 'info',
    });
  } else {
    if (typeof doc.info.title !== 'string' || !doc.info.title.trim()) {
      issues.push({ code: 'missing_title', severity: 'error', message: 'info.title is required.', location: 'info.title' });
    }
    if (typeof doc.info.version !== 'string' || !doc.info.version.trim()) {
      issues.push({ code: 'missing_version', severity: 'error', message: 'info.version is required.', location: 'info.version' });
    }
  }

  // servers (OpenAPI 3)
  if (isOpenApi3 && Array.isArray(doc.servers)) {
    doc.servers.forEach((srv, idx) => {
      if (!isRecord(srv) || typeof srv.url !== 'string' || !srv.url.trim()) {
        issues.push({ code: 'invalid_server', severity: 'error', message: 'Server entry must have a non-empty url.', location: `servers[${idx}].url` });
        return;
      }
      const url = srv.url.trim();
      if (!/^https?:\/\//i.test(url) && !url.startsWith('/')) {
        issues.push({ code: 'relative_server_url', severity: 'warning', message: `Server URL "${url}" is not an absolute HTTP(S) or root-relative URL.`, location: `servers[${idx}].url` });
      }
    });
  }

  const securitySchemes = isSwagger2
    ? (isRecord(doc.securityDefinitions) ? doc.securityDefinitions : {})
    : (isRecord(doc.components) && isRecord(doc.components.securitySchemes) ? doc.components.securitySchemes : {});

  // Scan $refs and accidental credential literals across the document (bounded).
  scanRefsAndSecrets(doc, doc, '$', issues);

  // paths object
  if (!isRecord(doc.paths) || Object.keys(doc.paths).length === 0) {
    issues.push({
      code: 'missing_paths',
      severity: 'error',
      message: 'Spec must declare at least one endpoint under "paths".',
      location: 'paths',
    });
  } else {
    const operationIds = new Map<string, string>();
    for (const [pathTemplate, rawPathItem] of Object.entries(doc.paths)) {
      if (!pathTemplate.startsWith('/')) {
        issues.push({
          code: 'invalid_path',
          severity: 'error',
          message: `Path "${pathTemplate}" must start with "/".`,
          location: `paths.${pathTemplate}`,
          pathTemplate,
        });
      }
      const pathItem = resolveLocalRef(doc, rawPathItem).value;
      if (!isRecord(pathItem)) continue;

      const templateParams = extractTemplateParams(pathTemplate);
      const pathLevelParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : [];

      for (const [key, rawOp] of Object.entries(pathItem)) {
        if (PATH_ITEM_META_KEYS.has(key) || key.startsWith('x-')) continue;
        if (!HTTP_METHODS.has(key.toLowerCase())) {
          issues.push({
            code: 'invalid_method',
            severity: 'warning',
            message: `Unrecognized HTTP method "${key}" under "${pathTemplate}".`,
            location: `paths.${pathTemplate}.${key}`,
            pathTemplate,
          });
          continue;
        }
        if (!isRecord(rawOp)) continue;

        const method = key.toUpperCase() as SpecMethod;
        const opLoc = `paths.${pathTemplate}.${key}`;

        // Duplicate operationId check
        if (typeof rawOp.operationId === 'string' && rawOp.operationId.trim()) {
          const opId = rawOp.operationId.trim();
          const prev = operationIds.get(opId);
          if (prev) {
            issues.push({
              code: 'duplicate_operation_id',
              severity: 'error',
              message: `Duplicate operationId "${opId}" (also used at ${prev}).`,
              location: `${opLoc}.operationId`,
              method,
              pathTemplate,
            });
          } else {
            operationIds.set(opId, `${method} ${pathTemplate}`);
          }
        }

        if (!rawOp.summary && !rawOp.description) {
          issues.push({
            code: 'missing_summary',
            severity: 'warning',
            message: `${method} ${pathTemplate} has no summary or description.`,
            location: opLoc,
            method,
            pathTemplate,
          });
        }
        if (!Array.isArray(rawOp.tags) || rawOp.tags.length === 0) {
          issues.push({
            code: 'missing_tags',
            severity: 'info',
            message: `${method} ${pathTemplate} has no tags for grouping.`,
            location: opLoc,
            method,
            pathTemplate,
          });
        }
        if (rawOp.deprecated === true) {
          issues.push({
            code: 'deprecated_operation',
            severity: 'warning',
            message: `${method} ${pathTemplate} is marked deprecated.`,
            location: opLoc,
            method,
            pathTemplate,
          });
        }

        // Declared path params check
        const declaredPathParams = new Set<string>();
        const allParams = [...pathLevelParams, ...(Array.isArray(rawOp.parameters) ? rawOp.parameters : [])];
        for (const rawParam of allParams) {
          const param = resolveLocalRef(doc, rawParam).value;
          if (!isRecord(param) || typeof param.name !== 'string') continue;
          if (param.in === 'path') {
            declaredPathParams.add(param.name);
            if (param.required !== true) {
              issues.push({
                code: 'path_param_not_required',
                severity: 'error',
                message: `Path parameter "${param.name}" in ${method} ${pathTemplate} must have required: true.`,
                location: `${opLoc}.parameters`,
                method,
                pathTemplate,
              });
            }
          }
        }
        for (const tp of templateParams) {
          if (!declaredPathParams.has(tp)) {
            issues.push({
              code: 'undeclared_path_param',
              severity: 'error',
              message: `Path template param "{${tp}}" is not declared in parameters for ${method} ${pathTemplate}.`,
              location: `${opLoc}.parameters`,
              method,
              pathTemplate,
            });
          }
        }
        for (const dp of declaredPathParams) {
          if (!templateParams.includes(dp)) {
            issues.push({
              code: 'unused_path_param',
              severity: 'warning',
              message: `Declared path parameter "${dp}" is not used in "${pathTemplate}".`,
              location: `${opLoc}.parameters`,
              method,
              pathTemplate,
            });
          }
        }

        // Undefined security schemes referenced
        const secList = Array.isArray(rawOp.security) ? rawOp.security : Array.isArray(doc.security) ? doc.security : [];
        for (const req of secList) {
          if (!isRecord(req)) continue;
          for (const schemeName of Object.keys(req)) {
            if (!Object.prototype.hasOwnProperty.call(securitySchemes, schemeName)) {
              issues.push({
                code: 'missing_security_scheme',
                severity: 'error',
                message: `Security scheme "${schemeName}" referenced by ${method} ${pathTemplate} is not defined.`,
                location: `${opLoc}.security`,
                method,
                pathTemplate,
              });
            }
          }
        }

        // Request body check for write methods
        if (isOpenApi3 && (method === 'POST' || method === 'PUT' || method === 'PATCH') && !rawOp.requestBody) {
          issues.push({
            code: 'missing_request_body',
            severity: 'info',
            message: `${method} ${pathTemplate} has no requestBody defined.`,
            location: opLoc,
            method,
            pathTemplate,
          });
        }

        // Responses check
        if (!isRecord(rawOp.responses) || Object.keys(rawOp.responses).length === 0) {
          issues.push({
            code: 'missing_responses',
            severity: 'error',
            message: `${method} ${pathTemplate} must define at least one response.`,
            location: `${opLoc}.responses`,
            method,
            pathTemplate,
          });
        } else {
          let has2xx = false;
          for (const [status, rawResp] of Object.entries(rawOp.responses)) {
            if (!VALID_STATUS.test(status)) {
              issues.push({
                code: 'invalid_status_code',
                severity: 'error',
                message: `Invalid response status code "${status}" on ${method} ${pathTemplate}.`,
                location: `${opLoc}.responses.${status}`,
                method,
                pathTemplate,
              });
              continue;
            }
            if (/^2(\d\d|xx)$/i.test(status)) {
              has2xx = true;
              const resp = resolveLocalRef(doc, rawResp).value;
              const hasSchema = isRecord(resp) && (isSwagger2 ? Boolean(resp.schema) : isRecord(resp.content) && Object.keys(resp.content).length > 0);
              if (!hasSchema && status !== '204') {
                issues.push({
                  code: 'missing_response_schema',
                  severity: 'info',
                  message: `${method} ${pathTemplate} ${status} response has no content schema.`,
                  location: `${opLoc}.responses.${status}`,
                  method,
                  pathTemplate,
                });
              }
            }
          }
          if (!has2xx) {
            issues.push({
              code: 'missing_2xx_response',
              severity: 'warning',
              message: `${method} ${pathTemplate} has no 2xx success response defined.`,
              location: `${opLoc}.responses`,
              method,
              pathTemplate,
            });
          }
        }
      }
    }
  }

  // Deduplicate identical (code, location, message) issues
  const seenKey = new Set<string>();
  const deduped = issues.filter((issue) => {
    const key = `${issue.code}\0${issue.location}\0${issue.message}`;
    if (seenKey.has(key)) return false;
    seenKey.add(key);
    return true;
  });

  const errors = deduped.filter((i) => i.severity === 'error').length;
  const warnings = deduped.filter((i) => i.severity === 'warning').length;
  const infos = deduped.filter((i) => i.severity === 'info').length;

  return { valid: errors === 0, errors, warnings, infos, issues: deduped };
}
