import { Input, Select } from '@bhramastra/ui';
import { useId } from 'react';
import { authForType, type DraftAuth } from './draftRequest';

const LABELS: Record<DraftAuth['type'], string> = { none: 'None', bearer: 'Bearer token', api_key: 'API key', basic: 'Basic' };

function explain(auth: DraftAuth): string {
  if (auth.type === 'none') return 'This request is sent without credentials.';
  if (auth.type === 'api_key') return `The key is added to the request automatically, as ${auth.location === 'query' ? 'a query parameter' : 'a header'}, when you send it.`;
  return 'The Authorization header is added automatically when you send the request.';
}

/** One row of the form: the label on the left, the control on the right. */
function Row({ label, hint, children }: { label: string; hint?: string; children: (ids: { id: string; 'aria-describedby'?: string }) => React.ReactNode }) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:items-start">
      <label htmlFor={id} className="pt-2 text-[12.5px] font-medium text-wb-muted">{label}</label>
      <div className="flex min-w-0 flex-col gap-1.5">
        {children({ id, 'aria-describedby': hint ? hintId : undefined })}
        {hint && <p id={hintId} className="m-0 text-[12px] text-wb-muted">{hint}</p>}
      </div>
    </div>
  );
}

/**
 * How the request authenticates, laid out like an Authorization tab: the type and what it does on the left, the
 * fields on the right. It holds a secret's name only: the value is typed once in an extension window, so it is
 * never in this page, in a saved request or in the activity log.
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
  const typeId = useId();
  return (
    <fieldset className="m-0 min-w-0 shrink-0 border-0 p-0">
      <legend className="mb-3 p-0 text-[13.5px] font-semibold text-wb-text">Authentication</legend>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-2">
          <label htmlFor={typeId} className="text-[12.5px] font-medium text-wb-muted">Type</label>
          <Select id={typeId} aria-describedby={`${typeId}-explain`} value={auth.type} onChange={(event) => onChange(authForType(event.target.value as DraftAuth['type']))}>
            {(Object.keys(LABELS) as DraftAuth['type'][]).map((type) => <option key={type} value={type}>{LABELS[type]}</option>)}
          </Select>
          <p id={`${typeId}-explain`} className="m-0 text-[12px] leading-relaxed text-wb-muted">{explain(auth)}</p>
        </div>

        {auth.type !== 'none' && (
          <div className="flex min-w-0 flex-col gap-4 lg:border-l lg:border-wb-line lg:pl-6">
            {auth.type === 'api_key' && (
              <>
                <Row label={auth.location === 'header' ? 'Header name' : 'Parameter name'}>
                  {(ids) => <Input {...ids} value={auth.name} spellCheck={false} autoComplete="off" onChange={(event) => onChange({ ...auth, name: event.target.value })} />}
                </Row>
                <Row label="Send in">
                  {(ids) => (
                    <Select {...ids} value={auth.location} onChange={(event) => onChange({ ...auth, location: event.target.value === 'query' ? 'query' : 'header' })}>
                      <option value="header">Header</option>
                      <option value="query">Query</option>
                    </Select>
                  )}
                </Row>
              </>
            )}
            {auth.type === 'basic' && (
              <Row label="User name">
                {(ids) => <Input {...ids} value={auth.username} spellCheck={false} autoComplete="off" onChange={(event) => onChange({ ...auth, username: event.target.value })} />}
              </Row>
            )}
            <Row label={secretLabel} hint={`Only a label for your ${secretNoun}, such as "${secretExample}". Do not type the ${secretNoun} itself here.`}>
              {(ids) => <Input {...ids} value={auth.secret} spellCheck={false} autoComplete="off" maxLength={40} onChange={(event) => onChange({ ...auth, secret: event.target.value.trim() })} />}
            </Row>
            <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:items-start">
              <span className="pt-2 text-[12.5px] font-medium text-wb-muted">Value</span>
              <div className="flex min-w-0 flex-col gap-2">
                {status}
                <p className="m-0 text-[12px] text-wb-muted">
                  The value is entered in the extension, never here. Each person sets their own value; the saved request keeps only the secret&apos;s name.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </fieldset>
  );
}
