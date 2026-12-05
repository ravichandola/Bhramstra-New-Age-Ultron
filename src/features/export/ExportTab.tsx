import { Download, FileCode2, FileJson, FileSpreadsheet, FileText, Info } from 'lucide-react';
import { useState } from 'react';
import {
  buildPlaywrightSpec,
  buildSessionCsv,
  buildSessionJson,
  buildTestStepsMarkdown,
  downloadFile,
} from '../../services/exportService';
import { useSessionStore } from '../../store/useSessionStore';
import { ExportPreview } from './ExportPreview';
import { ExportSummary } from './ExportSummary';

export function ExportTab() {
  const session = useSessionStore((state) => state.session);
  const actions = useSessionStore((state) => state.actions);
  const checkpoints = useSessionStore((state) => state.checkpoints);
  const activeDurationMs = useSessionStore((state) => state.activeDurationMs);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ title: string; content: string } | null>(null);

  const hasData =
    Boolean(session) && (actions.length > 0 || checkpoints.length > 0);

  const runExport = async (
    ext: 'spec.ts' | 'json' | 'csv' | 'md',
    content: string,
    mimeType: string
  ) => {
    if (!session || !hasData) return;
    const filename = `bhramastra-session-${session.id.slice(0, 8)}.${ext}`;
    await downloadFile(filename, content, mimeType);
    setPreview({ title: filename, content });
    setStatusMessage(`Exported ${filename}`);
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="m-0 text-[18px] font-bold tracking-tight text-text">
          Export
        </h1>
        <p className="mt-0.5 text-[12.5px] text-muted">
          Download Playwright script, JSON, or CSV for this session.
        </p>
      </div>

      {!hasData ? (
        <div
          data-testid="export-empty-notice"
          className="theme-surface flex items-start gap-2.5 rounded-[var(--radius-card)] border border-line bg-card p-4 text-[13px] text-muted"
        >
          <Info size={18} className="mt-0.5 shrink-0 text-accent-text" aria-hidden="true" />
          <div>
            <p className="m-0 font-semibold text-text">No exportable data yet</p>
            <p className="mt-1 mb-0 text-[12.5px]">
              Record a session with at least one action or checkpoint before exporting Playwright, JSON, or CSV.
            </p>
          </div>
        </div>
      ) : (
        session && (
          <ExportSummary
            session={session}
            actionsCount={actions.length}
            checkpointsCount={checkpoints.length}
            activeDurationMs={activeDurationMs}
          />
        )
      )}

      <div className="flex flex-col gap-2.5">
        <button
          type="button"
          disabled={!hasData || !session}
          data-testid="export-playwright-btn"
          onClick={() =>
            session &&
            void runExport(
              'spec.ts',
              buildPlaywrightSpec(session, actions, checkpoints),
              'text/typescript;charset=utf-8'
            )
          }
          className="theme-surface inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[var(--radius-btn)] bg-accent px-4 text-[13.5px] font-semibold text-accent-ink hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <FileCode2 size={16} aria-hidden="true" />
          <span>Export Playwright (.spec.ts)</span>
        </button>

        <button
          type="button"
          disabled={!hasData || !session}
          data-testid="export-steps-btn"
          onClick={() =>
            session &&
            void runExport(
              'md',
              buildTestStepsMarkdown(session, actions, checkpoints),
              'text/markdown;charset=utf-8'
            )
          }
          className="theme-surface inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[var(--radius-btn)] border border-line bg-card px-4 text-[13.5px] font-semibold text-text hover:border-accent disabled:cursor-not-allowed disabled:opacity-45"
        >
          <FileText size={16} aria-hidden="true" />
          <span>Export Test Steps (.md)</span>
        </button>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={!hasData || !session}
            data-testid="export-json-btn"
            onClick={() =>
              session &&
              void runExport(
                'json',
                buildSessionJson(session, actions, checkpoints),
                'application/json'
              )
            }
            className="theme-surface inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[var(--radius-btn)] border border-line bg-card px-3 text-[13px] font-semibold text-text hover:border-accent disabled:cursor-not-allowed disabled:opacity-45"
          >
            <FileJson size={15} aria-hidden="true" />
            <span>Export JSON</span>
          </button>

          <button
            type="button"
            disabled={!hasData || !session}
            data-testid="export-csv-btn"
            onClick={() =>
              session &&
              void runExport(
                'csv',
                buildSessionCsv(session, actions, checkpoints),
                'text/csv;charset=utf-8'
              )
            }
            className="theme-surface inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[var(--radius-btn)] border border-line bg-card px-3 text-[13px] font-semibold text-text hover:border-accent disabled:cursor-not-allowed disabled:opacity-45"
          >
            <FileSpreadsheet size={15} aria-hidden="true" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {statusMessage && (
        <div
          role="status"
          aria-live="polite"
          data-testid="export-status"
          className="flex items-center gap-2 rounded-[var(--radius-btn)] border border-success/30 bg-success/10 px-3 py-2 text-[12.5px] text-success"
        >
          <Download size={14} aria-hidden="true" />
          <span>{statusMessage}</span>
        </div>
      )}

      {preview && hasData && (
        <ExportPreview title={preview.title} content={preview.content} />
      )}
    </div>
  );
}
