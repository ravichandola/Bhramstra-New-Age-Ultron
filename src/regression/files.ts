/** Bytes the worker sent as base64 back to a Blob, for downloads. */
export function base64ToBlob(base64: string, contentType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: contentType });
}

export const REPORT_DOWNLOADS = [
  { file: 'report.html', label: 'HTML report', name: 'regression-report.html' },
  { file: 'report.json', label: 'JSON', name: 'regression-report.json' },
  { file: 'report.xml', label: 'JUnit XML', name: 'regression-junit.xml' },
  { file: 'bundle.zip', label: 'Bundle (.zip)', name: 'regression-bundle.zip' },
] as const;
