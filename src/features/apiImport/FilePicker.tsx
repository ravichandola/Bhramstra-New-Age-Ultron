import { Badge, buttonClass } from '@bhramastra/ui';
import { FileUp, ShieldCheck, Upload } from 'lucide-react';
import { useState, type DragEvent } from 'react';

const FORMATS = ['Postman', 'Swagger 2.0', 'OpenAPI 3.x', 'JSON · YAML'];

/** A drop zone that is also the file button. The real input stays in the page for keyboard and screen readers. */
export function FilePicker({ onFile }: { onFile(file: File): void }) {
  const [over, setOver] = useState(false);
  const hasFile = (e: DragEvent) => e.dataTransfer.types.includes('Files');
  return (
    <label
      data-testid="api-drop"
      onDragOver={(e) => {
        if (!hasFile(e)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        // Moving onto a child also fires this; only leaving the zone counts.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        if (!hasFile(e)) return;
        e.preventDefault();
        setOver(false);
        const file = e.dataTransfer.files[0];
        if (file) onFile(file);
      }}
      className={`group flex cursor-pointer flex-col items-center gap-3 rounded-[var(--radius-card)] border-2 border-dashed px-4 py-8 text-center transition-colors focus-within:border-accent ${
        over ? 'border-accent bg-accent/10' : 'border-line bg-card hover:border-accent/60'
      }`}
    >
      <span className="flex size-14 items-center justify-center rounded-full bg-accent/12 text-accent-text transition-transform group-hover:-translate-y-0.5 motion-reduce:transform-none">
        <FileUp size={26} aria-hidden="true" />
      </span>
      <span className="flex flex-col gap-1">
        <span className="text-[14px] font-bold text-text">{over ? 'Drop to import' : 'Drop your API file here'}</span>
        <span className="text-[12px] text-muted">or pick it from your computer</span>
      </span>
      <input
        type="file"
        accept=".json,.yaml,.yml,application/json"
        aria-label="Choose an API file"
        data-testid="api-file"
        className="peer sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Cleared so that picking the same file again is still a change.
          e.target.value = '';
          if (file) onFile(file);
        }}
      />
      <span className={`${buttonClass('primary', 'default', false)} pointer-events-none inline-flex items-center gap-2 px-5 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent`}>
        <Upload size={15} aria-hidden="true" /> Choose file
      </span>
      <span className="flex flex-wrap justify-center gap-1.5">
        {FORMATS.map((format) => <Badge key={format} size="small">{format}</Badge>)}
      </span>
      <span className="flex items-center gap-1.5 text-[11.5px] text-muted">
        <ShieldCheck size={13} aria-hidden="true" className="shrink-0 text-success" />
        Stays on this computer. Nothing is sent.
      </span>
    </label>
  );
}
