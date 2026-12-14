import { Badge, Button, cx } from '@bhramastra/ui';
import { GitBranch, ListPlus, Minus, Plus } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type PointerEvent } from 'react';
import { manualStep, stepKind, type SharedTestCaseStep } from '../../domain/testCase';
import {
  conditionText, insertStep, moveToPlace, newDecisionStep, toTree, type BranchNode, type Place,
} from '../../shared-kernel/testCases';
import { layoutFlow, NODE_H, NODE_W, type FlowBox, type FlowMark } from './flowLayout';
import type { StepEditing } from './stepEditing';

const DRAG = 'application/x-bhramastra-flow-step';
const MIN = 0.4;
const MAX = 1.5;
const clamp = (z: number) => Math.min(MAX, Math.max(MIN, Math.round(z * 100) / 100));

const MARKS: Record<FlowMark['kind'], { text: string; className: string }> = {
  start: { text: 'Start', className: 'rounded-full bg-accent/14 px-4 py-1 text-accent-text' },
  end: { text: 'End', className: 'rounded-full bg-success/14 px-4 py-1 text-success' },
  yes: { text: 'Yes', className: '-translate-x-full rounded-full border border-success/50 bg-card px-2 text-success' },
  no: { text: 'No', className: '-translate-x-full rounded-full border border-danger/50 bg-card px-2 text-danger' },
  merge: { text: '', className: 'h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-line' },
};

/**
 * The test as a node graph, like a workflow builder: pan by dragging the background, zoom with the buttons or
 * ctrl + wheel. With `editing`, "+" adds a step or a condition and a node dragged onto a "+" moves there.
 */
export function FlowCanvas({ steps, editing, className }: {
  steps: SharedTestCaseStep[];
  editing?: StepEditing;
  className?: string;
}) {
  const numberOf = new Map(steps.map((s, i) => [s.id, i]));
  const layout = layoutFlow(toTree(steps) as BranchNode[], numberOf);
  const [zoom, setZoom] = useState(1);
  const [menu, setMenu] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  /** Zoom that shows the whole width, never bigger than life and never unreadably small. */
  const fit = () => {
    const room = scroller.current?.clientWidth ?? 0;
    setZoom(room ? clamp(Math.max(0.75, Math.min(1, room / layout.width))) : 1);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(fit, []);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((z) => clamp(z - e.deltaY * 0.005));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // A new or selected node, and one hidden behind the settings panel, is brought into view.
  const selectedId = editing?.selectedStep?.id;
  useEffect(() => {
    scroller.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [selectedId]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-node], button')) return;
    const el = e.currentTarget;
    pan.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    el.setPointerCapture?.(e.pointerId);
    setMenu(null);
    editing?.onSelect('');
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!pan.current) return;
    e.currentTarget.scrollLeft = pan.current.left - (e.clientX - pan.current.x);
    e.currentTarget.scrollTop = pan.current.top - (e.clientY - pan.current.y);
  };

  const add = (decision: boolean, place: Place) => {
    if (!editing) return;
    const id = `tcs-web-${crypto.randomUUID().slice(0, 8)}`;
    editing.onChangeSteps((all) => insertStep(all, decision ? newDecisionStep(id) : manualStep(id, all.length + 1), place));
    editing.onSelect(id);
    setMenu(null);
  };

  const dropOn = (key: string, place: Place) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG)) return;
      e.preventDefault();
      setOver(key);
    },
    onDragLeave: () => setOver((current) => (current === key ? null : current)),
    onDrop: (e: DragEvent) => {
      const dragged = e.dataTransfer.getData(DRAG);
      setOver(null);
      if (!dragged) return;
      e.preventDefault();
      editing?.onChangeSteps((all) => moveToPlace(all, dragged, place));
    },
  });

  const node = ({ step, x, y }: FlowBox) => {
    const i = numberOf.get(step.id)!;
    const kind = stepKind(step);
    const selected = editing?.selectedStep?.id === step.id;
    const title = step.decision ? `If ${conditionText(step)}` : step.action || 'Untitled step';
    const classes = cx(
      'absolute flex flex-col justify-center gap-1 overflow-hidden rounded-[var(--radius-card)] border-2 bg-card px-3 text-left shadow-md',
      step.decision ? 'border-warning/70' : 'border-line',
      editing && 'cursor-pointer hover:border-accent/70',
      selected && 'border-accent ring-4 ring-accent/25',
      step.included === false && 'opacity-50',
    );
    const body = (
      <>
        <span className="flex items-center justify-between gap-2">
          {step.decision && <GitBranch size={14} aria-hidden="true" className="shrink-0 text-warning" />}
          <Badge size="small" tone={step.included === false ? 'danger' : kind.tone}>{step.included === false ? 'Excluded' : kind.text}</Badge>
        </span>
        <strong className="line-clamp-2 text-[12.5px] leading-snug [overflow-wrap:anywhere]">#{i + 1} · {title}</strong>
      </>
    );
    const at = { left: x, top: y, width: NODE_W, height: NODE_H };
    if (!editing) return <div key={step.id} data-node data-testid={`flow-node-${i}`} title={title} style={at} className={classes}>{body}</div>;
    return (
      <div
        key={step.id}
        data-node
        role="button"
        tabIndex={0}
        draggable
        title={title}
        data-testid={`flow-node-${i}`}
        aria-pressed={selected}
        style={at}
        className={classes}
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG, step.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onClick={() => { setMenu(null); editing.onSelect(step.id); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            editing.onSelect(step.id);
          }
        }}
      >
        {body}
      </div>
    );
  };

  return (
    <div className={cx('relative min-h-0', className)} data-testid="case-flow">
      <div
        ref={scroller}
        className={cx(
          'flex overflow-auto rounded-[var(--radius-card)] border border-line bg-bg active:cursor-grabbing',
          editing ? 'h-full cursor-grab' : 'max-h-[70vh] cursor-grab',
        )}
        style={{ backgroundImage: 'radial-gradient(var(--line) 1px, transparent 1px)', backgroundSize: '22px 22px' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => { pan.current = null; }}
      >
        <div className="relative m-auto shrink-0" style={{ width: layout.width * zoom, height: layout.height * zoom }}>
          <div className="absolute top-0 left-0 origin-top-left" style={{ width: layout.width, height: layout.height, transform: `scale(${zoom})` }}>
            <svg width={layout.width} height={layout.height} className="absolute inset-0 text-muted" aria-hidden="true">
              {layout.edges.map((e) => <path key={e.key} d={e.d} fill="none" stroke="currentColor" strokeOpacity={0.55} strokeWidth={2} />)}
            </svg>
            {layout.marks.map((m) => (
              <span
                key={m.key}
                aria-hidden={m.kind === 'merge' || undefined}
                className={cx('absolute -translate-y-1/2 text-[12px] font-semibold', MARKS[m.kind].className)}
                style={{ left: m.x, top: m.y }}
              >
                {MARKS[m.kind].text}
              </span>
            ))}
            {layout.boxes.map(node)}
            {editing && layout.adds.map((a) => (
              <div key={a.key} className={cx('absolute -translate-x-1/2 -translate-y-1/2', menu === a.key && 'z-20')} style={{ left: a.x, top: a.y }}>
                <button
                  type="button"
                  aria-label={a.label}
                  title={a.label}
                  aria-expanded={menu === a.key}
                  data-testid={`flow-add-${a.key}`}
                  onClick={() => setMenu(menu === a.key ? null : a.key)}
                  {...dropOn(a.key, a.place)}
                  className={cx(
                    'flex h-7 w-7 items-center justify-center rounded-full border bg-card p-0 text-muted hover:border-accent hover:text-accent-text',
                    over === a.key ? 'scale-150 border-accent bg-accent/20' : 'border-line',
                  )}
                >
                  <Plus size={14} aria-hidden="true" />
                </button>
                {menu === a.key && (
                  <div className="absolute top-9 left-1/2 flex w-44 -translate-x-1/2 flex-col gap-1 rounded-[var(--radius-btn)] border border-line bg-card p-1.5 shadow-lg">
                    <Button size="small" data-testid={`flow-add-step-${a.key}`} onClick={() => add(false, a.place)}>
                      <ListPlus size={13} aria-hidden="true" /> Step
                    </Button>
                    <Button size="small" data-testid={`flow-add-if-${a.key}`} onClick={() => add(true, a.place)}>
                      <GitBranch size={13} aria-hidden="true" /> If / Else
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="absolute right-3 bottom-3 flex items-center gap-1 rounded-[var(--radius-btn)] border border-line bg-card p-1 shadow-md">
        <Button size="small" aria-label="Zoom out" disabled={zoom <= MIN} onClick={() => setZoom((z) => clamp(z - 0.1))}>
          <Minus size={13} aria-hidden="true" />
        </Button>
        <Button size="small" aria-label="Fit to screen" title="Fit to screen" onClick={fit}>{Math.round(zoom * 100)}%</Button>
        <Button size="small" aria-label="Zoom in" disabled={zoom >= MAX} onClick={() => setZoom((z) => clamp(z + 0.1))}>
          <Plus size={13} aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
