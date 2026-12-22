// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  convertSpecFormat,
  parseAndValidateSpec,
  parseSpecWithHash,
  serializeSnapshot,
  STARTER_LOGIN_SPEC_YAML,
} from './specHub';

describe('specHub domain helpers', () => {
  it('parses and validates the starter /api/login blueprint', async () => {
    const result = await parseSpecWithHash(STARTER_LOGIN_SPEC_YAML);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.format).toBe('yaml');
    expect(result.validation.valid).toBe(true);
    expect(result.snapshot.operations[0]?.pathTemplate).toBe('/api/login');
    expect(result.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('converts between YAML and JSON cleanly', () => {
    const asJson = convertSpecFormat(STARTER_LOGIN_SPEC_YAML, 'json');
    expect(asJson.ok).toBe(true);
    if (!asJson.ok) return;
    expect(JSON.parse(asJson.text).openapi).toBe('3.0.3');

    const backToYaml = convertSpecFormat(asJson.text, 'yaml');
    expect(backToYaml.ok).toBe(true);
    if (!backToYaml.ok) return;
    const parsed = parseAndValidateSpec(backToYaml.text);
    expect(parsed.ok).toBe(true);
  });

  it('serializes a normalized snapshot back into valid OpenAPI source', () => {
    const parsed = parseAndValidateSpec(STARTER_LOGIN_SPEC_YAML);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const yamlOut = serializeSnapshot(parsed.snapshot, 'yaml');
    const reparsed = parseAndValidateSpec(yamlOut);
    expect(reparsed.ok).toBe(true);
    if (!reparsed.ok) return;
    expect(reparsed.validation.valid).toBe(true);
  });
});
