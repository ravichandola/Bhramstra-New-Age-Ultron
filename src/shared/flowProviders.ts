/**
 * Pages outside the app that are still part of its journey: the sign-in provider it sends you to (OAuth, OpenID,
 * SAML) and the payment provider's hosted checkout or 3-D Secure page. The recorder keeps recording on them and
 * the replay goes through them, instead of treating them as "left the app".
 */
export type FlowKind = 'sign-in' | 'payment';

const SIGN_IN_HOSTS = [
  /^accounts\.google\.com$/,
  /^login\.microsoftonline\.com$/,
  /^login\.live\.com$/,
  /^login\.windows\.net$/,
  /^appleid\.apple\.com$/,
  /(^|\.)auth0\.com$/,
  /(^|\.)okta(preview|-emea)?\.com$/,
  /(^|\.)onelogin\.com$/,
  /(^|\.)b2clogin\.com$/,
  /(^|\.)amazoncognito\.com$/,
  /(^|\.)duosecurity\.com$/,
  /(^|\.)pingone\.(com|eu|asia)$/,
  /(^|\.)clerk\.accounts\.dev$/,
];
/** Paths that only sign-in flows use, on hosts that serve other things too (github.com, facebook.com, Keycloak). */
const SIGN_IN_PATH = /^\/(login(\/oauth)?|session|sessions?\/new|signin|sign-in|sign_in|users\/sign_in|oauth2?(\/|$)|authorize|o\/oauth2|dialog\/oauth|v\d+(\.\d+)?\/dialog\/oauth|realms\/[^/]+\/protocol\/openid-connect|saml2?(\/|$)|sso(\/|$)|idp(\/|$)|adfs\/)/i;

const PAYMENT_HOSTS = [
  /(^|\.)stripe\.com$/,
  /(^|\.)razorpay\.com$/,
  /(^|\.)paypal\.com$/,
  /(^|\.)paytm\.(in|com)$/,
  /(^|\.)payu\.(in|com)$/,
  /(^|\.)cashfree\.com$/,
  /(^|\.)phonepe\.com$/,
  /(^|\.)adyen\.com$/,
  /(^|\.)braintreegateway\.com$/,
  /(^|\.)checkout\.com$/,
  /(^|\.)cardinalcommerce\.com$/,
  /(^|\.)juspay\.in$/,
  /(^|\.)ccavenue\.com$/,
  /(^|\.)billdesk\.com$/,
];
/** 3-D Secure and bank challenge pages live on bank hosts; their paths give them away. */
const PAYMENT_PATH = /\/(3ds2?|threeds|acs|challenge|authenticate|pay(ment)?s?\/(checkout|confirm|authorize))(\/|$)/i;

/** Whether an address outside the app is a sign-in or payment step of the app's own journey. */
export function flowKindOf(rawUrl: string): FlowKind | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  if (SIGN_IN_HOSTS.some((re) => re.test(host))) return 'sign-in';
  if (PAYMENT_HOSTS.some((re) => re.test(host))) return 'payment';
  if (SIGN_IN_PATH.test(url.pathname)) return 'sign-in';
  if (PAYMENT_PATH.test(url.pathname)) return 'payment';
  return null;
}

/** Query keys that change on every sign-in or payment redirect back to the app (OAuth code and state, nonces). */
export const VOLATILE_RETURN_PARAM = /^(code|state|nonce|session_state|iss|scope|authuser|prompt|hd|id_token|access_token|token|payment_intent|payment_intent_client_secret|redirect_status|razorpay_[a-z_]+|paymentId|PayerID|token_id|txn(id)?|signature)$/i;

const BOT_GUARDED_HOSTS = [/(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/, /(^|\.)youtube\.com$/, /(^|\.)youtube-nocookie\.com$/];

/**
 * Sites that run their own bot detection in the page and compare built-in functions (fetch, XMLHttpRequest, alert,
 * getUserMedia) with the originals. Any wrapper, ours included, looks like automation to them and ends in a
 * "unusual traffic" captcha. The recorder puts nothing into these pages' own JavaScript world: clicks and typing are
 * still recorded from the extension's side, only dialog/permission and in-flight request tracking are skipped.
 */
export function isBotGuardedHost(hostname: string): boolean {
  return BOT_GUARDED_HOSTS.some((re) => re.test(hostname.toLowerCase()));
}
