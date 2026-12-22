import type { AuthProfile } from '@bhramastra/api-contracts';
import { Field, Input, Select } from '@bhramastra/ui';
import { Ban, Info, KeyRound, Layers, Lock, LockKeyhole, ShieldCheck, Tag, Users, type LucideIcon } from 'lucide-react';
import { useId } from 'react';
import { authForType, describeAuth, bridgeAuthToDraft, type DraftAuth } from './draftRequest';

const LABELS: Record<DraftAuth['type'], string> = {
  none: 'None',
  bearer: 'Bearer token',
  api_key: 'API key',
  basic: 'Basic',
  oauth2: 'OAuth 2.0',
  profile: 'Profile',
};
const ICONS: Record<DraftAuth['type'], LucideIcon> = {
  none: Ban,
  bearer: Lock,
  api_key: KeyRound,
  basic: Users,
  oauth2: ShieldCheck,
  profile: Layers,
};

function explain(auth: DraftAuth): string {
  if (auth.type === 'none') return 'This request is sent without credentials.';
  if (auth.type === 'profile') return 'Reuse a named auth profile from the active shared environment. Runs can swap the profile without editing this request.';
  if (auth.type === 'oauth2') {
    if (auth.grant === 'client_credentials') return 'The extension gets an access token with the client ID and secret, and adds it as a Bearer token when you send.';
    if (auth.grant === 'password') return 'You type your user name and password once in a window the extension opens. Only the token is kept, in memory, and added as a Bearer token.';
    return 'You sign in once in a window the extension opens. The token is kept in memory and added as a Bearer token.';
  }
  if (auth.type === 'api_key') return `The key is added to the request automatically, as ${auth.location === 'query' ? 'a query parameter' : 'a header'}, when you send it.`;
  return 'The Authorization header is added automatically when you send the request.';
}

const CARD = 'flex max-w-[46rem] flex-col gap-5 rounded-2xl border border-wb-line bg-wb-panel p-5';

/** The label of a field with a small info mark, so the line under the field reads as part of it. */
function FieldLabel({ children }: { children: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {children}
      <Info size={13} aria-hidden="true" className="text-wb-dim" />
    </span>
  );
}

type OAuthAuth = Extract<DraftAuth, { type: 'oauth2' }>;
const GRANTS: OAuthAuth['grant'][] = ['client_credentials', 'authorization_code', 'password'];

/** The OAuth 2.0 fields: which flow, where the provider is, who the client is, and what access it asks for. */
function OAuthFields({ auth, onChange }: { auth: OAuthAuth; onChange: (auth: DraftAuth) => void }) {
  const set = (patch: Partial<OAuthAuth>) => onChange({ ...auth, ...patch });
  const text = (key: 'tokenUrl' | 'authUrl' | 'clientId' | 'scopes' | 'audience') => ({
    value: auth[key], spellCheck: false, autoComplete: 'off', onChange: (event: React.ChangeEvent<HTMLInputElement>) => set({ [key]: event.target.value }),
  });
  return (
    <>
      <Field label="Grant type">
        <Select value={auth.grant} onChange={(event) => set({ grant: GRANTS.find((grant) => grant === event.target.value) ?? 'client_credentials' })}>
          <option value="client_credentials">Client credentials</option>
          <option value="authorization_code">Authorization code (with PKCE)</option>
          <option value="password">Password (discouraged)</option>
        </Select>
      </Field>
      {auth.grant === 'password' && (
        <p role="note" className="m-0 flex items-start gap-3 rounded-xl border border-wb-line-strong bg-wb-elevated px-4 py-3 text-[13px] text-wb-text">
          <Info size={16} aria-hidden="true" className="mt-0.5 flex-none text-wb-accent-soft" />
          <span>
            RFC 9700 discourages the password grant, because the app handles the person&apos;s password. Use it only when the provider
            offers nothing else. The user name and password are asked for in the extension each time, and are never saved here.
          </span>
        </p>
      )}
      {auth.grant === 'authorization_code' && (
        <Field label="Authorization URL" hint="Where the person signs in, for example https://login.example.com/authorize."><Input {...text('authUrl')} /></Field>
      )}
      <Field label="Token URL" hint="Where the token is requested. Use an https address."><Input {...text('tokenUrl')} /></Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Client ID" hint="Not a secret. A {{variable}} works."><Input {...text('clientId')} /></Field>
        <Field label="Scopes" hint="Separated by spaces. Optional."><Input {...text('scopes')} /></Field>
      </div>
      <details className="group rounded-xl border border-wb-line bg-wb-obsidian px-4 py-3">
        <summary className="cursor-pointer text-[13px] font-medium text-wb-muted">Advanced</summary>
        <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Audience" hint="Sent as audience when the provider needs it. Optional."><Input {...text('audience')} /></Field>
          <Field label="Client authentication">
            <Select value={auth.clientAuth} onChange={(event) => set({ clientAuth: event.target.value === 'body' ? 'body' : 'basic' })}>
              <option value="basic">Basic header</option>
              <option value="body">In the request body</option>
            </Select>
          </Field>
        </div>
      </details>
    </>
  );
}

/**
 * How the request authenticates: pick a type, name the secret, then set its value in the extension. It holds a
 * secret's name only: the value is typed once in an extension window, so it is never in this page, in a saved
 * request or in the activity log.
 */
export function AuthSection({ auth, onChange, authProfiles, status, token }: {
  auth: DraftAuth;
  onChange: (auth: DraftAuth) => void;
  /** Named auth profiles from the active shared environment (for "Profile"). */
  authProfiles?: Readonly<Record<string, AuthProfile>>;
  /** Where the secret stands for the destination, with the button that sets it. */
  status?: React.ReactNode;
  /** OAuth 2.0 only: the token's state and its Get token and Clear buttons. */
  token?: React.ReactNode;
}) {
  const isConcrete = auth.type !== 'none' && auth.type !== 'profile';
  const profileNames = Object.keys(authProfiles ?? {}).sort((a, b) => a.localeCompare(b));
  const selectedProfile = auth.type === 'profile' && auth.name && authProfiles && Object.hasOwn(authProfiles, auth.name)
    ? authProfiles[auth.name]!
    : null;
  const profileMissing = auth.type === 'profile' && auth.name !== '' && !selectedProfile;
  const secretLabel = auth.type === 'oauth2' ? 'Client secret name' : auth.type === 'basic' ? 'Password secret name' : auth.type === 'api_key' ? 'API key secret name' : 'Token secret name';
  const secretNoun = auth.type === 'oauth2' ? 'client secret' : auth.type === 'basic' ? 'password' : auth.type === 'api_key' ? 'API key' : 'token';
  const secretExample = auth.type === 'oauth2' ? 'client_secret' : auth.type === 'api_key' ? 'api_key' : auth.type === 'basic' ? 'password' : 'token';
  const groupName = useId();
  const explainId = `${groupName}-explain`;
  return (
    <fieldset className="m-0 flex min-w-0 max-w-[64rem] shrink-0 flex-col gap-4 border-0 p-0">
      <legend className="mb-4 flex items-center gap-3.5 p-0">
        <span aria-hidden="true" className="flex size-11 flex-none items-center justify-center rounded-xl border border-wb-line-strong text-wb-text">
          <LockKeyhole size={20} />
        </span>
        <span className="flex flex-col gap-0.5">
          <span className="text-[16px] font-semibold text-wb-text">Authentication</span>
          <span className="text-[13px] font-normal text-wb-muted">Configure credentials and secure tokens for this request</span>
        </span>
      </legend>

      <div
        role="radiogroup"
        aria-label="Type"
        aria-describedby={explainId}
        className="flex flex-wrap gap-1.5 rounded-2xl border border-wb-line bg-wb-panel p-1.5"
      >
        {(Object.keys(LABELS) as DraftAuth['type'][]).map((type) => {
          const Icon = ICONS[type];
          return (
            <label key={type} className="relative min-w-fit flex-1 cursor-pointer select-none">
              <input
                type="radio"
                name={groupName}
                value={type}
                checked={auth.type === type}
                onChange={() => onChange(authForType(type))}
                className="peer sr-only"
              />
              <span className="flex items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-transparent px-3 py-2 text-[12.5px] font-medium text-wb-muted transition hover:bg-wb-hover hover:text-wb-text peer-checked:border-wb-accent/50 peer-checked:bg-wb-accent/15 peer-checked:text-wb-accent-soft peer-checked:shadow-sm peer-focus-visible:ring-2 peer-focus-visible:ring-wb-accent/60">
                <Icon size={15} aria-hidden="true" className="flex-none" />
                {LABELS[type]}
              </span>
            </label>
          );
        })}
      </div>

      <p id={explainId} className="m-0 flex items-center gap-3 rounded-xl border border-wb-line-strong bg-wb-elevated px-4 py-3 text-[13px] text-wb-text">
        <Info size={16} aria-hidden="true" className="flex-none text-wb-accent-soft" />
        <span>{explain(auth)}</span>
      </p>

      {auth.type === 'profile' && (
        <>
          <div className={CARD}>
            <Field
              label="Auth profile"
              hint={profileNames.length === 0
                ? 'No auth profiles are defined on the active shared environment yet.'
                : 'Select a named profile from the active shared environment. Secret values are set in the extension.'}
            >
              <Select
                aria-label="Auth profile"
                value={auth.name}
                onChange={(event) => onChange({ type: 'profile', name: event.target.value })}
              >
                <option value="">Choose a profile…</option>
                {profileMissing && <option value={auth.name}>{auth.name} (not in active environment)</option>}
                {profileNames.map((name) => {
                  const cfg = authProfiles![name]!;
                  return (
                    <option key={name} value={name}>
                      {name} ({cfg.type})
                    </option>
                  );
                })}
              </Select>
            </Field>
            {profileMissing && (
              <p role="alert" className="m-0 rounded-lg border border-wb-method-delete/30 bg-wb-method-delete/10 px-3 py-2 text-[12px] text-wb-method-delete">
                Auth profile &quot;{auth.name}&quot; was not found in the active environment. Switch environments or choose another profile before sending.
              </p>
            )}
            {selectedProfile && (
              <p className="m-0 rounded-lg border border-wb-line bg-wb-obsidian px-3 py-2 text-[12.5px] text-wb-muted">
                Resolves to: <span className="text-wb-text">{describeAuth(bridgeAuthToDraft(selectedProfile)) ?? 'None'}</span>
              </p>
            )}
          </div>
          {status && (
            <div className={CARD}>
              <div className="flex items-center gap-2.5 text-[14px] font-semibold text-wb-text">
                <LockKeyhole size={16} aria-hidden="true" className="text-wb-accent-soft" />
                <span>Secret value</span>
              </div>
              <div className="overflow-hidden rounded-xl border border-wb-line bg-wb-obsidian">{status}</div>
            </div>
          )}
          {token}
        </>
      )}

      {isConcrete && (
        <>
          <div className={CARD}>
            {auth.type === 'api_key' && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
                <Field label={auth.location === 'header' ? 'Header name' : 'Parameter name'}>
                  <Input value={auth.name} spellCheck={false} autoComplete="off" onChange={(event) => onChange({ ...auth, name: event.target.value })} />
                </Field>
                <Field label="Send in">
                  <Select value={auth.location} onChange={(event) => onChange({ ...auth, location: event.target.value === 'query' ? 'query' : 'header' })}>
                    <option value="header">Header</option>
                    <option value="query">Query</option>
                  </Select>
                </Field>
              </div>
            )}
            {auth.type === 'basic' && (
              <Field label="User name">
                <Input value={auth.username} spellCheck={false} autoComplete="off" onChange={(event) => onChange({ ...auth, username: event.target.value })} />
              </Field>
            )}
            {auth.type === 'oauth2' && <OAuthFields auth={auth} onChange={onChange} />}
            <Field
              label={<FieldLabel>{secretLabel}</FieldLabel>}
              hint={`Only a label for your ${secretNoun}, such as "${secretExample}". Do not type the ${secretNoun} itself here.${auth.type === 'oauth2' && auth.grant !== 'client_credentials' ? ' Leave it empty for a public client.' : ''}`}
            >
              <div className="relative">
                <Input
                  className="pr-10"
                  value={auth.secret}
                  spellCheck={false}
                  autoComplete="off"
                  maxLength={40}
                  onChange={(event) => onChange({ ...auth, secret: event.target.value.trim() })}
                />
                <Tag size={15} aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-wb-dim" />
              </div>
            </Field>
          </div>

          <div className={CARD}>
            <div className="flex items-center gap-2.5 text-[14px] font-semibold text-wb-text">
              <LockKeyhole size={16} aria-hidden="true" className="text-wb-accent-soft" />
              <span>{auth.type === 'oauth2' ? 'Client secret value' : 'Secret value'}</span>
            </div>
            <div className="overflow-hidden rounded-xl border border-wb-line bg-wb-obsidian">
              {status}
              <p className={`m-0 flex items-start gap-3 ${status ? 'border-t border-wb-line ' : ''}px-4 py-3.5 text-[12.5px] leading-relaxed text-wb-muted`}>
                <Lock size={14} aria-hidden="true" className="mt-0.5 flex-none text-wb-dim" />
                <span>The value is entered in the extension, never here. Each person sets their own value; the saved request keeps only the secret&apos;s name.</span>
              </p>
            </div>
          </div>
          {token}
        </>
      )}
    </fieldset>
  );
}
