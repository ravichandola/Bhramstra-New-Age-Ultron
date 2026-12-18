import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GestureSummary } from './GestureSummary';

const path = { type: 'path', path: [[0.12, 0.4, 0], [0.8, 0.6, 300]], box: { width: 300, height: 100 }, holdMs: 0, durationMs: 300 };

describe('GestureSummary', () => {
  it('reads the gesture in words', () => {
    render(<GestureSummary gesture={path} />);
    expect(screen.getByTestId('step-gesture')).toHaveTextContent('Drag on the surface from 12%, 40% to 80%, 60%.');
  });
  it('says when a stroke was replaced for sharing', () => {
    render(<GestureSummary gesture={{ ...path, personal: true, redacted: true }} />);
    expect(screen.getByTestId('step-gesture')).toHaveTextContent('replaced by a plain line');
  });
  it('shows zoom and nothing for a malformed gesture', () => {
    const { rerender, container } = render(<GestureSummary gesture={{ type: 'wheel', at: [0.5, 0.5], deltaX: 0, deltaY: -100, box: { width: 1, height: 1 } }} />);
    expect(screen.getByTestId('step-gesture')).toHaveTextContent('Zoom in on the surface.');
    rerender(<GestureSummary gesture={{ ...path, path: [] }} />);
    expect(container).toBeEmptyDOMElement();
  });
});
