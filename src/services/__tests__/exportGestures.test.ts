import { describe, expect, it } from 'vitest';
import { buildPlaywrightSpec } from '../exportService';

const session: any = { id: 's', origin: 'x.test', targetLabel: 'T', entryRoute: '/' };
const plan: any = { version: 1, selector: '', selectedId: 'c0', frames: [], documentId: 'd', candidates: [{ id: 'c0', steps: [{ kind: 'testId', value: 'pad' }], matchCount: 1, fragile: false, reason: '' }] };
const act = (step: number, over: any): any => ({ id: `a${step}`, sessionId: 's', step, kind: 'click', label: 'Drag on "Pad"', timestamp: step * 1000, selector: '#pad', durationMs: 0, result: 'Dragged', locator: plan, ...over });
const path = { type: 'path', path: [[0.1, 0.2, 0], [0.9, 0.8, 400]], box: { width: 300, height: 150 }, holdMs: 0, durationMs: 400 };
const wheel = { type: 'wheel', at: [0.5, 0.5], deltaX: 0, deltaY: -300, box: { width: 300, height: 150 }, modifiers: ['ControlOrMeta'] };

describe('canvas gestures in the spec', () => {
  it('replays a path with real mouse moves, before the position branch, with the helper once', () => {
    const out = buildPlaywrightSpec(session, [act(1, { gesture: path, position: { x: 0.9, y: 0.8 } }), act(2, { gesture: path, position: { x: 0.9, y: 0.8 } })], []);
    expect(out.match(/const replayGesture =/g)).toHaveLength(1);
    expect(out).toContain('replayGesture(page.getByTestId("pad"), { path: [[0.1, 0.2, 0], [0.9, 0.8, 400]]');
    expect(out).not.toContain('clickAt(');
    expect(out).toContain('page.mouse.down()');
    expect(out).toContain('make the window larger');
    expect(out).not.toContain('const replayWheel');
  });
  it('replays a wheel gesture with its modifiers', () => {
    const out = buildPlaywrightSpec(session, [act(1, { gesture: wheel, position: { x: 0.5, y: 0.5 } })], []);
    expect(out).toContain('replayWheel(page.getByTestId("pad"), { at: [0.5, 0.5], deltaX: 0, deltaY: -300, modifiers: ["ControlOrMeta"] })');
    expect(out).toContain('page.mouse.wheel');
    expect(out).not.toContain('const replayGesture');
  });
  it('writes keyboard modifiers around the press for a path', () => {
    const out = buildPlaywrightSpec(session, [act(1, { gesture: { ...path, modifiers: ['Shift'] } })], []);
    expect(out).toContain('modifiers: ["Shift"]');
    expect(out).toContain('finally');
  });
  it('falls back to a click at the end point for a malformed gesture', () => {
    const out = buildPlaywrightSpec(session, [act(1, { gesture: { ...path, path: [[Number.NaN, 0, 0]] }, position: { x: 0.9, y: 0.8 } })], []);
    expect(out).toContain('clickAt(');
    expect(out).not.toContain('replayGesture');
  });
  it('never writes unknown fields into the spec', () => {
    const out = buildPlaywrightSpec(session, [act(1, { gesture: { ...path, evil: '"); process.exit(1); //' } })], []);
    expect(out).not.toContain('process.exit');
  });
});
