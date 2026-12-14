import { Button } from '@bhramastra/ui';
import { Upload } from 'lucide-react';
import { useState } from 'react';
import type { ApiSuite } from '../../apiRun/types';
import { shareSuite } from '../../backend/apiSuiteSync';
import { useSyncStore } from '../../store/useSyncStore';
import { ReportDownload } from '../export/ReportDownload';
import { workflowYaml } from './ciExport';

/** Give the suite to the team, or run it on a schedule. Neither includes a secret. */
export function ShareActions({ suite }: { suite: ApiSuite }) {
  const target = useSyncStore((s) => s.target);
  const [note, setNote] = useState('');
  const share = async () => {
    setNote('Sharing…');
    setNote(await shareSuite(suite));
  };
  return (
    <details className="text-[12.5px]" data-testid="api-share">
      <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold text-text">Share and schedule</summary>
      <div className="flex flex-col gap-2">
        {target && (
          <Button size="small" data-testid="api-share-team" onClick={() => void share()}>
            <Upload size={13} aria-hidden="true" /> Share with {target.workspaceName}
          </Button>
        )}
        {note && <p role="status" className="m-0 text-muted">{note}</p>}
        <p className="m-0 text-muted">To run it every night, commit both files and add the secrets in your CI.</p>
        <ReportDownload
          filenameBase="bhramastra-api"
          formats={[
            { extension: 'suite.json', label: 'Suite (.json)', mimeType: 'application/json;charset=utf-8', serialize: () => JSON.stringify(suite, null, 2) },
            { extension: 'yml', label: 'GitHub Actions (.yml)', mimeType: 'text/yaml;charset=utf-8', serialize: () => workflowYaml(suite, 'bhramastra-api.suite.json') },
          ]}
        />
      </div>
    </details>
  );
}
