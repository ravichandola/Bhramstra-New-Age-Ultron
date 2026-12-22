import {
  packEnvironmentFileSchema,
  packManifestSchema,
  packManifestVersionStatus,
  packRequestFileSchema,
  packSuiteFileSchema,
  type DataSet,
  type PackEnvironmentFile,
  type PackManifest,
  type PackRequestFile,
  type PackSuiteFile,
} from '@bhramastra/api-contracts';
import { dataFileToDataSet } from '../suites/data.ts';
import type { PackFiles } from './writePack.ts';

export interface LoadedPack {
  manifest: PackManifest;
  requests: Map<string, PackRequestFile>;
  suites: Map<string, PackSuiteFile & { data: DataSet | null }>;
  environments: Map<string, PackEnvironmentFile>;
}

export type ReadPackResult = { ok: true; pack: LoadedPack } | { ok: false; errors: string[] };

function parseJson(files: PackFiles, path: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const text = files[path];
  if (text === undefined) return { ok: false, error: `${path}: the file is listed in pack.json but is missing.` };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, error: `${path}: this is not valid JSON.` };
  }
}

/** Reads and validates a pack. Messages name the file and never repeat a value from it. */
export function readPack(files: PackFiles): ReadPackResult {
  const manifestJson = parseJson(files, 'pack.json');
  if (!manifestJson.ok) return { ok: false, errors: [manifestJson.error.replace(' the file is listed in pack.json but is', ' the file is')] };
  const version = (manifestJson.value as { manifestVersion?: unknown } | null)?.manifestVersion;
  const status = packManifestVersionStatus(version);
  if (status === 'newer') return { ok: false, errors: ['pack.json: this pack was written by a newer Bhramastra. Update the CLI to read it.'] };
  if (status === 'invalid') return { ok: false, errors: ['pack.json: manifestVersion is missing or not a supported number.'] };
  const manifest = packManifestSchema.safeParse(manifestJson.value);
  if (!manifest.success) return { ok: false, errors: [`pack.json: ${manifest.error.issues[0]?.message ?? 'invalid'} (at ${manifest.error.issues[0]?.path.join('.') ?? ''}).`] };

  const errors: string[] = [];
  const pack: LoadedPack = { manifest: manifest.data, requests: new Map(), suites: new Map(), environments: new Map() };

  const load = <T extends { id: string }>(
    entries: readonly { id: string; file: string }[],
    schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: { message: string; path: PropertyKey[] }[] } } },
    into: (value: T) => void,
  ) => {
    for (const entry of entries) {
      const json = parseJson(files, entry.file);
      if (!json.ok) { errors.push(json.error); continue; }
      const parsed = schema.safeParse(json.value);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        errors.push(`${entry.file}: ${issue?.message ?? 'invalid'} (at ${issue?.path.join('.') ?? ''}).`);
        continue;
      }
      if (parsed.data.id !== entry.id) { errors.push(`${entry.file}: the id does not match pack.json.`); continue; }
      into(parsed.data);
    }
  };
  load(manifest.data.requests, packRequestFileSchema, (r) => pack.requests.set(r.id, r));
  load(manifest.data.environments, packEnvironmentFileSchema, (e) => pack.environments.set(e.id, e));
  load(manifest.data.suites, packSuiteFileSchema, (s) => {
    let data: DataSet | null = null;
    if (s.dataFile) {
      const text = files[s.dataFile];
      if (text === undefined) { errors.push(`${s.dataFile}: the data file is missing.`); return; }
      const result = dataFileToDataSet('csv', text);
      if (!result.ok) { errors.push(`${s.dataFile}: ${result.message}`); return; }
      data = result.data;
    }
    pack.suites.set(s.id, { ...s, data });
  });
  for (const suite of pack.suites.values()) {
    for (const step of suite.steps) {
      if (!pack.requests.has(step.requestId)) errors.push(`suites/${suite.id}.json: step "${step.id}" uses a request that is not in the pack.`);
    }
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, pack };
}
