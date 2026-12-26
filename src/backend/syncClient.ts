import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { RejectedSyncError, RetryableSyncError, type Row, type SyncClient, type SyncTable } from './sync';

/** The private Storage bucket of every workspace (`<workspace id>/...`), see the phase 2 migration. */
export const WORKSPACE_BUCKET = 'workspace';

interface ServerError {
  message: string;
  code?: string;
  status?: number;
  statusCode?: string | number;
}

/** Errors the database writes for people: the rule said no, retrying will not help. */
const REFUSED = new Set(['28000', '42501', '22023', 'P0002', '23505', '23503', '23514']);
/** The server does not have the table or function yet: keep the change until the migration is run. */
const MISSING = new Set(['PGRST202', 'PGRST205', '42P01', '42883']);

export function syncError(error: ServerError): Error {
  if (error.code && REFUSED.has(error.code)) return new RejectedSyncError(error.message);
  if (error.code && MISSING.has(error.code)) {
    return new RetryableSyncError('The workspace server is missing the latest update. Ask the workspace owner to run the newest migration in Supabase.');
  }
  const status = Number(error.status ?? error.statusCode ?? 0);
  if (status === 401 || status === 403) return new RetryableSyncError('Your sign-in has expired. Sign in again to send your changes.');
  if (status >= 400 && status < 500 && status !== 408 && status !== 429) return new RejectedSyncError('The server refused this change. Reload the panel and try again.');
  return new RetryableSyncError('Could not reach the server. Your changes are kept and sent when the connection is back.');
}

/** Network failures (fetch rejected) also become retryable errors. */
async function guard<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof RejectedSyncError || err instanceof RetryableSyncError) throw err;
    throw new RetryableSyncError('Could not reach the server. Your changes are kept and sent when the connection is back.');
  }
}

/**
 * A value for a PostgREST `or=(...)` filter, in double quotes so `,` `.` `:` `(` `)` in it are not read as filter
 * syntax, with `"` and `\` escaped by a backslash. Ids are free text, and times carry a `+00:00` offset.
 */
export const quoteFilterValue = (value: string): string => `"${value.replace(/["\\]/g, (c) => `\\${c}`)}"`;

/** Rows after (`since`, `afterId`) in the order (`updated_at`, `id`): later, or at the same time with a greater id. */
export function afterKeyFilter(since: string, afterId: string): string {
  const at = quoteFilterValue(since);
  return `updated_at.gt.${at},and(updated_at.eq.${at},id.gt.${quoteFilterValue(afterId)})`;
}

export interface WorkspaceRules {
  allow_self_approval: boolean;
  approvals_required: number;
  attach_recording: boolean;
}

export function supabaseSyncClient(): SyncClient & {
  /** Calls back on any change to the table in this workspace while the panel is open. */
  subscribe(table: SyncTable, workspaceId: string, onChange: () => void): () => void;
  rules(workspaceId: string): Promise<WorkspaceRules | null>;
} {
  const sb = supabase();
  return {
    rpc: (fn, args) =>
      guard(async () => {
        const { data, error } = await sb.rpc(fn, args);
        if (error) throw syncError(error);
        return data;
      }),

    upsert: (table, rows) =>
      guard(async () => {
        const { data, error } = await sb.from(table).upsert(rows, { onConflict: 'workspace_id,id' }).select();
        if (error) throw syncError(error);
        return (data ?? []) as Row[];
      }),

    changes: (table, workspaceId, since, limit, afterId) =>
      guard(async () => {
        let query = sb.from(table).select('*').eq('workspace_id', workspaceId);
        if (since && afterId !== undefined) query = query.or(afterKeyFilter(since, afterId));
        else if (since) query = query.gte('updated_at', since);
        const { data, error } = await query.order('updated_at', { ascending: true }).order('id', { ascending: true }).limit(limit);
        if (error) throw syncError(error);
        return (data ?? []) as Row[];
      }),

    upload: (path, body, contentType) =>
      guard(async () => {
        const { error } = await sb.storage.from(WORKSPACE_BUCKET).upload(path, body, { contentType, upsert: true });
        if (error) throw syncError(error as ServerError);
      }),

    download: (path) =>
      guard(async () => {
        const { data, error } = await sb.storage.from(WORKSPACE_BUCKET).download(path);
        if (error || !data) throw syncError((error ?? { message: 'missing' }) as ServerError);
        return data;
      }),

    rules: async (workspaceId) => {
      const { data } = await sb
        .from('workspace_settings')
        .select('allow_self_approval, approvals_required, attach_recording')
        .eq('workspace_id', workspaceId)
        .maybeSingle();
      return (data as WorkspaceRules | null) ?? null;
    },

    subscribe(table, workspaceId, onChange) {
      const channel: RealtimeChannel = sb
        .channel(`${table}:${workspaceId}`)
        .on('postgres_changes', { event: '*', schema: 'public', table, filter: `workspace_id=eq.${workspaceId}` }, () => onChange())
        .subscribe();
      return () => {
        void sb.removeChannel(channel);
      };
    },
  };
}

/** A short-lived link to a file in the workspace bucket (for opening a screenshot or report). */
export async function signedFileUrl(path: string, seconds = 300): Promise<string> {
  const { data, error } = await supabase().storage.from(WORKSPACE_BUCKET).createSignedUrl(path, seconds);
  if (error || !data) throw new Error('Could not open the file. Check your connection and try again.');
  return data.signedUrl;
}
