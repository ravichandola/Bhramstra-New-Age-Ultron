import { Check, Code2, Copy } from 'lucide-react';
import { useState } from 'react';

interface ExportPreviewProps {
  title: string;
  content: string;
}

export function ExportPreview({ title, content }: ExportPreviewProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  return (
    <section
      aria-label="Export preview"
      data-testid="export-preview"
      className="theme-surface overflow-hidden rounded-[var(--radius-card)] border border-line bg-card"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-2">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-text">
          <Code2 size={14} className="text-accent-text" aria-hidden="true" />
          <span>{title}</span>
        </div>

        <button
          type="button"
          data-testid="copy-export-preview"
          onClick={() => void handleCopy()}
          className="theme-surface inline-flex min-h-[36px] items-center gap-1 rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 text-[11.5px] font-medium text-text hover:border-accent"
        >
          {copied ? (
            <Check size={13} className="text-success" aria-hidden="true" />
          ) : (
            <Copy size={13} className="text-muted" aria-hidden="true" />
          )}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>

      <pre className="m-0 max-h-[220px] overflow-auto bg-bg/60 p-3 font-mono text-[11px] leading-relaxed text-text">
        <code>{content}</code>
      </pre>
    </section>
  );
}
