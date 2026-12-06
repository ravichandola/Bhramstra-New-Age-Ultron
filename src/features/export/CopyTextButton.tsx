import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';

export function CopyTextButton({ text, label, testId }: {
  text: string;
  label: string;
  testId?: string;
}) {
  const [result, setResult] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    if (result === 'idle') return;
    const timer = setTimeout(() => setResult('idle'), 2200);
    return () => clearTimeout(timer);
  }, [result]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult('copied');
    } catch {
      setResult('failed');
    }
  };

  return (
    <span className="inline-flex shrink-0">
      <button
        type="button"
        aria-label={label}
        data-testid={testId}
        onClick={() => void copy()}
        className="theme-surface inline-flex min-h-[36px] items-center gap-1 whitespace-nowrap rounded-[var(--radius-btn)] border border-line bg-bg px-2 text-[11px] font-medium text-text hover:border-accent focus-visible:outline focus-visible:outline-accent"
      >
        {result === 'copied'
          ? <Check size={13} className="text-success" aria-hidden="true" />
          : <Copy size={13} className="text-muted" aria-hidden="true" />}
        <span>{result === 'copied' ? 'Copied' : result === 'failed' ? 'Copy failed' : 'Copy'}</span>
      </button>
      <span className="sr-only" role="status">
        {result === 'copied' ? 'Copied to clipboard' : result === 'failed' ? 'Clipboard access failed' : ''}
      </span>
    </span>
  );
}
