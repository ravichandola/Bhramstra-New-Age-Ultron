import { useCallback, useEffect } from 'react';
import { useScanStore } from '../../store/useScanStore';
import { CompanionInstallCard } from './CompanionInstallCard';

/** Checks for the companion and shows the setup card only when it still has to be installed. */
export function CompanionSetup() {
  const command = useScanStore((s) => s.companionHealth?.installCommand);
  const checkCompanionHealth = useScanStore((s) => s.checkCompanionHealth);
  // A failed check changes nothing on screen; the next one tries again.
  const check = useCallback(() => void checkCompanionHealth().catch(() => {}), [checkCompanionHealth]);
  useEffect(check, [check]);
  return command ? <CompanionInstallCard command={command} onCheck={check} /> : null;
}
