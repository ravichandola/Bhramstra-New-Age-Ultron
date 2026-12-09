import { useEffect } from 'react';
import { useAiStore } from '../../store/useAiStore';

/** Current on-device AI availability; checks it once on mount so each AI control stays independent. */
export function useAiAvailability() {
  const availability = useAiStore((s) => s.availability);
  const refreshAvailability = useAiStore((s) => s.refreshAvailability);
  useEffect(() => {
    void refreshAvailability();
  }, [refreshAvailability]);
  return availability;
}
