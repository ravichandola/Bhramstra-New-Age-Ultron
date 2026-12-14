/** "12 min ago", "Yesterday", "8 Dec". */
export function when(iso: string | null, now = Date.now()): string {
  if (!iso) return 'Never';
  const t = new Date(iso).getTime();
  const mins = Math.round((now - t) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  if (hours < 48) return 'Yesterday';
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} days ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** "Tomorrow", "In 6 days", "Expired". */
export function until(iso: string, now = Date.now()): { text: string; soon: boolean } {
  const days = Math.ceil((new Date(iso).getTime() - now) / 86_400_000);
  if (days <= 0) return { text: 'Expired', soon: true };
  if (days === 1) return { text: 'Tomorrow', soon: true };
  return { text: `In ${days} days`, soon: false };
}
