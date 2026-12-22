import { createRoot } from 'react-dom/client';
import type { Services } from '../../../web/src/application/ports';
import type { AccountSecurity } from '../../../web/src/application/security';
import { App } from '../../../web/src/app/App';
import '../../../web/src/index.css';

const me = { id: 'synthetic-asha', name: 'Asha', email: 'asha@example.test' };
let verified = false;
const unavailable = new URLSearchParams(location.search).has('unavailable');
const accountSecurity: AccountSecurity = {
  async status() { return { assurance: verified ? 'aal2' : 'aal1', factors: verified ? [{ id: 'test-factor', name: 'Synthetic authenticator' }] : [] }; },
  async enroll() { return { factorId: 'test-factor', qrCode: '<svg xmlns="http://www.w3.org/2000/svg"/>', secret: 'synthetic-browser-enrollment-only' }; },
  async verify(factorId, code) {
    if (factorId !== 'test-factor' || code !== '123456') throw new Error('synthetic-verification-failed');
    verified = true;
  },
};
const services = {
  config: { configured: true },
  auth: { currentUser: async () => me, onChange: () => () => {}, signOut: async () => {} },
  workspaces: {
    mine: async () => [{ id: 'alpha', name: 'Alpha QA', role: 'tester', memberCount: 2 }],
    apiWorkbenchEnabled: async () => false,
  },
  features: { mine: async () => [] },
  accountSecurity: unavailable ? undefined : accountSecurity,
  workspaceSecurity: unavailable ? undefined : { status: async () => ({
    sharedExecution: false, productionExecution: false, sso: false, untrustedScripts: false, policyVersion: 1,
  }) },
  testCases: { list: async () => [], waitingForReview: async () => [] },
} as unknown as Services;

createRoot(document.getElementById('root')!).render(<App services={services} />);
