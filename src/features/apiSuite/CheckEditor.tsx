import { Button } from '@bhramastra/ui';
import { useState } from 'react';
import type { ApiExpect } from '../../apiRun/types';
import { field } from '../repository/ui';

const toLines = (expect: ApiExpect): string => (expect.fields ?? []).map((f) => (f.equals === undefined ? f.path : `${f.path} = ${String(f.equals)}`)).join('\n');

const fromLines = (text: string): ApiExpect['fields'] =>
  text.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const at = line.indexOf('=');
    return at < 0 ? { path: line } : { path: line.slice(0, at).trim(), equals: line.slice(at + 1).trim() };
  });

/** The validation checks of one case. */
export function CheckEditor({ expect, onSave }: { expect: ApiExpect; onSave(next: ApiExpect): void }) {
  const [status, setStatus] = useState(expect.status ?? '');
  const [maxMs, setMaxMs] = useState(expect.maxMs ? String(expect.maxMs) : '');
  const [fields, setFields] = useState(toLines(expect));
  const save = () => {
    const { status: _s, maxMs: _m, fields: _f, ...rest } = expect;
    const lines = fromLines(fields)!;
    onSave({
      ...rest,
      ...(/^\d(\d\d|XX)$/i.test(status.trim()) ? { status: status.trim().toUpperCase() } : {}),
      ...(Number(maxMs) > 0 ? { maxMs: Number(maxMs) } : {}),
      ...(lines.length ? { fields: lines } : {}),
    });
  };
  return (
    <div className="flex flex-col gap-2 text-[12px] text-muted" data-testid="api-check-editor">
      <div className="grid grid-cols-2 gap-2">
        <label>Expected status<input className={field} placeholder="200 or 2XX" value={status} onChange={(e) => setStatus(e.target.value)} /></label>
        <label>Max time (ms)<input className={field} inputMode="numeric" value={maxMs} onChange={(e) => setMaxMs(e.target.value)} /></label>
      </div>
      <label>
        Response fields, one per line
        <textarea className={`${field} font-mono`} rows={3} placeholder={'data.id\nstatus = paid'} value={fields} onChange={(e) => setFields(e.target.value)} />
      </label>
      <Button size="small" data-testid="api-check-save" onClick={save}>Save checks</Button>
    </div>
  );
}
