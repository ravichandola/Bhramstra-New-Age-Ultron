import {
  PACK_MANIFEST_VERSION,
  packEnvironmentFileSchema,
  packManifestSchema,
  packRequestFileSchema,
  packSuiteFileSchema,
  type DataSet,
  type PackEnvironmentFile,
  type PackManifest,
  type PackRequestFile,
  type PackSuiteFile,
} from '@bhramastra/api-contracts';
import { canonicalJson, toCsv } from './canonical.ts';

export interface PackSuiteInput extends Omit<PackSuiteFile, 'dataFile'> {
  data: DataSet | null;
}

export interface PackInput {
  name: string;
  requests: readonly PackRequestFile[];
  suites: readonly PackSuiteInput[];
  environments: readonly PackEnvironmentFile[];
}

/** Pack files by path inside the `bhramastra-api/` folder. */
export type PackFiles = Record<string, string>;

const byId = <T extends { id: string }>(items: readonly T[]) => [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/**
 * Turns workspace content into pack files. File names come from ids, order from ids, keys are sorted: writing the same
 * content twice gives the same bytes. Throws when a part does not match its schema (a bug in the caller).
 */
export function writePack(input: PackInput): PackFiles {
  const files: PackFiles = {};
  const manifest: PackManifest = { manifestVersion: PACK_MANIFEST_VERSION, name: input.name, requests: [], suites: [], environments: [] };

  for (const request of byId(input.requests)) {
    const file = `requests/${request.id}.json`;
    files[file] = canonicalJson(packRequestFileSchema.parse(request));
    manifest.requests.push({ id: request.id, name: request.name, revision: request.revision, file });
  }
  for (const suite of byId(input.suites)) {
    const file = `suites/${suite.id}.json`;
    const { data, ...rest } = suite;
    const dataFile = data ? `data/${suite.id}.csv` : null;
    if (data && dataFile) files[dataFile] = toCsv(data.columns, data.rows);
    files[file] = canonicalJson(packSuiteFileSchema.parse({ ...rest, dataFile }));
    manifest.suites.push({ id: suite.id, name: suite.name, revision: suite.revision, approvedRevision: suite.approvedRevision, file });
  }
  for (const environment of byId(input.environments)) {
    const file = `environments/${environment.id}.json`;
    files[file] = canonicalJson(packEnvironmentFileSchema.parse(environment));
    manifest.environments.push({ id: environment.id, name: environment.name, revision: environment.revision, file });
  }
  files['pack.json'] = canonicalJson(packManifestSchema.parse(manifest));
  return files;
}
