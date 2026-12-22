import type { AuthConfig } from '@bhramastra/api-contracts';

type Scope = Readonly<Record<string, string>>;

export interface CompileOptions {
  profile?: 'native' | 'postman';
  approved?: boolean;
  scopes?: {
    local?: Scope;
    data?: Scope;
    environment?: Scope;
    collection?: Scope;
    workspace?: Scope;
  };
  dynamic?: ReadonlyMap<string, () => string>;
  /** Named auth profiles from the active environment (secret slots only, never nested profiles). */
  authProfiles?: Readonly<Record<string, AuthConfig>>;
  /** One-shot auth override that supersedes the request's own auth or profile reference. */
  authOverride?: AuthConfig;
}

export type CompileWarning = { code: 'missing_variable'; name: string };

export type CompileDiagnostic =
  | { code: 'invalid_definition' | 'invalid_url' | 'invalid_header' | 'invalid_body' | 'invalid_auth' }
  | { code: 'missing_variable' | 'unknown_dynamic_variable' | 'dynamic_variable_failed' | 'auth_profile_not_found'; name: string };

export class CompileFailure extends Error {
  readonly diagnostic: CompileDiagnostic;

  constructor(diagnostic: CompileDiagnostic) {
    super(diagnostic.code);
    this.diagnostic = diagnostic;
  }
}

export function createTemplateResolver(options: CompileOptions) {
  const { local, data, environment, collection, workspace } = options.scopes ?? {};
  const scopes = [local, data, environment, collection, workspace];
  const missing = new Set<string>();

  function resolve(text: string): string {
    return text.replace(/\{\{([^{}]+)\}\}/g, (token: string, variable: string) => {
      const name = variable.trim();
      if (!name) return token;

      if (name.startsWith('$')) {
        const generate = options.dynamic?.get(name);
        if (!generate) throw new CompileFailure({ code: 'unknown_dynamic_variable', name });
        try {
          return generate();
        } catch {
          throw new CompileFailure({ code: 'dynamic_variable_failed', name });
        }
      }

      for (const scope of scopes) {
        if (scope && Object.hasOwn(scope, name)) return scope[name] ?? '';
      }
      if (options.profile !== 'postman' || options.approved) {
        throw new CompileFailure({ code: 'missing_variable', name });
      }
      missing.add(name);
      return token;
    });
  }

  function warnings(): CompileWarning[] {
    return Array.from(missing, (name) => ({ code: 'missing_variable', name }));
  }

  return { resolve, warnings };
}
