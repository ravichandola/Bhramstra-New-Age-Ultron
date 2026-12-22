import { Code2 } from 'lucide-react';
import { CopyTextButton } from './CopyTextButton';

interface ExportPreviewProps {
  title: string;
  content: string;
  testId?: string;
}

export function ExportPreview({ title, content, testId = 'export-preview' }: ExportPreviewProps) {
  return (
    <section
      aria-label="Export preview"
      data-testid={testId}
      className="theme-surface min-w-0 rounded-[var(--radius-card)] border border-line bg-card"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-1.5 text-[12px] font-semibold text-text">
          <Code2 size={14} className="shrink-0 text-accent-text" aria-hidden="true" />
          <span className="[overflow-wrap:anywhere]">{title}</span>
        </div>

        <CopyTextButton text={content} label="Copy export preview" testId="copy-export-preview" />
      </div>

      <pre className="m-0 max-h-[220px] min-w-0 overflow-y-auto whitespace-pre-wrap rounded-b-[var(--radius-card)] bg-bg/60 p-3 font-mono text-[11px] leading-relaxed text-text [overflow-wrap:anywhere]">
        <code>{content}</code>
      </pre>
    </section>
  );
}
