import { Button } from '@bhramastra/ui';
import { useState } from 'react';

interface CheckResponse {
  status: number;
  truncated: boolean;
}

type CheckKind = 'status' | 'header' | 'elapsed' | 'body';
type Verdict = 'Passed' | 'Failed' | 'Not checked';
type CheckResult = { verdict: Verdict; reason?: string };

const CHECKS: Record<CheckKind, { label: string; input: string; maxLength: number }> = {
  status: { label: 'Status equals', input: 'Expected status', maxLength: 3 },
  header: { label: 'Header exists', input: 'Header name', maxLength: 256 },
  elapsed: { label: 'Console elapsed at most', input: 'Maximum milliseconds', maxLength: 9 },
  body: { label: 'Body contains text', input: 'Text to find (case-sensitive)', maxLength: 1024 },
};

export function ResponseChecksPanel({ response, body, headerNames, elapsedMs }: {
  response: CheckResponse;
  body: string;
  headerNames: readonly string[];
  elapsedMs: number | null;
}) {
  const [kind, setKind] = useState<CheckKind>('status');
  const [expected, setExpected] = useState('200');
  const [checked, setChecked] = useState<{ response: CheckResponse; result: CheckResult } | null>(null);
  const result = checked?.response === response ? checked.result : null;

  const check = (): CheckResult => {
    switch (kind) {
      case 'status':
        if (!/^[1-5]\d\d$/.test(expected)) return { verdict: 'Not checked', reason: 'Enter a status between 100 and 599.' };
        return { verdict: response.status === Number(expected) ? 'Passed' : 'Failed' };
      case 'header': {
        const name = expected.trim().toLowerCase();
        if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(name)) return { verdict: 'Not checked', reason: 'Enter a valid header name.' };
        return { verdict: headerNames.some((header) => header.toLowerCase() === name) ? 'Passed' : 'Failed' };
      }
      case 'elapsed':
        if (!/^\d{1,9}$/.test(expected)) return { verdict: 'Not checked', reason: 'Enter a whole number of milliseconds.' };
        if (elapsedMs === null) return { verdict: 'Not checked', reason: 'Console elapsed time is unavailable.' };
        return { verdict: elapsedMs <= Number(expected) ? 'Passed' : 'Failed' };
      case 'body':
        if (!expected.trim()) return { verdict: 'Not checked', reason: 'Enter text to find.' };
        if (response.truncated) return { verdict: 'Not checked', reason: 'The response body was truncated.' };
        if (!body) return { verdict: 'Not checked', reason: 'The response has no body.' };
        return { verdict: body.includes(expected) ? 'Passed' : 'Failed' };
    }
  };

  return (
    <div role="region" aria-label="Response tests" className="wb-scroll min-h-0 flex-1 overflow-auto rounded-xl border border-wb-line bg-wb-obsidian p-4">
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
        event.preventDefault();
        setChecked({ response, result: check() });
      }}>
        <label className="flex flex-col gap-1 text-[12px] text-wb-muted">
          Response check
          <select
            value={kind}
            onChange={(event) => {
              const next = event.target.value as CheckKind;
              setKind(next);
              setExpected(next === 'status' ? '200' : '');
              setChecked(null);
            }}
            className="rounded-lg border border-wb-line bg-wb-panel px-2 py-1.5 text-wb-text"
          >
            {Object.entries(CHECKS).map(([value, checkKind]) => <option key={value} value={value}>{checkKind.label}</option>)}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-[12px] text-wb-muted">
          {CHECKS[kind].input}
          <input
            type="text"
            inputMode={kind === 'status' || kind === 'elapsed' ? 'numeric' : undefined}
            autoComplete="off"
            maxLength={CHECKS[kind].maxLength}
            value={expected}
            onChange={(event) => {
              setExpected(event.target.value);
              setChecked(null);
            }}
            className="min-w-0 rounded-lg border border-wb-line bg-wb-panel px-2 py-1.5 font-mono text-wb-text"
          />
        </label>
        <Button type="submit" size="small">Check response</Button>
      </form>
      <div role="status" className="mt-3 text-[12px] text-wb-text">
        {result && <><strong>{result.verdict}</strong>{result.reason && <>. {result.reason}</>}</>}
      </div>
    </div>
  );
}
