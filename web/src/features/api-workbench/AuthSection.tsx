import { Field, Input, Select } from '@bhramastra/ui';
import { Info, LockKeyhole } from 'lucide-react';
import { useId } from 'react';
import { authForType, type DraftAuth } from './draftRequest';

const LABELS: Record<DraftAuth['type'], string> = { none: 'None', bearer: 'Bearer token', api_key: 'API key', basic: 'Basic' };

function explain(auth: DraftAuth): string {
  if (auth.type === 'none') return 'This request is sent without credentials.';
  if (auth.type === 'api_key') return `The key is added to the request automatically, as ${auth.location === 'query' ? 'a query parameter' : 'a header'}, when you send it.`;
  return 'The Authorization header is added automatically when you send the request.';
}

/**
 * How the request authenticates: pick a type, name the secret, then set its value in the extension. It holds a
 * secret's name only: the value is typed once in an extension window, so it is never in this page, in a saved
 * request or in the activity log.
 */
export function AuthSection({ auth, onChange, status }: {
  auth: DraftAuth;
  onChange: (auth: DraftAuth) => void;
  /** Where the secret stands for the destination, with the button that sets it. */
  status?: React.ReactNode;
}) {
  const secretLabel = auth.type === 'basic' ? 'Password secret name' : auth.type === 'api_key' ? 'API key secret name' : 'Token secret name';
  const secretNoun = auth.type === 'basic' ? 'password' : auth.type === 'api_key' ? 'API key' : 'token';
  const secretExample = auth.type === 'api_key' ? 'api_key' : auth.type === 'basic' ? 'password' : 'token';
  const groupName = useId();
  const explainId = `${groupName}-explain`;
  const hasDetails = auth.type !== 'none';
  return (
    <fieldset className="m-0 flex min-w-0 max-w-[36rem] shrink-0 flex-col gap-4 border-0 p-0">
      <legend className="mb-3 p-0 text-[13.5px] font-semibold text-wb-text">Authentication</legend>

      <div className="flex flex-col gap-2.5">
        <div
          role="radiogroup"
          aria-label="Type"
          aria-describedby={explainId}
          className="inline-flex max-w-full flex-wrap gap-1 self-start rounded-xl border border-wb-line bg-wb-obsidian p-1"
        >
          {(Object.keys(LABELS) as DraftAuth['type'][]).map((type) => (
            <label key={type} className="relative cursor-pointer">
              <input
                type="radio"
                name={groupName}
                value={type}
                checked={auth.type === type}
                onChange={() => onChange(authForType(type))}
                className="peer sr-only"
              />
              <span className="block rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium text-wb-muted transition hover:text-wb-text peer-checked:bg-wb-elevated peer-checked:text-wb-text peer-checked:shadow-sm peer-focus-visible:ring-2 peer-focus-visible:ring-wb-accent/60">
                {LABELS[type]}
              </span>
            </label>
          ))}
        </div>
        <p id={explainId} className="m-0 flex items-start gap-1.5 text-[12.5px] leading-relaxed text-wb-muted">
          <Info size={14} aria-hidden="true" className="mt-0.5 flex-none text-wb-dim" />
          <span>{explain(auth)}</span>
        </p>
      </div>

      {hasDetails && (
        <div className="flex flex-col gap-5 rounded-2xl border border-wb-line bg-wb-panel p-5">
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

          <Field
            label={secretLabel}
            hint={`Only a label for your ${secretNoun}, such as "${secretExample}". Do not type the ${secretNoun} itself here.`}
          >
            <Input value={auth.secret} spellCheck={false} autoComplete="off" maxLength={40} onChange={(event) => onChange({ ...auth, secret: event.target.value.trim() })} />
          </Field>

          <div className="flex flex-col gap-3 border-t border-wb-line pt-5">
            <div className="flex items-center gap-2 text-[12.5px] font-semibold text-wb-text">
              <LockKeyhole size={14} aria-hidden="true" className="text-wb-accent-soft" />
              <span>Secret value</span>
            </div>
            {status}
            <p className="m-0 text-[12px] leading-relaxed text-wb-muted">
              The value is entered in the extension, never here. Each person sets their own value; the saved request keeps only the secret&apos;s name.
            </p>
          </div>
        </div>
      )}
    </fieldset>
  );
}
