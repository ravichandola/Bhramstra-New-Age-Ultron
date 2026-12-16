export const CANVAS_GAP = 'A click on a canvas was not fully recorded: the point that was clicked is not kept, so check this step by hand.';
export const CLOSED_SHADOW_GAP = 'A click inside a component with a closed shadow root could not be recorded.';
export const MISSED_CLICK_GAP = 'A click changed the page but was not recorded: the element has no button or link semantics.';

/** Why a click on `el` cannot be replayed as recorded, or null when nothing is known to be wrong. */
export function unrecordableReason(el: Element): string | null {
  if (el.localName === 'canvas') return CANVAS_GAP;
  // A custom element that draws something but shows the page nothing inside it keeps a closed shadow root.
  if (el.localName.includes('-') && !el.shadowRoot && el.childElementCount === 0 && !el.textContent?.trim()) return CLOSED_SHADOW_GAP;
  return null;
}

/** Sends each reason once per recording, so a canvas app does not fill the gap list. */
export function createGapReporter(send: (recordingId: string, reason: string) => void) {
  const sent = new Set<string>();
  return (recordingId: string, reason: string): void => {
    const key = `${recordingId} ${reason}`;
    if (sent.has(key)) return;
    sent.add(key);
    send(recordingId, reason);
  };
}
