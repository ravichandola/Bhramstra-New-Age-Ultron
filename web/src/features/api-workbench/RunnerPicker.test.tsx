import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Capabilities, WorkbenchRunnerState } from '@bhramastra/api-contracts';
import { RunnerPicker } from './RunnerPicker';
import type { WorkbenchSend } from './useWorkbenchSend';

const browser: Capabilities = {
  runner: 'browser', protocol: 1, forbiddenHeaders: false, redirectHops: false, cookieJar: false, phaseTiming: false, http2: false,
  maxBodyBytes: 2 * 1024 * 1024, privateNetwork: true, cookieHeader: false, rawCapture: true, concurrentSends: true,
};
const computer: Capabilities = {
  ...browser, runner: 'companion', forbiddenHeaders: true, redirectHops: true, cookieJar: true, phaseTiming: true, http2: true,
  maxBodyBytes: 32 * 1024 * 1024, cookieHeader: true, rawCapture: false, concurrentSends: false,
};
const both: WorkbenchRunnerState[] = [
  { runner: 'browser', state: 'ready', capabilities: browser },
  { runner: 'companion', state: 'ready', capabilities: computer, keyring: 'unavailable' },
];
const noCompanion: WorkbenchRunnerState[] = [{ runner: 'browser', state: 'ready', capabilities: browser }, { runner: 'companion', state: 'unavailable' }];

function make(runners: WorkbenchRunnerState[], over: Partial<WorkbenchSend> = {}): WorkbenchSend {
  return {
    available: true, state: {} as never, elapsedMs: null, busy: false, send: vi.fn(), cancel: vi.fn(), reset: vi.fn(),
    runners, runner: 'browser', chooseRunner: vi.fn(), refreshRunners: vi.fn(), ...over,
  };
}

describe('RunnerPicker', () => {
  it('shows nothing when the extension reports no runners', () => {
    const { container } = render(<RunnerPicker send={make([])} />);
    expect(container).toBeEmptyDOMElement();
    expect(render(<RunnerPicker />).container).toBeEmptyDOMElement();
  });

  it('offers the Computer runner only when the companion is reachable', () => {
    render(<RunnerPicker send={make(both)} />);
    expect(within(screen.getByLabelText('Send from')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Browser', 'This computer']);
  });

  it('keeps the browser as the only choice, and offers the install steps, when the companion is not running', async () => {
    const send = make(noCompanion);
    render(<RunnerPicker send={send} />);
    const select = screen.getByLabelText('Send from');
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Browser']);
    expect(select).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Install the companion' }));
    expect(screen.getByText(/install the Bhramastra companion/i)).toBeInTheDocument();
    const table = screen.getByRole('region', { name: 'Runner capabilities' });
    expect(within(table).queryByRole('columnheader', { name: 'This computer' })).toBeNull();
  });

  it('chooses the runner', async () => {
    const send = make(both);
    render(<RunnerPicker send={send} />);
    await userEvent.selectOptions(screen.getByLabelText('Send from'), 'companion');
    expect(send.chooseRunner).toHaveBeenCalledWith('companion');
  });

  it('cannot be changed while a send is running', () => {
    render(<RunnerPicker send={make(both, { busy: true })} />);
    expect(screen.getByLabelText('Send from')).toBeDisabled();
  });

  it('compares what each runner can do, in plain words', async () => {
    render(<RunnerPicker send={make(both)} />);
    await userEvent.click(screen.getByRole('button', { name: 'Compare runners' }));
    const table = screen.getByRole('region', { name: 'Runner capabilities' });
    const row = (label: string) => within(table).getByRole('rowheader', { name: label }).closest('tr') as HTMLElement;
    expect(within(table).getByRole('columnheader', { name: 'Browser' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'This computer' })).toBeInTheDocument();
    expect(within(row('Any header, including Host and Cookie')).getAllByRole('cell').map((c) => c.textContent)).toEqual(['No', 'Yes']);
    expect(within(row('Follows redirects and shows each hop')).getAllByRole('cell').map((c) => c.textContent)).toEqual(['No', 'Yes']);
    expect(within(row('DNS, TCP and TLS timing')).getAllByRole('cell').map((c) => c.textContent)).toEqual(['No', 'Yes']);
    expect(within(row('Largest request body')).getAllByRole('cell').map((c) => c.textContent)).toEqual(['2 MB', '32 MB']);
    expect(within(row('Secrets')).getAllByRole('cell')[1]!.textContent).toMatch(/Not available yet/);
  });

  it('says secrets come from the keyring once it works, and checks again on request', async () => {
    const send = make([both[0]!, { ...both[1]!, keyring: 'available' }]);
    render(<RunnerPicker send={send} />);
    await userEvent.click(screen.getByRole('button', { name: 'Compare runners' }));
    expect(screen.getByText(/keyring/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(send.refreshRunners).toHaveBeenCalled();
  });
});
