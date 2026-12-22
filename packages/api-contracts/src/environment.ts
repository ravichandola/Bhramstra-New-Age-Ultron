import { z } from 'zod';
import { allowedHostPatternSchema, hostMatchesPattern, isUrlAllowedByHosts, isValidAllowedHostPattern } from './allowedHosts.ts';
import { authProfileNameSchema } from './authProfileName.ts';
import { bridgeAuthSchema, secretNameSchema } from './workbenchBridge.ts';

export { allowedHostPatternSchema, hostMatchesPattern, isUrlAllowedByHosts, isValidAllowedHostPattern };

export const ENVIRONMENT_AUTH_PROFILES_LIMIT = 20;
export const ENVIRONMENT_AUTH_PROFILES_MAX_BYTES = 32 * 1024;

/** Auth profile stored inside an environment revision: secret slots only, never nested `{ type: 'profile' }`. */
export const authProfileSchema = bridgeAuthSchema;
export type AuthProfile = z.infer<typeof authProfileSchema>;

export const authProfilesSchema = z.record(authProfileNameSchema, authProfileSchema).superRefine((profiles, ctx) => {
  if (Object.keys(profiles).length > ENVIRONMENT_AUTH_PROFILES_LIMIT) {
    ctx.addIssue({ code: 'custom', message: `An environment can define up to ${ENVIRONMENT_AUTH_PROFILES_LIMIT} auth profiles.` });
  }
  if (new TextEncoder().encode(JSON.stringify(profiles)).byteLength > ENVIRONMENT_AUTH_PROFILES_MAX_BYTES) {
    ctx.addIssue({ code: 'custom', message: 'Auth profiles are too large.' });
  }
});
export type AuthProfiles = z.infer<typeof authProfilesSchema>;

export const environmentKindSchema = z.enum(['local', 'development', 'test', 'staging', 'production']);
export type EnvironmentKind = z.infer<typeof environmentKindSchema>;

export const environmentRunnerSchema = z.enum(['browser', 'companion', 'cloud']);
export type EnvironmentRunner = z.infer<typeof environmentRunnerSchema>;

export const environmentValueSchema = z.strictObject({
  key: z.string().trim().min(1).max(256),
  value: z.union([z.string().max(8 * 1024), z.strictObject({ secret: secretNameSchema })]),
  enabled: z.boolean(),
});
export type EnvironmentValue = z.infer<typeof environmentValueSchema>;

export const environmentValuesSchema = z.array(environmentValueSchema).max(100).superRefine((rows, ctx) => {
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const key = rows[i]!.key;
    if (key.startsWith('$')) {
      ctx.addIssue({ code: 'custom', path: [i, 'key'], message: 'Variable names cannot start with $.' });
    }
    if (seen.has(key)) {
      ctx.addIssue({ code: 'custom', path: [i, 'key'], message: 'Variable names must be unique.' });
    }
    seen.add(key);
  }
});

export const environmentInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  runner: environmentRunnerSchema,
  allowedHosts: z.array(allowedHostPatternSchema).max(100),
  kind: environmentKindSchema,
  disposable: z.boolean(),
  values: environmentValuesSchema,
  authProfiles: authProfilesSchema.optional(),
});
export type EnvironmentInput = z.infer<typeof environmentInputSchema>;

export const environmentSummarySchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  runner: environmentRunnerSchema,
  allowedHosts: z.array(z.string()),
  kind: environmentKindSchema,
  disposable: z.boolean(),
  headRevision: z.int().positive(),
  updatedAt: z.string(),
  updatedByName: z.string().nullable(),
});
export type EnvironmentSummary = z.infer<typeof environmentSummarySchema>;

export const openedEnvironmentSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  runner: environmentRunnerSchema,
  allowedHosts: z.array(z.string()),
  kind: environmentKindSchema,
  disposable: z.boolean(),
  revision: z.int().positive(),
  headRevision: z.int().positive(),
  contentHash: z.string(),
  createdAt: z.string(),
  createdByName: z.string().nullable(),
  values: environmentValuesSchema,
  authProfiles: authProfilesSchema.default({}),
});
export type OpenedEnvironment = z.infer<typeof openedEnvironmentSchema>;
