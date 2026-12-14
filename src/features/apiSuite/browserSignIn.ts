/** The OAuth window, from Chrome's identity API. The redirect URL has to be registered with the provider. */
export const redirectUrl = (): string => (typeof chrome === 'undefined' ? '' : (chrome.identity?.getRedirectURL?.('api') ?? ''));

export async function openSignIn(url: string): Promise<string> {
  const landed = await chrome.identity.launchWebAuthFlow({ url, interactive: true });
  if (!landed) throw new Error('No redirect');
  return landed;
}
