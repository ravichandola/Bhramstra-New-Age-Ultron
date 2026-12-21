import { Field, Input, Select } from '@bhramastra/ui';
import { authForType, type DraftAuth } from './draftRequest';

const LABELS: Record<DraftAuth['type'], string> = { none: 'None', bearer: 'Bearer token', api_key: 'API key', basic: 'Basic' };

/**
 * How the request authenticates. It holds a secret's name only: the value is typed once in an extension window, so
 * it is never in this page, in a saved request or in the activity log.
 */
export function AuthSection({ auth, onChange, status }: {
  auth: DraftAuth;
  onChange: (auth: DraftAuth) => void;
  /** Where the secret stands for the destination, with the button that sets it. */
  status?: React.ReactNode;
}) {
  const secretLabel = auth.type === 'basic' ? 'Password secret name' : auth.type === 'api_key' ? 'API key secret name' : 'Token secret name';
  return (
    <fieldset className="m-0 flex min-w-0 shrink-0 flex-col gap-2.5 border-0 p-0">
      <legend className="mb-1 p-0 text-[13.5px] font-semibold text-text">Authentication</legend>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Type" className="w-[12rem] min-w-[10rem]">
          <Select value={auth.type} onChange={(event) => onChange(authForType(event.target.value as DraftAuth['type']))}>
            {(Object.keys(LABELS) as DraftAuth['type'][]).map((type) => <option key={type} value={type}>{LABELS[type]}</option>)}
          </Select>
        </Field>
        {auth.type === 'api_key' && (
          <>
            <Field label="Send in" className="w-[8rem]">
              <Select value={auth.location} onChange={(event) => onChange({ ...auth, location: event.target.value === 'query' ? 'query' : 'header' })}>
                <option value="header">Header</option>
                <option value="query">Query</option>
              </Select>
            </Field>
            <Field label={auth.location === 'header' ? 'Header name' : 'Parameter name'} className="min-w-[10rem] flex-1 max-w-[16rem]">
              <Input value={auth.name} spellCheck={false} autoComplete="off" onChange={(event) => onChange({ ...auth, name: event.target.value })} />
            </Field>
          </>
        )}
        {auth.type === 'basic' && (
          <Field label="User name" className="min-w-[10rem] flex-1 max-w-[16rem]">
            <Input value={auth.username} spellCheck={false} autoComplete="off" onChange={(event) => onChange({ ...auth, username: event.target.value })} />
          </Field>
        )}
        {auth.type !== 'none' && (
          <Field label={secretLabel} className="min-w-[10rem] flex-1 max-w-[18rem]">
            <Input value={auth.secret} spellCheck={false} autoComplete="off" maxLength={40} onChange={(event) => onChange({ ...auth, secret: event.target.value.trim() })} />
          </Field>
        )}
      </div>
      {auth.type !== 'none' && (
        <>
          <p className="m-0 text-[12px] text-muted">
            The value is entered in the extension, never here. Each person sets their own value; the saved request keeps only the secret&apos;s name.
          </p>
          {status}
        </>
      )}
    </fieldset>
  );
}
