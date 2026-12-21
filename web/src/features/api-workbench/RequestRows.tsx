import { Button, Field, Input, Switch } from '@bhramastra/ui';

export interface RequestRow {
  id: number;
  key: string;
  value: string;
  enabled: boolean;
}

interface RequestRowsProps {
  title: string;
  item: string;
  rows: RequestRow[];
  onChange: (rows: RequestRow[]) => void;
  onAdd: () => void;
  toggleRows?: boolean;
}

export function RequestRows({ title, item, rows, onChange, onAdd, toggleRows = true }: RequestRowsProps) {
  const change = (id: number, patch: Partial<Pick<RequestRow, 'key' | 'value' | 'enabled'>>) => {
    onChange(rows.map((row) => row.id === id ? { ...row, ...patch } : row));
  };

  return (
    <fieldset className="m-0 flex min-w-0 flex-col items-start gap-3 border-0 p-0">
      <legend className="mb-2 p-0 text-[13.5px] font-semibold text-text">{title}</legend>
      {rows.map((row, index) => {
        const label = `${item} ${index + 1}`;
        return (
          <div key={row.id} className="flex w-full min-w-0 flex-wrap items-center gap-2">
            <Field label={`${label} name`} hideLabel className="min-w-[8rem] flex-1">
              <Input value={row.key} placeholder="Name" onChange={(event) => change(row.id, { key: event.target.value })} />
            </Field>
            <Field label={`${label} value`} hideLabel className="min-w-[8rem] flex-1">
              <Input value={row.value} placeholder="Value" autoComplete="off" onChange={(event) => change(row.id, { value: event.target.value })} />
            </Field>
            {toggleRows && <Switch aria-label={`Enable ${label}`} checked={row.enabled} onCheckedChange={(enabled) => change(row.id, { enabled })} />}
            <Button variant="ghost" aria-label={`Remove ${label}`} onClick={() => onChange(rows.filter((entry) => entry.id !== row.id))}>Remove</Button>
          </div>
        );
      })}
      <Button variant="ghost" onClick={onAdd}>Add {item.toLowerCase()}</Button>
    </fieldset>
  );
}
