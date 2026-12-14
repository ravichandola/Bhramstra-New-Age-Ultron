/** The two calls the UI needs: read a file, and build cases for the chosen operations. See docs/api-import.md. */
import { parseDocumentText } from './document';
import { generateScenarios } from './generate/generator';
import { RULES_BY_DEPTH, type Depth } from './generate/rules';
import { IMPORTERS } from './importers/registry';
import type { ApiSpecImporter } from './importers/types';
import { toTestCase, type GeneratedCase } from './toTestCase';
import { ApiImportError, type ApiInventory } from './types';

export function importApiText(text: string, importers: readonly ApiSpecImporter[] = IMPORTERS): ApiInventory {
  const document = parseDocumentText(text);
  const importer = importers.find((i) => i.accepts(document));
  if (!importer) throw new ApiImportError('This is not a Postman collection, Swagger 2.0 or OpenAPI 3.x file.');
  return importer.read(document);
}

export function generateCases(inventory: ApiInventory, operationKeys: ReadonlySet<string>, now = Date.now(), depth: Depth = 'normal'): GeneratedCase[] {
  return inventory.operations
    .filter((operation) => operationKeys.has(operation.key))
    .flatMap((operation) => generateScenarios(operation, RULES_BY_DEPTH[depth]).map((scenario) => toTestCase(inventory, operation, scenario, now)));
}

export type { GeneratedCase } from './toTestCase';
export type { Depth } from './generate/rules';
export type { ApiInventory, ApiOperation, ImportIssue } from './types';
export { requiredValues } from './requiredValues';
export { isApiCase } from './toTestCase';
export { ApiImportError } from './types';
