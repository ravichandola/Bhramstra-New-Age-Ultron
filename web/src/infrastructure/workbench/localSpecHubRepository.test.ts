import { beforeEach, describe, expect, it } from 'vitest';
import { parseSpecWithHash, STARTER_LOGIN_SPEC_YAML } from '../../domain/specHub';
import { createLocalSpecHubRepository } from './localSpecHubRepository';

describe('localSpecHubRepository', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('creates, lists, versions, renames, and deletes workspace-scoped specs', async () => {
    const repo = createLocalSpecHubRepository();
    const parsed = await parseSpecWithHash(STARTER_LOGIN_SPEC_YAML);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const created = await repo.create('ws-1', {
      title: 'Auth Service',
      source: STARTER_LOGIN_SPEC_YAML,
      format: parsed.format,
      note: 'Initial blueprint',
      snapshot: parsed.snapshot,
      validation: parsed.validation,
      contentHash: parsed.contentHash,
      createdByName: 'Ravi',
    });

    expect(created.revisions).toHaveLength(1);
    expect(await repo.list('ws-2')).toEqual([]);
    expect((await repo.list('ws-1')).map((s) => s.title)).toEqual(['Auth Service']);

    // Deduplicates identical source + note
    const unchanged = await repo.saveRevision('ws-1', created.id, {
      source: STARTER_LOGIN_SPEC_YAML,
      format: parsed.format,
      note: 'Initial blueprint',
      snapshot: parsed.snapshot,
      validation: parsed.validation,
      contentHash: parsed.contentHash,
    });
    expect(unchanged.revisions).toHaveLength(1);

    // Saves revision 2 when source changes
    const updatedSource = STARTER_LOGIN_SPEC_YAML.replaceAll('userId', 'customerId').replace('1.0.0', '1.1.0');
    const parsedV2 = await parseSpecWithHash(updatedSource);
    expect(parsedV2.ok).toBe(true);
    if (!parsedV2.ok) return;

    const v2Doc = await repo.saveRevision('ws-1', created.id, {
      source: updatedSource,
      format: parsedV2.format,
      note: 'Renamed userId to customerId',
      snapshot: parsedV2.snapshot,
      validation: parsedV2.validation,
      contentHash: parsedV2.contentHash,
    });
    expect(v2Doc.revisions).toHaveLength(2);
    expect(v2Doc.revisions[1]?.revision).toBe(2);

    await repo.rename('ws-1', created.id, 'Identity API');
    expect((await repo.get('ws-1', created.id))?.title).toBe('Identity API');

    await repo.remove('ws-1', created.id);
    expect(await repo.list('ws-1')).toEqual([]);
  });
});
