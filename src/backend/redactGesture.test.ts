// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { PathGesture } from '../gestures/types';
import type { TestCaseRecording } from '../testcase/types';
import { redactRecordingForUpload } from './redactForUpload';

const stroke = (personal?: boolean): PathGesture => ({ type: 'path', path: [[0.1, 0.2, 0], [0.4, 0.9, 50], [0.7, 0.3, 120]], box: { width: 300, height: 100 }, holdMs: 0, durationMs: 120, ...(personal ? { personal } : {}) });
const recording = (gesture: PathGesture) =>
  ({
    session: { id: 's', entryRoute: '/' },
    actions: [{ id: 'a', kind: 'click', label: 'Draw on "Signature" canvas', result: 'Drawn', elementType: 'canvas', selector: 'canvas', gesture, position: { x: 0.7, y: 0.3 } }],
    checkpoints: [],
  }) as unknown as TestCaseRecording;

describe('redactRecordingForUpload and gestures', () => {
  it('replaces a personal stroke with a neutral one and resets the end point', () => {
    const wire = redactRecordingForUpload(recording(stroke(true))).actions[0]!;
    const g = wire.gesture as PathGesture;
    expect(g).toMatchObject({ redacted: true, durationMs: 0 });
    expect(g.path).toHaveLength(8);
    expect(g.path[0]).toEqual([0.2, 0.5, 0]);
    expect(g.path[7]).toEqual([0.8, 0.5, 0]);
    expect(wire.position).toEqual({ x: 0.8, y: 0.5 });
    expect(JSON.stringify(wire)).not.toContain('0.9');
  });
  it('keeps an ordinary drag as recorded', () => {
    const wire = redactRecordingForUpload(recording(stroke())).actions[0]!;
    expect(wire.gesture).toEqual(stroke());
    expect(wire.position).toEqual({ x: 0.7, y: 0.3 });
  });
});
