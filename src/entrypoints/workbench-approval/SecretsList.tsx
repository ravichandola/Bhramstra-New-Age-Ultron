import { Button, Card } from '@bhramastra/ui';
import type { SecretListing } from '../../apiWorkbench/secretStore';

/** The secrets this account set on this computer: name, address and workspace. A value is never shown or loaded here. */
export function SecretsList({ items, workspaceNames, onRemove }: {
  items: SecretListing[];
  workspaceNames: Record<string, string>;
  onRemove: (item: SecretListing) => void;
}) {
  if (items.length === 0) return null;
  return (
    <>
      <h2 className="mt-2 text-[14px] font-semibold text-text">Secrets on this computer</h2>
      <p className="text-[12.5px] text-muted">
        Each secret is sent only to its address, with requests you send from API Workbench. Remove one to be asked for it again.
      </p>
      <Card as="section" aria-label="Secrets on this computer">
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {items.map((item) => (
            <li key={`${item.workspaceId}|${item.origin}|${item.name}`} className="flex items-center justify-between gap-3">
              <span className="min-w-0 text-[13px]">
                <span className="font-semibold">{item.name}</span>
                <span className="block break-all font-mono text-muted">{item.origin}</span>
                <span className="block text-[12px] text-muted">{workspaceNames[item.workspaceId] ?? 'Another workspace'}</span>
              </span>
              <Button size="small" aria-label={`Remove secret ${item.name} for ${item.origin}`} onClick={() => onRemove(item)}>Remove</Button>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
