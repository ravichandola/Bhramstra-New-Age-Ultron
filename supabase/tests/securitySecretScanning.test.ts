// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { freshDb } from './db';

const SYNTHETIC_KEY = 'sk_test_000000000000synthetic77';
const SYNTHETIC_BEARER = 'Bearer synthetic-bearer-token-value-99999';

async function setup() {
  const db = await freshDb();
  const alphaOwner = await db.addUser('Alpha Owner', 'owner@alpha.test');
  const betaOwner = await db.addUser('Beta Owner', 'owner@beta.test');
  const [alpha] = await db.as<{ id: string }>(alphaOwner, `select public.create_workspace('Alpha') as id`);
  const [beta] = await db.as<{ id: string }>(betaOwner, `select public.create_workspace('Beta') as id`);
  await db.pg.query(`update public.workspace_settings set api_workbench = true where workspace_id in ($1, $2)`, [
    alpha!.id,
    beta!.id,
  ]);
  return { db, alphaOwner, betaOwner, alphaId: alpha!.id, betaId: beta!.id };
}

describe('SEC-09 server-side secret scanning', () => {
  it('T17/T18 blocks direct server saves containing synthetic secrets without echoing values', async () => {
    const { db, alphaOwner, alphaId } = await setup();
    const badContent = {
      format: 1,
      definition: {
        method: 'GET',
        url: 'https://api.fixture.test/orders',
        headers: [{ key: 'Authorization', value: SYNTHETIC_BEARER }],
        query: [],
        auth: { type: 'none' },
        body: { kind: 'none' },
      },
      variables: [{ key: 'PAYMENT_STAGING', value: SYNTHETIC_KEY }],
    };

    const [folder] = await db.as<{ out: { id: string } }>(
      alphaOwner,
      `select public.api_create_folder($1, null, 'Orders') as out`,
      [alphaId],
    );
    const folderId = folder!.out.id;
    let errorMessage = '';
    try {
      await db.as(alphaOwner, `select public.api_create_request($1, $2, 'Get order', $3::jsonb)`, [
        alphaId,
        folderId,
        JSON.stringify(badContent),
      ]);
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    }
    expect(errorMessage).toContain('secret_detected:');
    expect(errorMessage).not.toContain(SYNTHETIC_KEY);
    expect(errorMessage).not.toContain('synthetic-bearer-token');

    const safeContent = {
      format: 1,
      definition: {
        method: 'GET',
        url: 'https://api.fixture.test/orders',
        headers: [{ key: 'Authorization', value: 'Bearer {{secret.PAYMENT_STAGING}}' }],
        query: [],
        auth: { type: 'none' },
        body: { kind: 'none' },
      },
      variables: [{ key: 'PAYMENT_STAGING', value: '{{secret.PAYMENT_STAGING}}' }],
    };
    const [created] = await db.as<{ out: { id: string } }>(
      alphaOwner,
      `select public.api_create_request($1, $2, 'Get order', $3::jsonb) as out`,
      [alphaId, folderId, JSON.stringify(safeContent)],
    );
    expect(created?.out.id).toBeTruthy();
  }, 30_000);

  it('T18 records safe findings metadata only and isolates tenants', async () => {
    const { db, alphaOwner, betaOwner, alphaId, betaId } = await setup();
    const [scan] = await db.as<{ out: { allowed: boolean; reasonCode: string; findings: unknown[] } }>(
      alphaOwner,
      `select public.security_scan_check($1, 'import', $2::jsonb) as out`,
      [alphaId, JSON.stringify({ token: SYNTHETIC_KEY })],
    );
    expect(scan?.out.allowed).toBe(false);
    expect(scan?.out.reasonCode).toBe('secret_detected');
    expect(JSON.stringify(scan?.out)).not.toContain(SYNTHETIC_KEY);

    const [alphaList] = await db.as<{ rows: Array<{ location: string; findingClass: string }> }>(
      alphaOwner,
      `select public.security_secret_findings_list($1) as rows`,
      [alphaId],
    );
    expect(alphaList?.rows.length).toBe(1);
    expect(alphaList?.rows[0]?.findingClass).toBe('vendor_api_key');
    expect(JSON.stringify(alphaList?.rows)).not.toContain(SYNTHETIC_KEY);

    const [betaList] = await db.as<{ rows: unknown[] }>(
      betaOwner,
      `select public.security_secret_findings_list($1) as rows`,
      [betaId],
    );
    expect(betaList?.rows).toEqual([]);

    await expect(
      db.as(betaOwner, `select public.security_secret_findings_list($1)`, [alphaId]),
    ).rejects.toThrow();
  }, 30_000);
});
