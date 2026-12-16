/**
 * Typed values are kept whole so a replay types all of it, while step labels show a short preview. Whatever hides a
 * value has to hide both forms. No imports: test data and upload redaction use this outside the page.
 */

const PREVIEW_LENGTH = 40;

/** Addresses lose their query and fragment, which is where tokens travel. */
export function sanitizeDiagnosticText(text: string): string {
  return text.replace(/https?:\/\/[^\s?#]+(\?[^\s#]*)?(#[^\s]*)?/gi, (match) => {
    try {
      const u = new URL(match);
      return `${u.origin}${u.pathname}`;
    } catch {
      return '[redacted-url]';
    }
  });
}

/** The value as a step label shows it: one line, cut to 40 characters. */
export function typedPreview(value: string): string {
  const clean = sanitizeDiagnosticText(value.replace(/\s+/g, ' ').trim());
  return clean.length <= PREVIEW_LENGTH ? clean : `${clean.slice(0, PREVIEW_LENGTH - 1).trimEnd()}…`;
}

/** Every way `value` can appear in recorded text, longest first. */
export function typedForms(value: string): string[] {
  return [...new Set([value, typedPreview(value)])].filter(Boolean);
}
