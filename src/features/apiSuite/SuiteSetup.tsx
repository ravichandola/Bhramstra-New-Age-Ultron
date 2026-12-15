import { redactValue, isSecretName } from '../../apiImport/secrets';
import { AUTH_STRATEGIES } from '../../apiRun/auth/strategies';
import { variablesOf } from '../../apiRun/template';
import type { ApiSuite, AuthType } from '../../apiRun/types';
import { field } from '../repository/ui';
import { redirectUrl } from './browserSignIn';

const label = 'flex flex-col gap-1 text-[12px] font-semibold text-muted';

function Input({ name, value, secret, onChange }: { name: string; value: string; secret?: boolean; onChange(value: string): void }) {
  return (
    <label className={label}>
      {name}
      <input className={field} type={secret ? 'password' : 'text'} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/**
 * Only what a run needs: where the API is, how to sign in, and the values the file does not give. Secret answers
 * go to `secrets` (memory), the rest into the suite.
 */
export function SuiteSetup({ suite, secrets, onSuite, onSecrets }: {
  suite: ApiSuite;
  secrets: Record<string, string>;
  onSuite(next: ApiSuite): void;
  onSecrets(next: Record<string, string>): void;
}) {
  const strategy = AUTH_STRATEGIES[suite.auth.type];
  const authKeys = new Set(strategy.fields.map((f) => f.key));
  // The sign-in supplies its own header; asking for it again would only confuse.
  const variables = variablesOf(suite.items).filter((name) => !authKeys.has(name) && !/^authorization$/i.test(name));
  const setAuthValue = (key: string, value: string) => onSuite({ ...suite, auth: { ...suite.auth, values: { ...suite.auth.values, [key]: value } } });
  const setSecret = (key: string, value: string) => onSecrets({ ...secrets, [key]: value });
  /** A value that looks like a credential is kept with the secrets, whatever its field is called. */
  const setVariable = (name: string, value: string) => {
    const sensitive = String(redactValue('value', value)) !== value;
    onSuite({ ...suite, variables: { ...suite.variables, [name]: sensitive ? '' : value } });
    if (sensitive || secrets[name] !== undefined) setSecret(name, sensitive ? value : '');
  };

  return (
    <div className="flex flex-col gap-2.5" data-testid="api-suite-setup">
      <Input name="Base URL" value={suite.baseUrl} onChange={(baseUrl) => onSuite({ ...suite, baseUrl })} />
      <label className={label}>
        Sign-in
        <select className={field} value={suite.auth.type} data-testid="api-auth-type" onChange={(e) => onSuite({ ...suite, auth: { type: e.target.value as AuthType, values: suite.auth.values } })}>
          {Object.entries(AUTH_STRATEGIES).map(([id, s]) => <option key={id} value={id}>{s.label}</option>)}
        </select>
      </label>
      {strategy.fields.map((f) =>
        f.secret ? (
          <Input key={f.key} name={f.label} secret value={secrets[f.key] ?? ''} onChange={(v) => setSecret(f.key, v)} />
        ) : (
          <Input key={f.key} name={f.optional ? `${f.label} (optional)` : f.label} value={suite.auth.values[f.key] ?? ''} onChange={(v) => setAuthValue(f.key, v)} />
        ),
      )}
      {suite.auth.type === 'oauthCode' && (
        <p className="m-0 text-[11.5px] text-muted [overflow-wrap:anywhere]">Register this redirect URL in your OAuth app: <code>{redirectUrl()}</code></p>
      )}
      {variables.length > 0 && (
        <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
          <legend className="mb-1 text-[12.5px] font-semibold text-text">Values the file does not give</legend>
          {variables.map((name) =>
            isSecretName(name) ? (
              <Input key={name} name={name} secret value={secrets[name] ?? ''} onChange={(v) => setSecret(name, v)} />
            ) : (
              <Input key={name} name={name} value={suite.variables[name] || secrets[name] || ''} onChange={(v) => setVariable(name, v)} />
            ),
          )}
          <p className="m-0 text-[11.5px] text-muted">An id that a create call returns is filled in by itself.</p>
        </fieldset>
      )}
      {strategy.fields.length > 0 && (
        <details>
          <summary className="flex min-h-[36px] cursor-pointer items-center text-[12.5px] text-text">A second user (optional)</summary>
          <div className="flex flex-col gap-2">
            <p className="m-0 text-[11.5px] text-muted">Checks that this user cannot read what the first one created.</p>
            {strategy.fields.filter((f) => f.secret || f.key === 'username').map((f) => (
              <Input key={f.key} name={`Second user: ${f.label}`} secret={f.secret} value={secrets[`other.${f.key}`] ?? ''} onChange={(v) => setSecret(`other.${f.key}`, v)} />
            ))}
          </div>
        </details>
      )}
      {strategy.fields.length > 0 && suite.auth.type !== 'apiKey' && suite.auth.type !== 'basic' && (
        <details>
          <summary className="flex min-h-[36px] cursor-pointer items-center text-[12.5px] text-text">An expired token (optional)</summary>
          <div className="flex flex-col gap-2">
            <p className="m-0 text-[11.5px] text-muted">Checks that reads refuse it. Leave blank: a token from an earlier run is tried once it has expired.</p>
            <Input name="Expired token" secret value={secrets['expired.token'] ?? ''} onChange={(v) => setSecret('expired.token', v)} />
          </div>
        </details>
      )}
      <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-text">
        <input type="checkbox" checked={suite.flows !== false} onChange={(e) => onSuite({ ...suite, flows: e.target.checked })} />
        Also run create, read, update and delete journeys
      </label>
      <p className="m-0 text-[11.5px] text-muted">Passwords, keys and tokens stay in memory and are forgotten when Chrome closes.</p>
    </div>
  );
}
