import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadKeptBody, keptBodyNotice, safeDownloadName } from './keptBodyDownload';
import { ResponseViewer } from './ResponseViewer';
import { IDLE } from './sendState';

afterEach(() => vi.restoreAllMocks());

describe('safeDownloadName', () => {
  it('takes the server filename but strips paths, controls and odd characters', () => {
    expect(safeDownloadName([['Content-Disposition', 'attachment; filename="../../etc/pa ss<wd>.pdf"']])).toBe('pa ss_wd_.pdf');
    expect(safeDownloadName([['content-disposition', "attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf"]])).toBe('résumé.pdf');
  });
  it('falls back to a name from the content type, never an executable-looking name', () => {
    expect(safeDownloadName([['Content-Type', 'image/png']])).toBe('response.png');
    expect(safeDownloadName([])).toBe('response.bin');
    expect(safeDownloadName([['Content-Disposition', 'attachment; filename=run.exe']])).toBe('run.exe.download');
    expect(safeDownloadName([['Content-Disposition', 'attachment; filename=..']])).toBe('response.bin');
  });
});

describe('keptBodyNotice', () => {
  it('says too large and gives no download over the cap', () => {
    expect(keptBodyNotice({ bytes: null, complete: false, shownBytes: 2048, tooLarge: true }))
      .toBe('Too large to keep. Showing the first 2 KB.');
  });
  it('is empty when the body is complete', () => {
    expect(keptBodyNotice({ bytes: new Uint8Array(1), complete: true, shownBytes: 1, tooLarge: false })).toBeNull();
  });
});

describe('downloadKeptBody', () => {
  it('downloads the exact bytes as an inert octet-stream', async () => {
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:kept');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('x.png');
    });
    downloadKeptBody(new Uint8Array([0, 255, 1]), 'x.png');
    const blob = createUrl.mock.calls[0]![0] as Blob;
    expect(blob.type).toBe('application/octet-stream');
    expect(Array.from(new Uint8Array(await new Promise<ArrayBuffer>((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result as ArrayBuffer); r.readAsArrayBuffer(blob); })))).toEqual([0, 255, 1]);
    expect(click).toHaveBeenCalledOnce();
  });
});

function viewer(kept: Parameters<typeof ResponseViewer>[0]['keptBody'], headers: [string, string][] = [['Content-Type', 'image/png']]) {
  return render(<ResponseViewer keptBody={kept} send={{
    available: true,
    state: { ...IDLE, phase: 'done', result: { outcome: 'response', status: 200, truncated: false }, body: '', headers },
    elapsedMs: 5, busy: false, send: vi.fn(), cancel: vi.fn(), reset: vi.fn(),
  }} />);
}

describe('ResponseViewer kept body', () => {
  it('offers a binary download for a completely kept body', async () => {
    const user = userEvent.setup();
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:kept');
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    viewer({ bytes: new Uint8Array([137, 80]), complete: true, shownBytes: 2, tooLarge: false });
    await user.click(screen.getByRole('button', { name: 'Download response' }));
    expect(createUrl).toHaveBeenCalledOnce();
  });
  it('says too large and offers no download', () => {
    viewer({ bytes: null, complete: false, shownBytes: 4096, tooLarge: true });
    expect(screen.getByText('Too large to keep. Showing the first 4 KB.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download response' })).toBeNull();
  });
});
