import { Badge, Button, Note } from '@bhramastra/ui';
import type { StoredCookie } from '@bhramastra/api-core';
import { Eye, EyeOff, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Drawer } from '../../shared/drawer';

function cookieId(cookie: Pick<StoredCookie, 'name' | 'domain' | 'path'>): string {
  return `${cookie.name}\0${cookie.domain}\0${cookie.path}`;
}

function formatExpiry(expiresAt: number | null): string {
  if (expiresAt === null) return 'Session';
  return new Date(expiresAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * View and manage cookies for the active profile in this browser session.
 * Values stay masked behind a per-row reveal toggle and are never stored in Supabase.
 */
export function CookiesDrawer({ profileName, cookies, onDelete, onClearAll, onClose }: {
  profileName: string | null;
  cookies: readonly StoredCookie[];
  onDelete: (target: Pick<StoredCookie, 'name' | 'domain' | 'path'>) => void;
  onClearAll: () => void;
  onClose: () => void;
}) {
  const [revealed, setRevealed] = useState<Set<string>>(() => new Set());

  const toggleReveal = (id: string) => {
    setRevealed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDelete = (cookie: StoredCookie, id: string) => {
    setRevealed((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    onDelete(cookie);
  };

  const handleClearAll = () => {
    setRevealed(new Set());
    onClearAll();
  };

  return (
    <Drawer
      title={`Cookies${profileName ? ` · ${profileName}` : ''}`}
      onClose={onClose}
      footer={(
        <div className="flex w-full items-center justify-between gap-2">
          <Button variant="ghost" disabled={cookies.length === 0} onClick={handleClearAll}>
            Clear all
          </Button>
          <Button onClick={onClose}>Close</Button>
        </div>
      )}
    >
      <div className="flex flex-col gap-3">
        <Note>
          Cookies stay in this browser session only and are never saved to Supabase. Reading Set-Cookie and sending
          Cookie from the browser runner is deferred to the Companion and Cloud runners (Spike S3; no extra Chrome
          permission added).
        </Note>

        {cookies.length === 0 ? (
          <p className="m-0 py-8 text-center text-[13px] text-muted">
            No cookies stored for this profile in the current session.
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Stored cookies">
            {cookies.map((cookie) => {
              const id = cookieId(cookie);
              const isShown = revealed.has(id);
              return (
                <li key={id} className="flex flex-col gap-2 rounded-xl border border-line px-3 py-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[13px] font-semibold text-text">
                        <span className="truncate">{cookie.name}</span>
                        {cookie.secure && <Badge size="small">Secure</Badge>}
                        {cookie.httpOnly && <Badge size="small">HttpOnly</Badge>}
                        <Badge size="small">{cookie.sameSite}</Badge>
                      </div>
                      <div className="mt-0.5 break-all font-mono text-[12px] text-muted">
                        {cookie.domain}{cookie.path} · Expires: {formatExpiry(cookie.expiresAt)}
                      </div>
                    </div>
                    <div className="flex flex-none items-center gap-1">
                      <Button
                        size="small"
                        variant="ghost"
                        aria-pressed={isShown}
                        aria-label={isShown ? `Hide value for ${cookie.name} (${cookie.domain}${cookie.path})` : `Show value for ${cookie.name} (${cookie.domain}${cookie.path})`}
                        onClick={() => toggleReveal(id)}
                      >
                        {isShown ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                      </Button>
                      <Button
                        size="small"
                        variant="ghost"
                        aria-label={`Delete cookie ${cookie.name} (${cookie.domain}${cookie.path})`}
                        onClick={() => handleDelete(cookie, id)}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                  <div className="rounded-lg border border-line px-2.5 py-1.5 font-mono text-[12px] text-text break-all">
                    {isShown ? cookie.value : '••••••••'}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Drawer>
  );
}
