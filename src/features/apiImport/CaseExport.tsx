import { buildTestCaseMarkdown } from '../../testcase/export';
import type { TestCase } from '../../testcase/types';
import { ReportDownload } from '../export/ReportDownload';

/** The chosen cases as files, without saving them. */
export function CaseExport({ cases }: { cases: readonly TestCase[] }) {
  if (!cases.length) return null;
  return (
    <details className="text-[12.5px]">
      <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold text-accent-text">Export {cases.length} chosen cases</summary>
      <ReportDownload
        filenameBase="api-test-cases"
        formats={[
          // The status line says "draft": these have not been reviewed yet.
          { extension: 'md', label: 'Markdown (.md)', mimeType: 'text/markdown;charset=utf-8', serialize: () => cases.map((tc) => `${buildTestCaseMarkdown(tc)}\n`).join('\n') },
          { extension: 'json', label: 'JSON (.json)', mimeType: 'application/json;charset=utf-8', serialize: () => JSON.stringify(cases, null, 2) },
        ]}
      />
    </details>
  );
}
