import { freshDb, type TestUser } from './db';

export type Db = Awaited<ReturnType<typeof freshDb>>;

/**
 * A database with one workspace owned by Ravi and four more people: Kiran (reviewer), Asha (tester),
 * Meera (admin) who are members, and Sam who is not.
 */
export async function teamDb(options: Parameters<typeof freshDb>[0] = {}) {
  const db = await freshDb(options);
  const ravi = await db.addUser('Ravi Chandola', 'ravi@acme.in');
  const kiran = await db.addUser('Kiran Shah', 'kiran@acme.in', ['azure']);
  const asha = await db.addUser('Asha Rao', 'asha@acme.in', ['email']);
  const meera = await db.addUser('Meera Iyer', 'meera@acme.in');
  const sam = await db.addUser('Sam Other', 'sam@else.com');
  const [row] = await db.as<{ id: string }>(ravi, "select public.create_workspace('Acme QA') as id");
  const ws = row!.id;

  async function join(user: TestUser, role: string) {
    const [inv] = await db.as<{ id: string }>(ravi, 'select * from public.invite_members($1, $2, $3)', [ws, [user.email], role]);
    await db.as(user, 'select public.accept_invite($1)', [inv!.id]);
  }
  await join(kiran, 'reviewer');
  await join(asha, 'tester');
  await join(meera, 'admin');

  /** Changes a workspace rule as the owner. */
  async function rule(column: string, value: unknown) {
    await db.as(ravi, `update public.workspace_settings set ${column} = $1 where workspace_id = $2`, [value, ws]);
  }

  return { db, ws, ravi, kiran, asha, meera, sam, join, rule };
}
