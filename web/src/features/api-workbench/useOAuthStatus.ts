import { useCallback, useEffect, useState } from 'react';
import type { OAuthStatusResult } from '../../application/ports';
import type { ResolvedOAuth } from './draftRequest';
import type { WorkbenchSecrets } from './useWorkbenchSecrets';

export const OAUTH_CHECK_DELAY_MS = 300;

export interface OAuthCheck {
  key: string;
  result: OAuthStatusResult | 'checking';
}

/**
 * Where the OAuth 2.0 token for a draft's settings stands on this computer. It asks the extension a moment after the
 * settings stop changing, and again when the window gets focus (the sign-in window may have just closed).
 */
export function useOAuthStatus(
  secrets: WorkbenchSecrets | undefined,
  target: ResolvedOAuth | null,
): { check: OAuthCheck | null; refresh: () => Promise<void> } {
  const key = secrets && target ? JSON.stringify(target) : null;
  const [check, setCheck] = useState<OAuthCheck | null>(null);

  const refresh = useCallback(async () => {
    if (!secrets || !target || !key) return;
    const result = await secrets.oauthStatus(target);
    setCheck((current) => (current && current.key !== key ? current : { key, result }));
  }, [secrets, key]);

  useEffect(() => {
    if (!key) {
      setCheck(null);
      return;
    }
    setCheck({ key, result: 'checking' });
    const timer = setTimeout(() => void refresh(), OAUTH_CHECK_DELAY_MS);
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [key, refresh]);

  return { check: check && check.key === key ? check : null, refresh };
}
