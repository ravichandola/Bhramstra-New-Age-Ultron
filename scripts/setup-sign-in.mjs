#!/usr/bin/env node
// Guided Supabase sign-in setup. Prints every value to paste, opens each page, asks for the Supabase URL and
// public key, writes .env and builds.
//
//   pnpm setup:sign-in               # extension loaded from ./dist (unpacked)
//   pnpm setup:sign-in --id <id>     # any other extension ID (e.g. Chrome Web Store)

import { createHash } from 'node:crypto';
import { execSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

const root = resolve(import.meta.dirname, '..');
const envPath = resolve(root, '.env');
const OLD_KEYS = ['WXT_GOOGLE_CLIENT_ID', 'WXT_MICROSOFT_CLIENT_ID', 'WXT_GITHUB_CLIENT_ID'];

/** Chrome gives an unpacked extension an ID made from its folder path. */
function unpackedId(folder) {
  const hex = createHash('sha256').update(folder).digest('hex').slice(0, 32);
  return [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
}

const idFlag = process.argv.indexOf('--id');
const extensionId = idFlag > -1 ? process.argv[idFlag + 1] : unpackedId(resolve(root, 'dist'));
const extensionRedirect = `https://${extensionId}.chromiumapp.org/`;

function readEnv() {
  const values = new Map();
  if (!existsSync(envPath)) return values;
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match) values.set(match[1], match[2]);
  }
  return values;
}

function writeEnv(updates) {
  const lines = (existsSync(envPath) ? readFileSync(envPath, 'utf8').split('\n') : [])
    // The per-provider client IDs moved into Supabase.
    .filter((line) => line.trim() !== '' && !OLD_KEYS.some((key) => line.startsWith(`${key}=`)));
  for (const [key, value] of Object.entries(updates)) {
    const at = lines.findIndex((line) => line.startsWith(`${key}=`));
    if (at > -1) lines[at] = `${key}=${value}`;
    else lines.push(`${key}=${value}`);
  }
  writeFileSync(envPath, `${lines.join('\n')}\n`);
}

function openUrl(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start ""' : 'xdg-open';
  try {
    execSync(`${cmd} "${url}"`, { stdio: 'ignore' });
  } catch {
    // The URL is printed anyway.
  }
}

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
const lines = rl[Symbol.asyncIterator]();
async function ask(question) {
  process.stdout.write(question);
  const next = await lines.next();
  if (!process.stdin.isTTY) process.stdout.write('\n');
  return next.done ? '' : next.value.trim();
}
async function offer(url) {
  console.log(`   Page: ${url}`);
  if ((await ask('   Open it now? [Y/n] ')).toLowerCase() !== 'n') openUrl(url);
}

const existing = readEnv();
console.log('\nBhramastra sign-in setup (Supabase)\n');
console.log(`Extension ID:        ${extensionId}`);
console.log(`Extension redirect:  ${extensionRedirect}`);
console.log('(Check the ID on chrome://extensions. If it differs, run again with --id <that id>.)\n');

console.log('── 1. Supabase project');
console.log('   Create a project (any name, nearest region). Then Project Settings → API keys:');
console.log('   copy the Project URL and the anon / publishable key (never the service_role / secret key).');
await offer('https://supabase.com/dashboard/new');
const url = ((await ask(`   Project URL${existing.get('WXT_SUPABASE_URL') ? ' (blank to keep)' : ''}: `)) || existing.get('WXT_SUPABASE_URL') || '').replace(/\/+$/, '');
const key = (await ask(`   anon / publishable key${existing.get('WXT_SUPABASE_ANON_KEY') ? ' (blank to keep)' : ''}: `)) || existing.get('WXT_SUPABASE_ANON_KEY') || '';
if (/service_role|sb_secret_/.test(key)) {
  console.log('\n   That is the secret key. It must never go into the extension. Use the anon / publishable key.');
  process.exit(1);
}
if (!url || !key) {
  console.log('\nNo Supabase project yet, so the panel will keep opening without sign-in.');
  rl.close();
  process.exit(0);
}
let ref;
try {
  ref = new URL(url).hostname.split('.')[0];
} catch {
  console.log(`\n   "${url}" is not a URL. It looks like https://abcd1234.supabase.co`);
  process.exit(1);
}
const callback = `${url}/auth/v1/callback`;
const dash = `https://supabase.com/dashboard/project/${ref}`;
console.log('');

console.log('── 2. Let Supabase send people back to the extension');
console.log(`   Authentication → URL Configuration → Redirect URLs → Add: ${extensionRedirect}**`);
await offer(`${dash}/auth/url-configuration`);
console.log('');

console.log('── 3. Email and password');
console.log('   Authentication → Sign In / Providers → Email: on, "Confirm email" on.');
console.log('   Authentication → Emails → "Confirm signup" and "Reset password": put {{ .Token }} in the message');
console.log('   so the email shows the 6-digit code the panel asks for.');
await offer(`${dash}/auth/templates`);
console.log('');

const providers = [
  ['Google', 'https://console.cloud.google.com/auth/clients/create', [
    'Application type: Web application. Name: Bhramastra.',
    `Authorised redirect URIs → Add URI: ${callback}`,
    'Create; copy the Client ID and Client secret.',
    'Supabase → Authentication → Sign In / Providers → Google: switch on, paste both, Save.',
  ]],
  ['Microsoft', 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/CreateApplicationBlade', [
    'Name: Bhramastra. Accounts: "Any Entra ID tenant + personal Microsoft accounts".',
    `Redirect URI: platform "Web", value ${callback}`,
    'Register; copy "Application (client) ID". Certificates & secrets → New client secret; copy its Value.',
    'Supabase → Sign In / Providers → Azure: switch on, paste both, Azure Tenant URL: https://login.microsoftonline.com/common, Save.',
  ]],
  ['GitHub', 'https://github.com/settings/applications/new', [
    'Name: Bhramastra. Homepage URL: any page of yours (e.g. your repo).',
    `Authorization callback URL / Redirect URI: ${callback}`,
    'Register; copy the Client ID; "Generate a new client secret" and copy it. Device flow is not needed.',
    'Supabase → Sign In / Providers → GitHub: switch on, paste both, Save.',
  ]],
];
for (const [name, page, steps] of providers) {
  console.log(`── ${name} (skip any you do not want)`);
  steps.forEach((step, i) => console.log(`   ${i + 1}. ${step}`));
  await offer(page);
  console.log('');
}
rl.close();

writeEnv({ WXT_SUPABASE_URL: url, WXT_SUPABASE_ANON_KEY: key });
console.log('Saved the Supabase URL and key to .env\n');
const build = spawnSync('pnpm', ['build'], { cwd: root, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);
console.log('\nDone. On chrome://extensions press reload on Bhramastra, then open the side panel.');
