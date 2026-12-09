import { describe, expect, it, vi } from 'vitest';
import { diffSnapshots, waitForQuiet, type PageSnapshot } from '../outcome';

const snap = (path: string, signals: PageSnapshot['signals'] = [], title = 'T'): PageSnapshot => ({ path, title, signals });

describe('waitForQuiet', () => {
  it('waits for a slow DOM update instead of a fixed delay, but never past the cap', async () => {
    vi.useFakeTimers();
    let settled = false;
    const q = waitForQuiet(document, { quietMs: 300, minMs: 100, maxMs: 2000 });
    void q.done.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(250);
    document.body.appendChild(document.createElement('div')); // late render restarts the quiet window
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(250);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(settled).toBe(true);
    vi.useRealTimers();
  });

  it('counts table row changes', () => {
    const row = (n: number) => ({ role: 'rows' as const, text: 'Orders', selector: '#t tr', count: n });
    expect(diffSnapshots(snap('/a', [row(2)]), snap('/a', [row(3)]))?.countChanged).toEqual([
      { text: 'Orders', selector: '#t tr', from: 2, to: 3 },
    ]);
    expect(diffSnapshots(snap('/a', [row(2)]), snap('/a', [row(2)]))).toBeNull();
  });
});

describe('diffSnapshots', () => {
  it('returns null when nothing changed', () => {
    expect(diffSnapshots(snap('/a'), snap('/a'))).toBeNull();
  });

  it('reports appeared, disappeared and url changes', () => {
    const d = diffSnapshots(
      snap('/a', [{ role: 'dialog', text: 'Old' }]),
      snap('/b', [{ role: 'alert', text: 'Saved' }])
    );
    expect(d).toEqual({
      urlChangedTo: '/b',
      appeared: [{ role: 'alert', text: 'Saved' }],
      disappeared: [{ role: 'dialog', text: 'Old' }],
    });
  });
});
