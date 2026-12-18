import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PathGesture } from '../../gestures/types';
import { clearSessionDatabase, db } from '../../storage/db';
import { useSessionStore } from '../../store/useSessionStore';
import type { ActionItem } from '../../types/session';
import { GestureReview } from './GestureReview';

const gesture: PathGesture = { type: 'path', path: [[0.1, 0.2, 0], [0.5, 0.5, 100], [0.9, 0.8, 200]], box: { width: 300, height: 150 }, holdMs: 0, durationMs: 200 };
const action = { id: 'a1', sessionId: 's1', step: 1, kind: 'click', label: 'Drag on "Chart" from 10%, 20% to 90%, 80%', timestamp: 1, selector: 'canvas', durationMs: 0, result: 'Dragged', elementType: 'canvas', gesture, position: { x: 0.9, y: 0.8 } } as unknown as ActionItem;

describe('GestureReview', () => {
  beforeEach(async () => {
    await clearSessionDatabase();
    await db.actions.put(action);
    useSessionStore.setState({ actions: [action], session: null });
  });

  it('shows the gesture and its numbers', () => {
    render(<GestureReview action={action} />);
    expect(screen.getByRole('img', { name: 'Gesture preview' })).toBeInTheDocument();
    expect(screen.getByText('3 points · 200 ms')).toBeInTheDocument();
    expect(screen.getByLabelText('End x %')).toHaveValue(90);
  });

  it('moves the end, flags a signature and saves to the database and the store', async () => {
    const user = userEvent.setup();
    render(<GestureReview action={action} />);
    fireEvent.change(screen.getByLabelText('End x %'), { target: { value: '60' } });
    await user.click(screen.getByRole('switch'));
    await user.click(screen.getByRole('button', { name: 'Save gesture' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Gesture saved'));
    const stored = await db.actions.get('a1');
    const g = stored!.gesture as PathGesture;
    expect(g.path[2]).toEqual([0.6, 0.8, 200]);
    expect(g.personal).toBe(true);
    expect(stored!.position).toEqual({ x: 0.6, y: 0.8 });
    expect(stored!.label).toBe('Drag on "Chart" from 10%, 20% to 60%, 80%');
    expect(useSessionStore.getState().actions[0]!.gesture).toEqual(g);
  });

  it('renders nothing for a step without a gesture', () => {
    const { container } = render(<GestureReview action={{ ...action, gesture: undefined }} />);
    expect(container).toBeEmptyDOMElement();
  });
});
