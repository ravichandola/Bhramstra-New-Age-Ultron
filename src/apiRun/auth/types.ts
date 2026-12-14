import type { HttpClient, HttpRequest } from '../http';
import type { AuthType } from '../types';

export interface AuthField {
  key: string;
  label: string;
  /** Kept in memory only. */
  secret?: boolean;
  optional?: boolean;
}

export interface AuthContext {
  values: Readonly<Record<string, string>>;
  baseUrl: string;
  http: HttpClient;
  /** Opens the sign-in window and gives back the address it was redirected to. */
  openSignIn(url: string): Promise<string>;
  redirectUrl: string;
}

/** Signs a request. */
export type Signer = (request: HttpRequest) => HttpRequest;

/** One way of signing in: what to ask for, and how to turn the answers into a signer (once per run). */
export interface AuthStrategy {
  label: string;
  fields: readonly AuthField[];
  signIn(context: AuthContext): Promise<Signer>;
}

export type AuthRegistry = Record<AuthType, AuthStrategy>;

/** Sign-in failed; the message is safe to show. */
export class AuthError extends Error {}
