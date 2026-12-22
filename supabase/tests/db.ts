import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';

/**
 * An in-process Postgres with the parts of Supabase the migrations rely on: the anon and authenticated
 * roles, auth.users, and auth.uid() / auth.jwt() reading the request's JWT claims, as PostgREST sets them,
 * plus a minimal Storage (buckets and objects) and the Realtime publication.
 */
const AUTH_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin;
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

  -- The part of Supabase Storage the policies use: buckets, objects with an owner, and row-level security.
  create schema storage;
  grant usage on schema storage to anon, authenticated;
  create table storage.buckets (
    id text primary key,
    name text not null,
    public boolean not null default false,
    file_size_limit bigint,
    allowed_mime_types text[]
  );
  create table storage.objects (
    id uuid primary key default gen_random_uuid(),
    bucket_id text references storage.buckets (id),
    name text not null,
    owner uuid default auth.uid(),
    metadata jsonb,
    created_at timestamptz not null default now(),
    unique (bucket_id, name)
  );
  alter table storage.objects enable row level security;
  grant select, insert, update, delete on storage.objects to authenticated;

  -- Realtime's publication, so the migrations' guarded "add table" runs as it does on Supabase.
  create publication supabase_realtime;

  -- The part of Realtime Authorization the policies use: messages with row-level security, the topic being
  -- joined (set with set_config('realtime.topic', ...), as Realtime does) and realtime.send() for broadcasts.
  create schema realtime;
  grant usage on schema realtime to anon, authenticated;
  create table realtime.messages (
    id uuid primary key default gen_random_uuid(),
    topic text not null,
    extension text not null,
    event text,
    payload jsonb,
    private boolean not null default true,
    inserted_at timestamptz not null default now()
  );
  alter table realtime.messages enable row level security;
  grant select, insert on realtime.messages to authenticated;
  create function realtime.topic() returns text language sql stable as $$
    select nullif(current_setting('realtime.topic', true), '')
  $$;
  grant execute on function realtime.topic() to anon, authenticated;
  create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void
  language sql as $$
    insert into realtime.messages (topic, extension, event, payload, private) values (topic, 'broadcast', event, payload, private)
  $$;
`;

const MIGRATIONS = join(import.meta.dirname, '..', 'migrations');

export interface TestUser {
  id: string;
  email: string;
  providers: string[];
}

export async function freshDb(options: { throughMigration?: string } = {}) {
  const pg = new PGlite();
  await pg.exec(AUTH_STUB);
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql') && (!options.throughMigration || f <= options.throughMigration)).sort()) {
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

  /** Trusted fixture provisioning only. Calls private historical issuers to model an
   * existing token/administrative event; never use this helper to test public authorization.
   * Preserve request claims and leave the connection in its normal database-owner role.
   */
  async function trustedFixtureAs<T = Record<string, unknown>>(user: TestUser, sql: string, params: unknown[] = []) {
    await pg.query('reset role');
    const previous = (await pg.query<{ claims: string | null }>("select current_setting('request.jwt.claims',true) as claims")).rows[0]!.claims;
    await pg.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub:user.id,email:user.email,role:'authenticated',app_metadata:{provider:user.providers[0],providers:user.providers} })]);
    try { return (await pg.query<T>(sql,params)).rows; }
    finally { await pg.query("select set_config('request.jwt.claims',$1,false)",[previous ?? '']); }
  }

  return { pg, addUser, as, trustedFixtureAs };
}
