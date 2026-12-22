import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Services } from '../../application/ports';
import type { ScreenProps } from '../../application/screen';
import type { AccountSecurity, WorkspaceSecurity, WorkspaceSecurityStatus } from '../../application/security';
import { ServicesProvider } from '../../application/services';
import { safeQrImageSrc, SecurityPage } from './SecurityPage';

const props: ScreenProps = {
  workspace: { id: 'alpha', name: 'Alpha', role: 'tester', memberCount: 2 },
  me: { id: 'asha', name: 'Asha', email: 'asha@example.test' },
  go: vi.fn(), reloadWorkspaces: vi.fn(),
};
const setup = (accountSecurity?: AccountSecurity) => render(<ServicesProvider services={{ accountSecurity } as Services}><SecurityPage {...props} /></ServicesProvider>);
const adapter = (overrides: Partial<AccountSecurity> = {}): AccountSecurity => ({
  status: vi.fn(async () => ({ assurance: 'aal1' as const, factors: [] })),
  enroll: vi.fn(async () => ({ factorId: 'factor-1', qrCode: '<svg/>', secret: 'synthetic-enrollment-key' })),
  verify: vi.fn(async () => {}),
  ...overrides,
});

describe('Security Center', () => {
  it('does not reuse Alpha policy status while Beta is loading', async () => {
    let resolveBeta!: (status: WorkspaceSecurityStatus) => void;
    const workspaceSecurity: WorkspaceSecurity = { status: vi.fn(async (workspace) => workspace === 'alpha'
      ? { sharedExecution: false, productionExecution: false, sso: false, untrustedScripts: false, policyVersion: 7 }
      : new Promise<WorkspaceSecurityStatus>((resolve) => { resolveBeta = resolve; })) };
    const view = (workspace = props.workspace) => <ServicesProvider services={{ workspaceSecurity } as Services}><SecurityPage {...props} workspace={workspace} /></ServicesProvider>;
    const { rerender } = render(view());
    expect(await screen.findByText('Server policy version: 7')).toBeInTheDocument();
    expect(screen.getByText('Shared execution: Disabled')).toBeInTheDocument();
    rerender(view({ ...props.workspace, id: 'beta', name: 'Beta' }));
    expect(screen.queryByText('Server policy version: 7')).toBeNull();
    expect(screen.getByText('Loading workspace policy…')).toBeInTheDocument();
    resolveBeta({ sharedExecution: false, productionExecution: false, sso: false, untrustedScripts: false, policyVersion: 8 });
    expect(await screen.findByText('Server policy version: 8')).toBeInTheDocument();
  });
  it('shows unavailable providers without enabling dependent actions', () => {
    setup();
    expect(screen.getByText(/No provider connection is configured/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set up authenticator' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Manage access and permissions' })).toBeNull();
    expect(screen.getByText(/not a live deployment health check/)).toBeInTheDocument();
    expect(screen.getByText(/A matching email domain grants no membership/)).toBeInTheDocument();
    expect(screen.getByText(/No reveal or copy-value control exists/)).toBeInTheDocument();
    expect(screen.getByText(/30 days sanitized run metadata/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reveal|copy value/i })).toBeNull();
  });

  it('enrolls and verifies through the provider, clears enrollment material and code', async () => {
    const service = adapter();
    setup(service);
    fireEvent.click(await screen.findByRole('button', { name: 'Set up authenticator' }));
    expect(await screen.findByLabelText('Authenticator setup key')).toHaveValue('synthetic-enrollment-key');
    const input = screen.getByLabelText('Six-digit authenticator code');
    fireEvent.change(input, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify authenticator' }));
    await waitFor(() => expect(service.verify).toHaveBeenCalledWith('factor-1', '123456'));
    expect(await screen.findByText(/Authenticator code verified/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Authenticator setup key')).toBeNull();
    expect(document.body.innerHTML).not.toContain('synthetic-enrollment-key');
    expect(service.status).toHaveBeenCalledTimes(2);
    expect(localStorage.length).toBe(0);
  });

  it('never displays provider exception content or claims success after failed verification', async () => {
    const service = adapter({
      status: vi.fn(async () => ({ assurance: 'aal1' as const, factors: [{ id: 'factor-2', name: 'Phone app' }] })),
      verify: vi.fn(async () => { throw new Error('synthetic-secret-error-marker'); }),
    });
    setup(service);
    const input = await screen.findByLabelText('Six-digit authenticator code');
    fireEvent.change(input, { target: { value: '654321' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify authenticator' }));
    expect(await screen.findByText(/Account security could not be loaded or updated/)).toBeInTheDocument();
    expect(input).toHaveValue('');
    expect(document.body.innerHTML).not.toContain('synthetic-secret-error-marker');
    expect(screen.queryByText(/Authenticator code verified/)).toBeNull();
  });

  it('normalizes Supabase SVG QR data URIs without double-prefixing or unsafe schemes', () => {
    const rawSvg = '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="#000"/></svg>';
    expect(safeQrImageSrc(rawSvg)).toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(rawSvg)}`);
    expect(safeQrImageSrc(`data:image/svg+xml;utf-8,${rawSvg}`)).toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(rawSvg)}`);
    expect(safeQrImageSrc(`data:image/svg+xml;utf-8,${encodeURIComponent(rawSvg)}`)).toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(rawSvg)}`);
    expect(safeQrImageSrc('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBe('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=');
    expect(safeQrImageSrc('https://evil.example/qr.svg')).toBeNull();
    expect(safeQrImageSrc('javascript:alert(1)')).toBeNull();
  });

  it('offers a retry after provider failure and does not infer MFA from sign-in', async () => {
    const service = adapter({ status: vi.fn().mockRejectedValueOnce(new Error('unsafe')).mockResolvedValue({ assurance: 'aal1', factors: [] }) });
    setup(service);
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Password or provider sign-in (AAL1)')).toBeInTheDocument();
    expect(screen.queryByText('MFA verified (AAL2)')).toBeNull();
  });
});
