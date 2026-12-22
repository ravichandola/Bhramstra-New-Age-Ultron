import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResponseViewer } from './ResponseViewer';
import { IDLE } from './sendState';

function response(body: string, contentType: string, truncated = false) {
  return render(<ResponseViewer send={{
    available: true,
    state: {
      ...IDLE,
      phase: 'done',
      result: { outcome: 'response', status: 200, truncated },
      body,
      headers: [['Content-Type', contentType], ['Content-Disposition', 'attachment; filename=report.html']],
    },
    elapsedMs: 20,
    busy: false,
    send: vi.fn(),
    cancel: vi.fn(),
    reset: vi.fn(),
  }} />);
}

afterEach(() => vi.restoreAllMocks());

describe('response text download', () => {
  it('downloads displayed HTML as inert text with a fixed file name', async () => {
    const user = userEvent.setup();
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:workbench-response');
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('response.txt');
      expect(this.href).toBe('blob:workbench-response');
    });
    const body = '<b>displayed text</b> [redacted]';
    response(body, 'Text/HTML; charset=utf-8');
    await user.click(screen.getByRole('button', { name: 'Download response text' }));
    expect(click).toHaveBeenCalledOnce();
    const blob = createUrl.mock.calls[0]?.[0];
    if (!(blob instanceof Blob)) throw new Error('Expected a response Blob');
    expect(blob.type).toBe('text/plain;charset=utf-8');
    await expect(new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsText(blob);
    })).resolves.toBe(body);
    await waitFor(() => expect(revokeUrl).toHaveBeenCalledWith('blob:workbench-response'));
  });

  it.each([
    ['cut off', 'partial', 'text/plain', true],
    ['binary', 'decoded bytes', 'application/octet-stream', false],
    ['unknown', 'unclassified', '', false],
    ['empty', '', 'application/json', false],
  ])('does not offer a download for a %s response', (_case, body, contentType, truncated) => {
    response(body, contentType, truncated);
    expect(screen.queryByRole('button', { name: 'Download response text' })).not.toBeInTheDocument();
  });
});
