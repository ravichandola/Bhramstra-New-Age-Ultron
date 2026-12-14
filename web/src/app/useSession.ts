import { useEffect, useState } from 'react';
import { useServices } from '../application/services';
import type { Me } from '../domain/workspace';

/** The signed-in person: undefined while finding out, null when signed out. */
export function useSession(): Me | null | undefined {
  const { auth, config } = useServices();
  const [me, setMe] = useState<Me | null | undefined>(config.configured ? undefined : null);

  useEffect(() => {
    if (!config.configured) return;
    void auth.currentUser().then(setMe);
    return auth.onChange(setMe);
  }, [auth, config]);

  return me;
}
