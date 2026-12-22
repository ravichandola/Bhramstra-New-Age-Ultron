// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { freshDb } from './db';

describe('SEC-02 enterprise SSO bindings and policy', () => {
  it('T03/T04 enforces provider/subject binding, blocks password under SSO-only and respects deprovisioning', async () => {
    const db = await freshDb();
    const owner = await db.addUser('Alpha Owner', 'owner@alpha.example');
    const asha = await db.addUser('Asha', 'asha@alpha.example');
    const domainOnly = await db.addUser('Stranger', 'stranger@alpha.example');
    const [alpha] = await db.as<{ id: string }>(owner, `select public.create_workspace('Alpha') as id`);
    const alphaId = alpha!.id;

    await db.pg.query(
      `insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'tester')`,
      [alphaId, asha.id],
    );

    // Enforcement without recovery verification fails the table constraint.
    await expect(
      db.pg.query(
        `insert into private.security_sso_configs (workspace_id, provider_id, allowed_callback_origins, state, sso_only, recovery_verified)
         values ($1, 'saml-alpha', array['https://app.alpha.example'], 'tested', true, false)`,
        [alphaId],
      ),
    ).rejects.toThrow();

    await db.pg.query(
      `insert into private.security_sso_configs (workspace_id, provider_id, allowed_callback_origins, state, sso_only, recovery_verified)
       values ($1, 'saml-alpha', array['https://app.alpha.example'], 'enforced', true, true)`,
      [alphaId],
    );
    await db.pg.query(
      `insert into private.security_sso_bindings (workspace_id, provider_id, subject, user_id, active)
       values ($1, 'saml-alpha', 'sub-asha-1', $2, true)`,
      [alphaId, asha.id],
    );

    // Bound active identity succeeds under SAML.
    const [ok] = await db.as<{ out: { allowed: boolean; reasonCode: string } }>(
      asha,
      `select public.security_sso_check_access($1, 'saml-alpha', 'sub-asha-1', 'saml') as out`,
      [alphaId],
    );
    expect(ok?.out).toMatchObject({ allowed: true, reasonCode: 'allowed' });

    // Password session rejected under SSO-only policy.
    const [pwDenied] = await db.as<{ out: { allowed: boolean; reasonCode: string } }>(
      asha,
      `select public.security_sso_check_access($1, 'saml-alpha', 'sub-asha-1', 'password') as out`,
      [alphaId],
    );
    expect(pwDenied?.out).toMatchObject({ allowed: false, reasonCode: 'sso_required' });

    // Unrelated provider denied.
    const [providerDenied] = await db.as<{ out: { allowed: boolean; reasonCode: string } }>(
      asha,
      `select public.security_sso_check_access($1, 'saml-beta', 'sub-asha-1', 'saml') as out`,
      [alphaId],
    );
    expect(providerDenied?.out).toMatchObject({ allowed: false, reasonCode: 'provider_mismatch' });

    // Matching email domain with no binding or membership denied.
    const [domainDenied] = await db.as<{ out: { allowed: boolean; reasonCode: string } }>(
      domainOnly,
      `select public.security_sso_check_access($1, 'saml-alpha', 'sub-stranger', 'saml') as out`,
      [alphaId],
    );
    expect(domainDenied?.out).toMatchObject({ allowed: false, reasonCode: 'binding_missing' });

    // Deprovisioning blocks subsequent access immediately.
    await db.pg.query(
      `update private.security_sso_bindings set active = false, deprovisioned_at = clock_timestamp() where workspace_id = $1 and user_id = $2`,
      [alphaId, asha.id],
    );
    const [revoked] = await db.as<{ out: { allowed: boolean; reasonCode: string } }>(
      asha,
      `select public.security_sso_check_access($1, 'saml-alpha', 'sub-asha-1', 'saml') as out`,
      [alphaId],
    );
    expect(revoked?.out).toMatchObject({ allowed: false, reasonCode: 'binding_missing' });
  }, 30_000);
});
