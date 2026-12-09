import { confirmAction } from '../../shared/confirm';
import { deleteEverything, describeInventory, inventoryData } from '../../store/deleteData';
import { useSessionStore } from '../../store/useSessionStore';

/** Master delete with a typed confirmation and a live inventory of what disappears. */
export async function requestDeleteEverything(): Promise<boolean> {
  const inventory = await inventoryData();
  const status = useSessionStore.getState().session?.status;
  const live = status === 'recording' || status === 'paused';
  const confirmed = await confirmAction({
    title: 'Delete all data?',
    description: live
      ? 'A recording is in progress and will be discarded. Everything Bhramastra has stored will be erased from every tab.'
      : 'Everything Bhramastra has stored will be erased from every tab.',
    details: describeInventory(inventory),
    confirmLabel: 'Delete everything',
    tone: 'danger',
    requireText: 'DELETE',
  });
  if (!confirmed) return false;
  await deleteEverything();
  return true;
}
