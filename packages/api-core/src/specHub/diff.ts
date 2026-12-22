import type {
  SpecChangeSeverity,
  SpecDiffChange,
  SpecDiffReport,
  SpecField,
  SpecMethod,
  SpecOperationSnapshot,
  SpecSnapshot,
} from '@bhramastra/api-contracts';

const SEVERITY_ORDER: Record<SpecChangeSeverity, number> = { breaking: 0, warning: 1, non_breaking: 2 };

function opKey(op: SpecOperationSnapshot): string {
  return `${op.method} ${normalizeTemplateForMatch(op.pathTemplate)}`;
}

/** Normalizes `{userId}` / `{id}` to `{}` so path template matching ignores param renaming unless exact match matters. */
function normalizeTemplateForMatch(pathTemplate: string): string {
  return pathTemplate.replace(/\{[^}\s]+\}/g, '{}').replace(/\/+$/, '') || '/';
}

function similarity(a: string, b: string): number {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  if (la === lb) return 1;
  // Shared suffix/prefix bonus (e.g. userId <-> customerId both end in "id").
  let prefix = 0;
  while (prefix < la.length && prefix < lb.length && la[prefix] === lb[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < la.length - prefix
    && suffix < lb.length - prefix
    && la[la.length - 1 - suffix] === lb[lb.length - 1 - suffix]
  ) {
    suffix++;
  }
  const common = prefix + suffix;
  return common / Math.max(la.length, lb.length, 1);
}

/** Flattens nested object fields into dot-notation paths for accurate diffing. */
function flattenFields(fields: readonly SpecField[], prefix = ''): Map<string, SpecField> {
  const map = new Map<string, SpecField>();
  for (const field of fields) {
    const path = prefix ? `${prefix}.${field.name}` : field.name;
    map.set(path, field);
    if (field.children && field.children.length > 0) {
      for (const [k, v] of flattenFields(field.children, path)) map.set(k, v);
    }
  }
  return map;
}

function parentPathOf(fieldPath: string): string {
  const idx = fieldPath.lastIndexOf('.');
  return idx >= 0 ? fieldPath.slice(0, idx) : '';
}

function leafNameOf(fieldPath: string): string {
  const idx = fieldPath.lastIndexOf('.');
  return idx >= 0 ? fieldPath.slice(idx + 1) : fieldPath;
}

function diffFieldSets(
  area: 'request' | 'response',
  method: SpecMethod,
  pathTemplate: string,
  oldFields: readonly SpecField[],
  newFields: readonly SpecField[],
  changes: SpecDiffChange[],
  status?: string,
): void {
  const oldMap = flattenFields(oldFields);
  const newMap = flattenFields(newFields);
  const scope = status ? `${method}:${pathTemplate}:${area}:${status}` : `${method}:${pathTemplate}:${area}`;
  const label = area === 'request' ? 'Request field' : `Response ${status ?? ''} field`.replace(/\s+/g, ' ');

  const removed: Array<{ path: string; field: SpecField }> = [];
  const added: Array<{ path: string; field: SpecField }> = [];

  for (const [path, oldField] of oldMap) {
    const newField = newMap.get(path);
    if (!newField) {
      removed.push({ path, field: oldField });
      continue;
    }
    if (oldField.type !== newField.type) {
      changes.push({
        id: `${scope}:type:${path}`,
        kind: area === 'request' ? 'request_field_type_changed' : 'response_field_type_changed',
        severity: 'breaking',
        method,
        pathTemplate,
        ...(status ? { status } : {}),
        fieldPath: path,
        oldValue: oldField.type,
        newValue: newField.type,
        summary: `${label} "${path}" changed type from ${oldField.type} to ${newField.type}.`,
      });
    }
    if (area === 'request' && oldField.required !== newField.required) {
      changes.push({
        id: `${scope}:req:${path}`,
        kind: 'request_field_required_changed',
        severity: newField.required ? 'breaking' : 'non_breaking',
        method,
        pathTemplate,
        fieldPath: path,
        oldValue: String(oldField.required),
        newValue: String(newField.required),
        summary: newField.required
          ? `${label} "${path}" became required.`
          : `${label} "${path}" became optional.`,
      });
    }
  }

  for (const [path, newField] of newMap) {
    if (!oldMap.has(path)) added.push({ path, field: newField });
  }

  // Pair top-level or same-parent removed+added fields with matching type as likely renames (e.g. userId -> customerId).
  const matchedRemoved = new Set<string>();
  const matchedAdded = new Set<string>();

  for (const rem of removed) {
    const remParent = parentPathOf(rem.path);
    const candidates = added.filter((add) => (
      !matchedAdded.has(add.path)
      && parentPathOf(add.path) === remParent
      && add.field.type === rem.field.type
      && add.field.required === rem.field.required
    ));
    if (candidates.length === 0) continue;
    // Prefer exact 1-to-1 sibling replacement or highest name similarity.
    candidates.sort((a, b) => similarity(leafNameOf(rem.path), leafNameOf(b.path)) - similarity(leafNameOf(rem.path), leafNameOf(a.path)));
    const best = candidates[0]!;
    const score = similarity(leafNameOf(rem.path), leafNameOf(best.path));
    if (candidates.length === 1 && removed.filter((r) => parentPathOf(r.path) === remParent && r.field.type === rem.field.type).length === 1 || score >= 0.25) {
      matchedRemoved.add(rem.path);
      matchedAdded.add(best.path);
      changes.push({
        id: `${scope}:rename:${rem.path}->${best.path}`,
        kind: area === 'request' ? 'request_field_renamed' : 'response_field_renamed',
        severity: 'breaking',
        method,
        pathTemplate,
        ...(status ? { status } : {}),
        fieldPath: rem.path,
        oldName: leafNameOf(rem.path),
        newName: leafNameOf(best.path),
        oldValue: rem.path,
        newValue: best.path,
        summary: `${label} "${rem.path}" appears renamed to "${best.path}".`,
      });
    }
  }

  for (const rem of removed) {
    if (matchedRemoved.has(rem.path)) continue;
    changes.push({
      id: `${scope}:removed:${rem.path}`,
      kind: area === 'request' ? 'request_field_removed' : 'response_field_removed',
      severity: 'breaking',
      method,
      pathTemplate,
      ...(status ? { status } : {}),
      fieldPath: rem.path,
      oldName: leafNameOf(rem.path),
      summary: `${label} "${rem.path}" was removed.`,
    });
  }

  for (const add of added) {
    if (matchedAdded.has(add.path)) continue;
    const isBreaking = area === 'request' && add.field.required;
    changes.push({
      id: `${scope}:added:${add.path}`,
      kind: area === 'request' ? 'request_field_added' : 'response_field_added',
      severity: isBreaking ? 'breaking' : 'non_breaking',
      method,
      pathTemplate,
      ...(status ? { status } : {}),
      fieldPath: add.path,
      newName: leafNameOf(add.path),
      summary: isBreaking
        ? `New required ${label.toLowerCase()} "${add.path}" (${add.field.type}) was added.`
        : `New optional ${label.toLowerCase()} "${add.path}" (${add.field.type}) was added.`,
    });
  }
}

/**
 * Compares two normalized OpenAPI spec revisions semantically and flags breaking changes,
 * including likely field renames (e.g. `userId` -> `customerId`).
 */
export function diffSpecSnapshots(from: SpecSnapshot, to: SpecSnapshot): SpecDiffReport {
  const changes: SpecDiffChange[] = [];
  const oldOps = new Map<string, SpecOperationSnapshot>(from.operations.map((op) => [opKey(op), op]));
  const newOps = new Map<string, SpecOperationSnapshot>(to.operations.map((op) => [opKey(op), op]));

  for (const [key, oldOp] of oldOps) {
    const newOp = newOps.get(key);
    if (!newOp) {
      changes.push({
        id: `op_removed:${oldOp.method}:${oldOp.pathTemplate}`,
        kind: 'endpoint_removed',
        severity: 'breaking',
        method: oldOp.method,
        pathTemplate: oldOp.pathTemplate,
        summary: `Endpoint ${oldOp.method} ${oldOp.pathTemplate} was removed.`,
      });
      continue;
    }

    if (!oldOp.deprecated && newOp.deprecated) {
      changes.push({
        id: `op_deprecated:${newOp.method}:${newOp.pathTemplate}`,
        kind: 'endpoint_deprecated',
        severity: 'warning',
        method: newOp.method,
        pathTemplate: newOp.pathTemplate,
        summary: `Endpoint ${newOp.method} ${newOp.pathTemplate} was marked deprecated.`,
      });
    }

    // Auth changes
    if (!oldOp.securityRequired && newOp.securityRequired) {
      changes.push({
        id: `auth_added:${newOp.method}:${newOp.pathTemplate}`,
        kind: 'auth_added',
        severity: 'breaking',
        method: newOp.method,
        pathTemplate: newOp.pathTemplate,
        newValue: newOp.securitySchemes.join(', ') || 'required',
        summary: `Authentication became required on ${newOp.method} ${newOp.pathTemplate}.`,
      });
    } else if (oldOp.securityRequired && !newOp.securityRequired) {
      changes.push({
        id: `auth_removed:${newOp.method}:${newOp.pathTemplate}`,
        kind: 'auth_removed',
        severity: 'warning',
        method: newOp.method,
        pathTemplate: newOp.pathTemplate,
        oldValue: oldOp.securitySchemes.join(', ') || 'required',
        summary: `Authentication requirement was removed from ${newOp.method} ${newOp.pathTemplate}.`,
      });
    }

    // Parameters
    const pKey = (inLoc: string, name: string) => `${inLoc}:${inLoc === 'header' ? name.toLowerCase() : name}`;
    const oldParams = new Map(oldOp.parameters.map((p) => [pKey(p.in, p.name), p]));
    const newParams = new Map(newOp.parameters.map((p) => [pKey(p.in, p.name), p]));
    for (const [k, oldParam] of oldParams) {
      const newParam = newParams.get(k);
      if (!newParam) {
        changes.push({
          id: `param_removed:${newOp.method}:${newOp.pathTemplate}:${k}`,
          kind: 'param_removed',
          severity: 'breaking',
          method: newOp.method,
          pathTemplate: newOp.pathTemplate,
          paramLocation: oldParam.in,
          oldName: oldParam.name,
          summary: `${oldParam.in} parameter "${oldParam.name}" was removed.`,
        });
        continue;
      }
      if (oldParam.type !== newParam.type) {
        changes.push({
          id: `param_type:${newOp.method}:${newOp.pathTemplate}:${k}`,
          kind: 'param_type_changed',
          severity: 'breaking',
          method: newOp.method,
          pathTemplate: newOp.pathTemplate,
          paramLocation: newParam.in,
          fieldPath: newParam.name,
          oldValue: oldParam.type,
          newValue: newParam.type,
          summary: `${newParam.in} parameter "${newParam.name}" changed type from ${oldParam.type} to ${newParam.type}.`,
        });
      }
      if (oldParam.required !== newParam.required) {
        changes.push({
          id: `param_req:${newOp.method}:${newOp.pathTemplate}:${k}`,
          kind: 'param_required_changed',
          severity: newParam.required ? 'breaking' : 'non_breaking',
          method: newOp.method,
          pathTemplate: newOp.pathTemplate,
          paramLocation: newParam.in,
          fieldPath: newParam.name,
          oldValue: String(oldParam.required),
          newValue: String(newParam.required),
          summary: newParam.required
            ? `${newParam.in} parameter "${newParam.name}" became required.`
            : `${newParam.in} parameter "${newParam.name}" became optional.`,
        });
      }
    }
    for (const [k, newParam] of newParams) {
      if (oldParams.has(k)) continue;
      changes.push({
        id: `param_added:${newOp.method}:${newOp.pathTemplate}:${k}`,
        kind: 'param_added',
        severity: newParam.required ? 'breaking' : 'non_breaking',
        method: newOp.method,
        pathTemplate: newOp.pathTemplate,
        paramLocation: newParam.in,
        newName: newParam.name,
        summary: newParam.required
          ? `New required ${newParam.in} parameter "${newParam.name}" was added.`
          : `New optional ${newParam.in} parameter "${newParam.name}" was added.`,
      });
    }

    // Request body fields
    diffFieldSets('request', newOp.method, newOp.pathTemplate, oldOp.requestBodyFields, newOp.requestBodyFields, changes);

    // Responses & response fields
    const oldResps = new Map(oldOp.responses.map((r) => [r.status, r]));
    const newResps = new Map(newOp.responses.map((r) => [r.status, r]));
    for (const [status, oldResp] of oldResps) {
      const newResp = newResps.get(status);
      if (!newResp) {
        changes.push({
          id: `resp_removed:${newOp.method}:${newOp.pathTemplate}:${status}`,
          kind: 'response_status_removed',
          severity: /^2/.test(status) ? 'breaking' : 'warning',
          method: newOp.method,
          pathTemplate: newOp.pathTemplate,
          status,
          oldValue: status,
          summary: `Response status ${status} was removed from ${newOp.method} ${newOp.pathTemplate}.`,
        });
        continue;
      }
      diffFieldSets('response', newOp.method, newOp.pathTemplate, oldResp.fields, newResp.fields, changes, status);
    }
    for (const [status] of newResps) {
      if (oldResps.has(status)) continue;
      changes.push({
        id: `resp_added:${newOp.method}:${newOp.pathTemplate}:${status}`,
        kind: 'response_status_added',
        severity: 'non_breaking',
        method: newOp.method,
        pathTemplate: newOp.pathTemplate,
        status,
        newValue: status,
        summary: `Response status ${status} was added to ${newOp.method} ${newOp.pathTemplate}.`,
      });
    }
  }

  for (const [key, newOp] of newOps) {
    if (oldOps.has(key)) continue;
    changes.push({
      id: `op_added:${newOp.method}:${newOp.pathTemplate}`,
      kind: 'endpoint_added',
      severity: 'non_breaking',
      method: newOp.method,
      pathTemplate: newOp.pathTemplate,
      summary: `Endpoint ${newOp.method} ${newOp.pathTemplate} was added.`,
    });
  }

  changes.sort((a, b) => (
    SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]
    || a.pathTemplate.localeCompare(b.pathTemplate)
    || a.method.localeCompare(b.method)
    || a.id.localeCompare(b.id)
  ));

  return {
    fromVersion: from.version,
    toVersion: to.version,
    summary: {
      breaking: changes.filter((c) => c.severity === 'breaking').length,
      warning: changes.filter((c) => c.severity === 'warning').length,
      nonBreaking: changes.filter((c) => c.severity === 'non_breaking').length,
    },
    changes,
  };
}
