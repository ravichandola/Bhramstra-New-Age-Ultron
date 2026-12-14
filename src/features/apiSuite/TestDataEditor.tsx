import { Button } from '@bhramastra/ui';
import { useState } from 'react';
import { rebaseBodies } from '../../apiRun/suite';
import type { ApiSuite, ApiSuiteItem } from '../../apiRun/types';
import { field } from '../repository/ui';

function BodyRow({ suite, item, onSuite }: { suite: ApiSuite; item: ApiSuiteItem; onSuite(next: ApiSuite): void }) {
  const [text, setText] = useState(() => JSON.stringify(item.body, null, 2));
  const [note, setNote] = useState('');
  const save = () => {
    try {
      onSuite(rebaseBodies(suite, item.operationKey, JSON.parse(text)));
      setNote('Saved. Every case of this operation now builds on it.');
    } catch {
      setNote('That is not valid JSON.');
    }
  };
  return (
    <details>
      <summary className="flex min-h-[36px] cursor-pointer items-center text-[12.5px] text-text">{item.method} {item.path}</summary>
      <div className="flex flex-col gap-1.5">
        <textarea className={`${field} font-mono !text-[11.5px]`} rows={8} aria-label={`Body for ${item.method} ${item.path}`} value={text} onChange={(e) => setText(e.target.value)} />
        <Button size="small" data-testid="api-body-save" onClick={save}>Use this body</Button>
        {note && <p role="status" className="m-0 text-[11.5px] text-muted">{note}</p>}
      </div>
    </details>
  );
}

/** The valid request of each operation, for the tester to make real once. */
export function TestDataEditor({ suite, onSuite }: { suite: ApiSuite; onSuite(next: ApiSuite): void }) {
  const bodies = suite.items.filter((i) => i.kind === 'happy' && i.body !== undefined);
  if (!bodies.length) return null;
  return (
    <details className="text-[12.5px]" data-testid="api-test-data">
      <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold text-text">Test data ({bodies.length} request bodies)</summary>
      <p className="m-0 mb-1 text-[11.5px] text-muted">{'Make each one a request your API accepts. {{$run}} is new in every run. Do not put passwords here.'}</p>
      {bodies.map((item) => <BodyRow key={item.id} suite={suite} item={item} onSuite={onSuite} />)}
    </details>
  );
}
