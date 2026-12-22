/** Hosted secrets, usage, retention and proof of domain control for the API Workbench (plan 14). Admin only. */

export interface HostedSecret {
  key: string;
  hasValue: boolean;
  updatedAt: string;
  updatedByName: string | null;
}

export interface UsageDay {
  day: string;
  sends: number;
  runSeconds: number;
  storedBytes: number;
}

export type DomainProofStatus = 'pending' | 'verified' | 'failed' | 'expired';

export interface DomainProof {
  id: string;
  host: string;
  status: DomainProofStatus;
  verifiedAt: string | null;
  expiresAt: string | null;
  txtName: string;
  txtValue: string;
  wellKnownUrl: string;
  wellKnownBody: string;
}

export const RETENTION_MAX_DAYS = 90;

export function isValidRetention(value: string): boolean {
  return /^\d{1,2}$/.test(value.trim()) && Number(value) <= RETENTION_MAX_DAYS;
}

export function retentionSummary(days: number): string {
  if (days === 0) return 'Response bodies are not kept.';
  return `Response bodies are kept for ${days} ${days === 1 ? 'day' : 'days'}.`;
}

export function formatMinutes(seconds: number): string {
  const minutes = seconds / 60;
  return minutes >= 10 ? String(Math.round(minutes)) : (Math.round(minutes * 10) / 10).toString();
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`;
}

/** Same rule as the database: a DNS name with a dot, no scheme, port or address. */
export function isValidProofHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  return h.length <= 253 && !/^[0-9.]+$/.test(h) && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h);
}
