/** The sign-in buttons. */
export type ProviderId = 'google' | 'microsoft' | 'github';

/** How a person signed in: one of the providers, or email and password. */
export type SignInMethod = ProviderId | 'email';

/** What the panel shows about the signed-in person. The session itself is kept by supabase-js. */
export interface AuthProfile {
  id: string;
  method: SignInMethod;
  name: string;
  email?: string;
  avatarUrl?: string;
}
