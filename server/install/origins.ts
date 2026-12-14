/** Extension ids and test-site addresses as typed by a person, checked before they reach a script or manifest. */

const EXTENSION_ID = /^[a-p]{32}$/;

export function isExtensionId(value: string): boolean {
  return EXTENSION_ID.test(value);
}

/** Turn a typed address into a bare origin, or throw with a message that names the bad value. */
export function normalizeOrigin(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error(`"${raw}" is not an address. Use something like https://staging.example.com`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`"${raw}" must start with http:// or https://`);
  }
  return url.origin;
}
