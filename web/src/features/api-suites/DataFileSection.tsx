import type { DataSet } from '@bhramastra/api-contracts';
import { dataFileToDataSet, previewDataSet } from '@bhramastra/api-core';
import { Button, Note } from '@bhramastra/ui';
import { useState } from 'react';
import { H3 } from '../../shared/layout';

/** `File.text()` is missing in some environments; FileReader works everywhere. */
function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'));
    reader.readAsText(file);
  });
}

/** The data file of a suite: upload a CSV or JSON file, check the first rows, and see which variables the columns make. */
export function DataFileSection({ data, onChange }: { data: DataSet | null; onChange: (data: DataSet | null) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    const format = file.name.toLowerCase().endsWith('.json') ? 'json' : 'csv';
    const result = dataFileToDataSet(format, await readText(file));
    if (!result.ok) return setError(result.message);
    setName(file.name);
    onChange(result.data);
  };

  const preview = data ? previewDataSet(data) : null;
  return (
    <section aria-labelledby="suite-data-title" className="flex flex-col gap-3">
      <h3 id="suite-data-title" className={H3}>Data file</h3>
      <p className="m-0 text-[13px] text-muted">
        Optional. The suite runs once for each row of a CSV or JSON file. A column named <code>city</code> is available as <code>{'{{data.city}}'}</code>.
        Keep secrets out of the file: use a secret reference.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-[13px] font-semibold">
          Upload a data file
          <input
            type="file"
            accept=".csv,.json,text/csv,application/json"
            className="mt-1 block text-[13px]"
            onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }}
          />
        </label>
        {data && <Button size="small" onClick={() => { onChange(null); setName(null); setError(null); }}>Remove data file</Button>}
      </div>
      {error && <Note tone="error" live="assertive">{error}</Note>}
      {data && preview && (
        <div className="flex flex-col gap-2">
          <p className="m-0 text-[13px]">
            {name ? `${name}: ` : ''}{data.rows.length} {data.rows.length === 1 ? 'row' : 'rows'}, {data.columns.length} {data.columns.length === 1 ? 'column' : 'columns'}.
            The suite runs {data.rows.length} {data.rows.length === 1 ? 'time' : 'times'}.
          </p>
          <div role="region" aria-label="Data file preview" tabIndex={0} className="overflow-x-auto rounded border border-line">
            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr>
                  {preview.columns.map((c) => (
                    <th key={c} scope="col" className="border-b border-line px-2 py-1 text-left font-semibold">
                      {c}
                      <span className="block font-mono text-[11px] font-normal text-muted">{`{{data.${c}}}`}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row, i) => (
                  <tr key={i}>{preview.columns.map((c) => <td key={c} className="border-b border-line px-2 py-1">{row[c]}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.more > 0 && <p className="m-0 text-[12px] text-muted">{preview.more} more {preview.more === 1 ? 'row' : 'rows'} not shown.</p>}
        </div>
      )}
    </section>
  );
}
