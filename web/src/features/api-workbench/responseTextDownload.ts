/** Use the response's declared type to distinguish displayed text from decoded binary data. */
export function isTextResponse(headers: readonly (readonly [string, string])[]): boolean {
  const contentType = headers.find(([name]) => name.toLowerCase() === 'content-type')?.[1];
  const mediaType = contentType?.split(';')[0]?.trim().toLowerCase();
  return Boolean(mediaType && (mediaType.startsWith('text/') || mediaType === 'application/json' ||
    mediaType.endsWith('+json') || mediaType === 'application/xml' || mediaType.endsWith('+xml')));
}

/** Downloads only the displayed text, as an inert file with a fixed name. */
export function downloadResponseText(text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'response.txt';
  link.rel = 'noopener';
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
