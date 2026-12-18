/**
 * Whether this companion can run PDF checks: the generated specs import pdfjs-dist, so the companion reports the
 * capability only when that package resolves. The specifier is held in a variable so the build does not bundle it.
 */
let cached: Promise<boolean> | undefined;

export function pdfChecksAvailable(specifier = 'pdfjs-dist/legacy/build/pdf.mjs'): Promise<boolean> {
  cached ??= import(/* @vite-ignore */ specifier).then(
    () => true,
    () => false
  );
  return cached;
}

/** For tests: forget the answer. */
export function resetPdfChecksProbe(): void {
  cached = undefined;
}
