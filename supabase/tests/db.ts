import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';

/**
 * An in-process Postgres with the parts of Supabase the migrations rely on: the anon and authenticated
 * roles, auth.users, and auth.uid() / auth.jwt() reading the request's JWT claims, as PostgREST sets them.
 */
const AUTH_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  grant usage on schema auth to anon, authenticated;
  create table auth.users (
    id uuid primary key,
    email text,
    raw_user_meta_data jsonb not null default '{}',
    raw_app_meta_data jsonb not null default '{}',
    last_sign_in_at timestamptz
  );
  create function auth.jwt() returns jsonb language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
  $$;
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(auth.jwt() ->> 'sub', '')::uuid
  $$;
  grant execute on function auth.jwt(), auth.uid() to anon, authenticated;
`;

const MIGRATIONS = join(import.meta.dirname, '..', 'migrations');

export interface TestUser {
  id: string;
  email: string;
  providers: string[];
}

export async function freshDb() {
  const pg = new PGlite();
  await pg.exec(AUTH_STUB);
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    await pg.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
  }

  let n = 0;
  async function addUser(name: string, email: string, providers: string[] = ['google']): Promise<TestUser> {
    n += 1;
    const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    await pg.query('reset role');
    await pg.query(
      `insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data, last_sign_in_at)
       values ($1, $2, $3, $4, now())`,
      [id, email, { full_name: name }, { provider: providers[0], providers }],
    );
    return { id, email, providers };
  }

  /** Runs one statement as this person, through the authenticated role, like a request from the extension. */
  async function as<T = Record<string, unknown>>(user: TestUser | null, sql: string, params: unknown[] = []) {
    await pg.query('reset role');
    const claims = user
      ? { sub: user.id, email: user.email, role: 'authenticated', app_metadata: { provider: user.providers[0], providers: user.providers } }
      : { role: 'anon' };
    await pg.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify(claims)]);
    await pg.query(user ? 'set role authenticated' : 'set role anon');
    try {
      return (await pg.query<T>(sql, params)).rows;
    } finally {
      await pg.query('reset role');
    }
  }

  return { pg, addUser, as };
}
