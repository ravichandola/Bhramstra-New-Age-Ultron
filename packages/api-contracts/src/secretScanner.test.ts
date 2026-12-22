import { describe, expect, it } from 'vitest';
import { scanPayloadForSecrets, suggestVaultReference } from './secretScanner.ts';

// Synthetic test markers only — never real credentials.
const SYNTHETIC_VENDOR_KEY = 'sk_test_000000000000synthetic99';
const SYNTHETIC_BEARER = 'Bearer synthetic-bearer-token-value-12345';
const SYNTHETIC_JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzeW50aGV0aWMifQ.syntheticSig';
const SYNTHETIC_URL_CREDS = 'https://fixtureUser:syntheticPass99@api.fixture.test/orders';

describe('universal secret scanner (SEC-09)', () => {
  it('T17 blocks high-confidence synthetic credentials and allows safe vault placeholders', () => {
    const blocked = scanPayloadForSecrets({
      definition: {
        url: 'https://api.fixture.test/orders',
        headers: [{ key: 'Authorization', value: SYNTHETIC_BEARER }],
      },
      variables: [{ key: 'PAYMENT_STAGING', value: SYNTHETIC_VENDOR_KEY }],
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.blockedCount).toBe(2);
    expect(blocked.findings.map((f) => f.findingClass)).toEqual(
      expect.arrayContaining(['authorization_header', 'vendor_api_key']),
    );

    const safe = scanPayloadForSecrets({
      definition: {
        url: 'https://api.fixture.test/orders',
        headers: [{ key: 'Authorization', value: 'Bearer {{secret.PAYMENT_STAGING}}' }],
      },
      variables: [{ key: 'PAYMENT_STAGING', value: '{{secret.PAYMENT_STAGING}}' }],
    });
    expect(safe.allowed).toBe(true);
    expect(safe.blockedCount).toBe(0);
    expect(safe.findings).toEqual([]);
  });

  it('T18 reports field locations and classes without exposing any raw match', () => {
    const result = scanPayloadForSecrets(
      {
        postman: { token: SYNTHETIC_JWT },
        url: SYNTHETIC_URL_CREDS,
        script: `const k = "${SYNTHETIC_VENDOR_KEY}";`,
      },
      { source: 'export.json' },
    );
    expect(result.allowed).toBe(false);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(SYNTHETIC_JWT);
    expect(serialized).not.toContain('syntheticPass99');
    expect(serialized).not.toContain('fixtureUser');
    expect(serialized).not.toContain(SYNTHETIC_VENDOR_KEY);
    expect(result.findings.map((f) => f.location)).toEqual(
      expect.arrayContaining(['export.json.postman.token', 'export.json.url', 'export.json.script']),
    );
  });

  it('scans raw cURL, malformed JSON, and flags uncertain credential assignments as warnings', () => {
    const curl = `curl -H "Authorization: ${SYNTHETIC_BEARER}" https://api.fixture.test`;
    const curlResult = scanPayloadForSecrets(curl, { source: 'snippet.sh' });
    expect(curlResult.allowed).toBe(false);
    expect(curlResult.findings[0]?.location).toBe('snippet.sh:L1');
    expect(JSON.stringify(curlResult)).not.toContain('synthetic-bearer-token');

    const uncertain = scanPayloadForSecrets({ api_password: 'fixture-non-pattern-entry' });
    expect(uncertain.allowed).toBe(true);
    expect(uncertain.warningCount).toBe(1);
    expect(uncertain.findings[0]?.action).toBe('warn');
    expect(JSON.stringify(uncertain)).not.toContain('fixture-non-pattern-entry');
  });

  it('honors narrowly scoped synthetic exceptions only until expiry', () => {
    const now = Date.parse('2026-12-22T12:00:00Z');
    const payload = { definition: { headers: [{ key: 'Authorization', value: SYNTHETIC_BEARER }] } };
    const active = scanPayloadForSecrets(payload, {
      exceptions: [
        {
          location: 'definition.headers[0].Authorization',
          findingClass: 'authorization_header',
          expiresAt: '2026-12-23T00:00:00Z',
        },
      ],
      now: () => now,
    });
    expect(active.allowed).toBe(true);
    expect(active.findings[0]?.action).toBe('excepted');

    const expired = scanPayloadForSecrets(payload, {
      exceptions: [
        {
          location: 'definition.headers[0].Authorization',
          findingClass: 'authorization_header',
          expiresAt: '2026-12-22T11:00:00Z',
        },
      ],
      now: () => now,
    });
    expect(expired.allowed).toBe(false);
    expect(expired.findings[0]?.action).toBe('block');
  });

  it('suggests safe vault reference placeholders', () => {
    expect(suggestVaultReference('definition.headers[0].Authorization')).toBe('{{secret.AUTHORIZATION}}');
    expect(suggestVaultReference('variables[0].payment-key')).toBe('{{secret.PAYMENT_KEY}}');
  });
});
