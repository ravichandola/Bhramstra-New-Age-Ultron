import { useEffect, useState } from 'react';
import { useServices } from '../../application/services';
import type { RunReport } from '../../domain/reports';
import { buildRunHtml } from '../../shared-kernel/runReports';
import { screenshotsOf } from './download';

/** The report as it is downloaded, shown on the page. It appears at once; failure pictures follow. */
export function RunDocument({ data }: { data: RunReport }) {
  const { reports } = useServices();
  const [screenshots, setScreenshots] = useState<Record<string, string>>({});

  useEffect(() => {
    let current = true;
    void screenshotsOf(data, reports).then((found) => {
      if (current && Object.keys(found).length) setScreenshots(found);
    });
    return () => {
      current = false;
    };
  }, [data, reports]);

  return (
    <iframe
      title={`Report of ${data.suiteName}`}
      data-testid="run-document"
      // Nothing in the report may run.
      sandbox=""
      srcDoc={buildRunHtml({ run: data.run, suiteName: data.suiteName, screenshots })}
      className="h-[75vh] w-full rounded-[var(--radius-card)] border border-line"
    />
  );
}
