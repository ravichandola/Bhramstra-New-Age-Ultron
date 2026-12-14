/** What the Chrome Web Store (and our users) need from a package before it is uploaded. Pure checks. */

export function manifestProblems(manifest, { version, hasFile }) {
  const problems = [];
  if (manifest.key) problems.push('manifest.key is set: the Web Store rejects it.');
  if (manifest.update_url) problems.push('manifest.update_url is set: the Web Store adds its own.');
  if (manifest.version !== version) problems.push(`manifest version ${manifest.version} differs from package.json ${version}.`);
  if (!manifest.description || manifest.description.length > 132) problems.push('The description must be 1 to 132 characters.');
  for (const size of ['16', '48', '128']) {
    const icon = manifest.icons?.[size];
    if (!icon || !hasFile(icon)) problems.push(`The ${size}px icon is missing.`);
  }
  return problems;
}

/** A store build must not point at a developer's own machine. */
export function bundleProblems(bundleText) {
  return /(127\.0\.0\.1|localhost):54321/.test(bundleText) ? ['The build points at a local Supabase. Check .env.'] : [];
}
