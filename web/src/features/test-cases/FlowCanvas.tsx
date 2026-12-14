import { Badge, Button, cx } from '@bhramastra/ui';
import { GitBranch, Library, ListPlus, Minus, Plus } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { manualStep, stepKind, type SharedTestCaseStep } from '../../domain/testCase';
import {
  conditionText, insertStep, moveToPlace, newDecisionStep, toTree, type BranchNode, type Place,
} from '../../shared-kernel/testCases';
import { layoutFlow, NODE_H, NODE_W, PAD, type FlowBox, type FlowMark } from './flowLayout';
import type { FlowMode } from './flowMode';
import type { StepEditing } from './stepEditing';
import { StepStopwatch } from './StepStopwatch';

/** How far the pointer moves before a press on a box becomes a drag. */
const SLOP = 4;
const NUDGE: Record<string, [number, number]> = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] };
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
 * ctrl + wheel. With `editing`, "+" adds a step or a condition and a node dragged onto a "+" moves there. In
 * `free` mode a node dragged anywhere else stays there (arrow keys move the focused one).
 */
export function FlowCanvas({ steps, editing, className, mode = 'auto', onLibrary, onInspect, inspectedId, fill }: {
  /** Read-only views: a click on a box shows its details. */
  onInspect?: (stepId: string) => void;
  inspectedId?: string | null;
  /** Take the parent's whole height. */
  fill?: boolean;
  /** Offers "From library" in the "+" menu. */
  onLibrary?: (place: Place) => void;
  steps: SharedTestCaseStep[];
  mode?: FlowMode;
  editing?: StepEditing;
  className?: string;
}) {
  const numberOf = new Map(steps.map((s, i) => [s.id, i]));
  const tree = toTree(steps) as BranchNode[];
  const free = mode === 'free';
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const press = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  /** The layout as saved; `shown` follows the box being dragged. */
  const base = layoutFlow(tree, numberOf, { free });
  const held = drag ? base.boxes.find((b) => b.step.id === drag.id) : undefined;
  const shown = free && held
    ? layoutFlow(tree, numberOf, { free, moved: { id: held.step.id, x: held.x + drag!.dx, y: held.y + drag!.dy } })
    : base;
  // The origin stays put during a drag, so the canvas does not slide under the pointer.
  const originX = Math.min(0, base.minX - PAD);
  const originY = Math.min(0, base.minY - PAD);
  const width = Math.max(base.maxX, shown.maxX) + PAD - originX;
  const height = Math.max(base.maxY, shown.maxY) + PAD + 40 - originY;
  const [zoom, setZoom] = useState(1);
  const [menu, setMenu] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  /** Zoom that shows the whole width, never bigger than life and never unreadably small. */
  const fit = () => {
    const room = scroller.current?.clientWidth ?? 0;
    setZoom(room ? clamp(Math.max(0.75, Math.min(1, room / width))) : 1);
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
    if ((e.target as HTMLElement).closest('[data-node], [data-nopan], button')) return;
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

  /** Keeps every box where it now is, the given one moved: nothing else jumps when one is dragged. */
  const settle = (id: string, dx: number, dy: number) => {
    const at = new Map(base.boxes.map((box) => [box.step.id, box]));
    editing?.onChangeSteps((all) => all.map((s) => {
      const box = at.get(s.id);
      return box ? { ...s, position: { x: Math.round(box.x + (s.id === id ? dx : 0)), y: Math.round(box.y + (s.id === id ? dy : 0)) } } : s;
    }));
  };

  /** Dropped on a "+": the step moves to that place in the test, and is arranged there afresh. */
  const reorder = (id: string, place: Place) => {
    editing?.onChangeSteps((all) => (moveToPlace(all, id, place) as SharedTestCaseStep[]).map((s) => {
      if (s.id !== id) return s;
      const { position: _old, ...rest } = s;
      return rest as SharedTestCaseStep;
    }));
  };

  const release = (e: PointerEvent) => {
    const from = press.current;
    press.current = null;
    setDrag(null);
    if (!from?.moved) return;
    dragged.current = true;
    const over = (document.elementsFromPoint?.(e.clientX, e.clientY) ?? [])
      .map((el) => el.closest<HTMLElement>('[data-add-key]')?.dataset.addKey)
      .find(Boolean);
    const drop = base.adds.find((a) => a.key === over && a.place.beforeId !== from.id);
    if (drop) reorder(from.id, drop.place);
    else if (free) settle(from.id, (e.clientX - from.x) / zoom, (e.clientY - from.y) / zoom);
  };

  const dragProps = (id: string) => ({
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (e.button > 0) return;
      dragged.current = false;
      press.current = { id, x: e.clientX, y: e.clientY, moved: false };
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e: PointerEvent) => {
      const from = press.current;
      if (!from) return;
      const dx = e.clientX - from.x;
      const dy = e.clientY - from.y;
      if (!from.moved && Math.hypot(dx, dy) < SLOP) return;
      from.moved = true;
      setDrag({ id, dx: dx / zoom, dy: dy / zoom });
    },
    onPointerUp: release,
    onPointerCancel: () => { press.current = null; setDrag(null); },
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
          <span className="flex items-center gap-1">
            <Badge size="small" tone={step.included === false ? 'danger' : kind.tone}>{step.included === false ? 'Excluded' : kind.text}</Badge>
          </span>
        </span>
        <strong className="line-clamp-2 text-[12.5px] leading-snug [overflow-wrap:anywhere]">#{i + 1} · {title}</strong>
      </>
    );
    // In auto mode the layout does not follow the pointer, so the box alone does.
    const offset = !free && drag && drag.id === step.id ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : {};
    const at = { left: x, top: y, width: NODE_W, height: NODE_H, ...offset };
    if (!editing) {
      if (!onInspect) return <div key={step.id} data-node data-testid={`flow-node-${i}`} title={title} style={at} className={classes}>{body}</div>;
      return (
        <button
          key={step.id}
          type="button"
          data-node
          data-testid={`flow-node-${i}`}
          title={title}
          aria-pressed={inspectedId === step.id}
          style={at}
          className={cx(classes, 'cursor-pointer text-text hover:border-accent/70', inspectedId === step.id && 'border-accent ring-4 ring-accent/25')}
          onClick={() => onInspect(step.id)}
        >
          {body}
        </button>
      );
    }
    return (
      <div
        key={step.id}
        data-node
        role="button"
        tabIndex={0}
        title={title}
        data-testid={`flow-node-${i}`}
        aria-pressed={selected}
        style={at}
        className={cx(classes, 'touch-none select-none', drag?.id === step.id && 'z-10 cursor-grabbing opacity-90 shadow-xl')}
        {...dragProps(step.id)}
        onClick={() => {
          if (dragged.current) { dragged.current = false; return; }
          setMenu(null);
          editing.onSelect(step.id);
        }}
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            editing.onSelect(step.id);
          } else if (free && NUDGE[e.key]) {
            e.preventDefault();
            settle(step.id, ...NUDGE[e.key]!);
          }
        }}
      >
        {body}
      </div>
    );
  };

  /** Sits over the top edge of a box that runs something: only those can wait. */
  const stopwatch = ({ step, x, y }: FlowBox) => {
    const runs = !!(step.actionId || step.blockId || step.assertion);
    if (!runs || (!editing && !step.timeoutSec)) return null;
    const i = numberOf.get(step.id)!;
    const key = `wait:${step.id}`;
    const offset = !free && drag && drag.id === step.id ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : {};
    return (
      <div key={key} className={cx('absolute flex justify-end', menu === key ? 'z-20' : 'z-[5]')} style={{ left: x + NODE_W - 90, top: y - 16, width: 80, ...offset }}>
        <StepStopwatch
          index={i}
          wait={step}
          open={menu === key}
          {...(editing ? { onToggle: () => { setMenu(menu === key ? null : key); editing.onSelect(step.id); }, onChange: (wait) => { editing.onChangeStep(step.id, wait); setMenu(null); } } : {})}
        />
      </div>
    );
  };

  return (
    <div className={cx('relative min-h-0', className)} data-testid="case-flow">
      <div
        ref={scroller}
        className={cx(
          'flex overflow-auto rounded-[var(--radius-card)] border border-line bg-bg active:cursor-grabbing',
          editing || fill ? 'h-full cursor-grab' : 'max-h-[70vh] cursor-grab',
        )}
        style={{ backgroundImage: 'radial-gradient(var(--line) 1px, transparent 1px)', backgroundSize: '22px 22px' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => { pan.current = null; }}
      >
        {/* Not centred in free mode: centring would slide every box whenever a drag makes the canvas bigger. */}
        <div className={cx('relative shrink-0', !free && 'm-auto')} style={{ width: width * zoom, height: height * zoom }}>
          <div className="absolute top-0 left-0 origin-top-left" style={{ width, height, transform: `scale(${zoom}) translate(${-originX}px, ${-originY}px)` }}>
            <svg width={1} height={1} className="absolute top-0 left-0 overflow-visible text-muted" aria-hidden="true">
              {shown.edges.map((e) => <path key={e.key} d={e.d} fill="none" stroke="currentColor" strokeOpacity={0.55} strokeWidth={2} />)}
            </svg>
            {shown.marks.map((m) => (
              <span
                key={m.key}
                aria-hidden={m.kind === 'merge' || undefined}
                className={cx('absolute -translate-y-1/2 text-[12px] font-semibold', MARKS[m.kind].className)}
                style={{ left: m.x, top: m.y }}
              >
                {MARKS[m.kind].text}
              </span>
            ))}
            {shown.boxes.map(node)}
            {shown.boxes.map(stopwatch)}
            {editing && shown.adds.map((a) => (
              <div key={a.key} className={cx('absolute -translate-x-1/2 -translate-y-1/2', menu === a.key && 'z-20')} style={{ left: a.x, top: a.y }}>
                <button
                  type="button"
                  aria-label={a.label}
                  title={a.label}
                  aria-expanded={menu === a.key}
                  data-testid={`flow-add-${a.key}`}
                  onClick={() => setMenu(menu === a.key ? null : a.key)}
                  data-add-key={a.key}
                  className={cx(
                    'flex h-7 w-7 items-center justify-center rounded-full border bg-card p-0 text-muted hover:border-accent hover:text-accent-text',
                    drag ? 'border-accent border-dashed' : 'border-line',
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
                    {onLibrary && (
                      <Button size="small" data-testid={`flow-add-lib-${a.key}`} onClick={() => { setMenu(null); onLibrary(a.place); }}>
                        <Library size={13} aria-hidden="true" /> From library
                      </Button>
                    )}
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
