import { Button, Input, Switch, ThemedSelect } from '@bhramastra/ui';
import { useState } from 'react';
import { describeGesture } from '../../gestures/describe';
import { moveGestureEnds } from '../../gestures/edit';
import type { PointerGesture } from '../../gestures/types';
import { db } from '../../storage/db';
import { useSessionStore } from '../../store/useSessionStore';
import type { ActionItem } from '../../types/session';

const pct = (v: number) => String(Math.round(v * 1000) / 10);
const fromPct = (text: string, fallback: number) => {
  const n = Number.parseFloat(text);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n / 100)) : fallback;
};

function Preview({ gesture }: { gesture: PointerGesture }) {
  const points = gesture.type === 'path' ? gesture.path.map((p) => [p[0], p[1]] as const) : [[gesture.at[0], gesture.at[1]] as const];
  const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${(p[0] * 100).toFixed(1)} ${(p[1] * 50).toFixed(1)}`).join(' ');
  const first = points[0]!;
  const last = points[points.length - 1]!;
  return (
    <svg viewBox="0 0 100 50" role="img" aria-label="Gesture preview" className="h-16 w-full rounded-[var(--radius-btn)] border border-line bg-bg">
      {points.length > 1 && <path d={d} fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
      <circle cx={first[0] * 100} cy={first[1] * 50} r="2" fill="var(--accent)" />
      {points.length > 1 && <circle cx={last[0] * 100} cy={last[1] * 50} r="2.5" fill="none" stroke="var(--accent)" strokeWidth="1" />}
    </svg>
  );
}

/** Review and adjust a canvas gesture: where it starts and ends, how its points scale, and whether it is personal. */
export function GestureReview({ action }: { action: ActionItem }) {
  const saved = action.gesture;
  const [draft, setDraft] = useState<PointerGesture | null>(saved ?? null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  if (!saved || !draft) return null;
  const startPoint = draft.type === 'path' ? draft.path[0]! : draft.at;
  const endPoint = draft.type === 'path' ? draft.path[draft.path.length - 1]! : draft.at;
  const live = useSessionStore.getState().session?.status === 'recording';

  const setEnds = (start: { x: number; y: number }, end: { x: number; y: number }) => setDraft(moveGestureEnds(draft, start, end));
  const start = { x: startPoint[0], y: startPoint[1] };
  const end = { x: endPoint[0], y: endPoint[1] };

  const save = async () => {
    setBusy(true);
    try {
      const last = draft.type === 'path' ? draft.path[draft.path.length - 1]! : draft.at;
      const position = { x: last[0], y: last[1] };
      const label = action.label.replace(/ from \d+%, \d+% to \d+%, \d+%$/, ` from ${Math.round(start.x * 100)}%, ${Math.round(start.y * 100)}% to ${Math.round(position.x * 100)}%, ${Math.round(position.y * 100)}%`);
      const patch = { gesture: draft, position, label };
      await db.transaction('rw', db.actions, db.sessionRuns, async () => {
        const current = await db.actions.get(action.id);
        if (!current) throw new Error('This action is no longer available.');
        await db.actions.update(action.id, patch);
        const snapshot = await db.sessionRuns.get(action.sessionId);
        if (snapshot) await db.sessionRuns.update(snapshot.id, { actions: snapshot.actions.map((item) => (item.id === action.id ? { ...item, ...patch } : item)) });
      });
      useSessionStore.setState((state) => ({ actions: state.actions.map((item) => (item.id === action.id ? { ...item, ...patch } : item)) }));
      setMessage('Gesture saved for export.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save the gesture.');
    } finally {
      setBusy(false);
    }
  };

  const percentField = (name: string, value: number, onChange: (v: number) => void) => (
    <label className="flex min-w-0 flex-col gap-1 text-muted">
      {name}
      <Input size="small" type="number" min={0} max={100} step={0.5} aria-label={name} value={pct(value)} disabled={busy} onChange={(e) => onChange(fromPct(e.target.value, value))} />
    </label>
  );

  return (
    <div data-testid={`gesture-review-${action.step}`} className="min-w-0 space-y-2 rounded-[var(--radius-btn)] border border-line p-2.5 text-[11px]">
      <p className="m-0 font-semibold text-text">{describeGesture(draft, 'this surface')}</p>
      <Preview gesture={draft} />
      <p className="m-0 text-muted">
        {draft.type === 'path' ? `${draft.path.length} points · ${draft.durationMs} ms` : `Wheel ${draft.deltaX}, ${draft.deltaY}`}
      </p>
      <div className="grid grid-cols-2 gap-2">
        {percentField('Start x %', start.x, (v) => setEnds({ ...start, x: v }, end))}
        {percentField('Start y %', start.y, (v) => setEnds({ ...start, y: v }, end))}
        {draft.type === 'path' && percentField('End x %', end.x, (v) => setEnds(start, { ...end, x: v }))}
        {draft.type === 'path' && percentField('End y %', end.y, (v) => setEnds(start, { ...end, y: v }))}
      </div>
      {draft.type === 'path' && (
        <>
          <div className="flex flex-col gap-1 text-muted">
            Points follow
            <ThemedSelect
              id={`gesture-anchor-${action.id}`}
              ariaLabel="Points follow"
              disabled={busy}
              value={draft.anchor ?? 'scale'}
              options={[
                { value: 'scale', label: 'The surface size (scale)' },
                { value: 'pixels', label: 'The recorded pixels' },
              ]}
              onChange={(value) => setDraft({ ...draft, anchor: value === 'pixels' ? 'pixels' : 'scale' })}
            />
          </div>
          <div className="flex items-center justify-between gap-2 text-text">
            <span id={`gesture-personal-${action.id}`}>Personal (signature)</span>
            <Switch aria-labelledby={`gesture-personal-${action.id}`} checked={draft.personal === true} disabled={busy} onCheckedChange={(on) => setDraft({ ...draft, personal: on })} />
          </div>
          {draft.personal && <p className="m-0 text-muted">When this test is shared, the stroke is replaced by a plain line. The real one stays on this computer.</p>}
        </>
      )}
      <Button size="small" variant="primary" disabled={busy || live} title={live ? 'Pause or stop recording to edit steps' : undefined} onClick={() => void save()}>
        Save gesture
      </Button>
      {message && <p role="status" className="m-0 text-muted">{message}</p>}
    </div>
  );
}
