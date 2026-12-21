import { useCallback, useEffect, useState } from 'react';
import type { SecretStatusResult } from '../../application/ports';
import type { WorkbenchSecrets } from './useWorkbenchSecrets';

export const SECRET_CHECK_DELAY_MS = 300;

export interface SecretCheck {
  key: string;
  result: SecretStatusResult | 'checking';
}

/**
 * Whether the secret a draft needs is set for the address it will be sent to. It asks the extension a moment after the
 * address or the name stops changing, and again when the window gets focus (the person may have just set it).
 */
export function useSecretCheck(secrets: WorkbenchSecrets | undefined, origin: string | null, name: string | null): SecretCheck | null {
  const key = secrets && origin && name ? `${origin}|${name}` : null;
  const [check, setCheck] = useState<SecretCheck | null>(null);

  const run = useCallback(async () => {
    if (!secrets || !origin || !name || !key) return;
    const result = await secrets.status(origin, [name]);
    setCheck((current) => (current && current.key !== key ? current : { key, result }));
  }, [secrets, origin, name, key]);

  useEffect(() => {
    if (!key) {
      setCheck(null);
      return;
    }
    setCheck({ key, result: 'checking' });
    const timer = setTimeout(() => void run(), SECRET_CHECK_DELAY_MS);
    const onFocus = () => void run();
    window.addEventListener('focus', onFocus);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [key, run]);

  return check && check.key === key ? check : null;
}
