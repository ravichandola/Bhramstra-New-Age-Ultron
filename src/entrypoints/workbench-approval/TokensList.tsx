import { Button, Card } from '@bhramastra/ui';
import type { TokenListing } from '../../apiWorkbench/oauthTokens';

const GRANT = { client_credentials: 'Client credentials', authorization_code: 'Authorization code', password: 'Password' } as const;

/** The OAuth 2.0 tokens this account holds on this computer. A token value is never shown or loaded here. */
export function TokensList({ items, workspaceNames, onRemove, now = Date.now() }: {
  items: TokenListing[];
  workspaceNames: Record<string, string>;
  onRemove: (item: TokenListing) => void;
  now?: number;
}) {
  if (items.length === 0) return null;
  return (
    <>
      <h2 className="mt-2 text-[14px] font-semibold text-text">Tokens on this computer</h2>
      <p className="text-[12.5px] text-muted">
        OAuth 2.0 tokens are kept in memory only and are gone when you close the browser. Remove one to get a new token next time.
      </p>
      <Card as="section" aria-label="Tokens on this computer">
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {items.map((item) => {
            const expired = item.usableUntil !== null && item.usableUntil <= now;
            return (
              <li key={`${item.workspaceId}|${item.origin}|${item.settingsKey}`} className="flex items-center justify-between gap-3">
                <span className="min-w-0 text-[13px]">
                  <span className="block break-all font-mono">{item.origin}</span>
                  <span className="block text-[12px] text-muted">
                    {GRANT[item.grant]}
                    {item.scope ? `, ${item.scope}` : ''}
                    {expired ? (item.hasRefreshToken ? ', renews automatically' : ', expired') : ''}
                  </span>
                  <span className="block text-[12px] text-muted">{workspaceNames[item.workspaceId] ?? 'Another workspace'}</span>
                </span>
                <Button size="small" aria-label={`Remove token for ${item.origin}`} onClick={() => onRemove(item)}>Remove</Button>
              </li>
            );
          })}
        </ul>
      </Card>
    </>
  );
}
