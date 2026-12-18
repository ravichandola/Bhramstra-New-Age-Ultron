export const CLOSED_SHADOW_GAP = 'A click inside a component with a closed shadow root could not be recorded.';
export const MISSED_CLICK_GAP = 'A click changed the page but was not recorded: the element has no button or link semantics.';
export const GESTURE_GAP = 'A multi-touch, right-button or middle-button gesture on a canvas or chart cannot be recorded; check that part by hand.';
export const PDF_GAP = 'This page shows a PDF. Clicks and typing inside the PDF viewer cannot be recorded. Add a PDF check to test its content.';

export const PRINT_GAP = 'The page opened the print dialog. Printing is not recorded and not replayed; check it by hand.';

const PDF_VIEWERS = 'embed[type="application/pdf"], object[type="application/pdf"], embed[src$=".pdf" i], object[data$=".pdf" i], iframe[src$=".pdf" i]';

/** An address that opens a pdf.js style viewer page with the PDF as its `file` parameter: that viewer is page content we record. */
const isViewerPage = (url: string | null): boolean => /viewer\.html|[?&]file=/i.test(url ?? '');

export function showsPdf(doc: Document): boolean {
  if (doc.contentType === 'application/pdf') return true;
  return Array.from(doc.querySelectorAll(PDF_VIEWERS)).some((el) => !isViewerPage(el.getAttribute('src') ?? el.getAttribute('data')));
}

export const LONG_VALUE_GAP = 'Very long typed text was cut to 100,000 characters: the replay types only that much.';

/** Why a click on `el` cannot be replayed as recorded, or null when nothing is known to be wrong. */
export function unrecordableReason(el: Element): string | null {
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
