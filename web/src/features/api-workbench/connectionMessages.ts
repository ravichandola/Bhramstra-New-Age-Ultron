import type { ExtensionConnectionStatus } from '../../application/ports';

/** Shared by the connection check and by Send, so a problem is described the same way in both. */
export const CONNECTION_MESSAGE: Record<ExtensionConnectionStatus, string> = {
  ready: 'The extension account matches and can access this workspace.',
  sign_in_required: 'Sign in to the Bhramastra extension and check again.',
  account_mismatch: 'Use the same account in the Console and the extension.',
  workspace_unavailable: 'The extension cannot access API Workbench in this workspace.',
  check_failed: 'The extension could not verify workspace access. Try again.',
  incompatible: 'Update the Bhramastra extension to check the connection.',
  unavailable: 'The extension did not respond. Check that it is installed in this browser and enabled for this Console.',
};
