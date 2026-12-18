# Database architecture: local aur production

Ye guide batati hai ki Bhramastra ka database kahan-kahan hai, local (aapke computer par Docker mein) aur production (hosted Supabase) mein kya same hai, kya alag hai, aur ek se doosre tak migrations kaise jaati hain. Table-by-table schema ke liye [Supabase backend](../supabase-backend.md) dekho.

## Ek nazar mein

```mermaid
flowchart LR
  subgraph Laptop["Aapka computer"]
    Ext["Extension<br/>Dexie / IndexedDB<br/>(asli source of truth)"]
    Console["Admin Console<br/>pnpm admin:dev"]
    subgraph Docker["Docker: local Supabase"]
      LAuth["Auth"]
      LApi["REST API :54321"]
      LDb[("Postgres 17 :54322")]
      LMail["Mailpit :54324<br/>(6-digit code yahan aata hai)"]
    end
  end
  subgraph Cloud["Production: hosted Supabase (Tokyo, ap-northeast-1)"]
    PAuth["Auth: Google, Microsoft, GitHub, email"]
    PApi["REST + Realtime"]
    PDb[("Postgres + RLS")]
    PStore["Storage: failure screenshots, recordings"]
    PFn["Edge Functions: send-invites, jira, mcp, ci-suites, purge-storage"]
  end
  Ext -->|"pnpm start"| LApi
  Console -->|"pnpm start"| LApi
  Ext -.->|"pnpm start --cloud"| PApi
  Console -.->|"pnpm start --cloud"| PApi
  LApi --> LDb
  PApi --> PDb
```

Extension local-first hai: recording, test cases, suites sab pehle aapke computer (Dexie) mein rehte hain. Supabase sirf team ke saath share karne ki **optional** copy hai. Isliye database kharab ho jaye, tab bhi aapke computer ka data nahi jaata.

## Local vs production

| Cheez | Local (Docker) | Production (hosted) |
| --- | --- | --- |
| Kahan chalta hai | Aapke computer par, `supabase start` | Supabase cloud, project **Bhramastra**, Tokyo (ap-northeast-1) |
| Kisne banaya | `pnpm db:start` ya `pnpm start` | Pehle se bana hai, aap dashboard se dekhte ho |
| Postgres | Version 17, port 54322 | Supabase ka managed Postgres |
| REST API | `http://127.0.0.1:54321` | Project ka apna `https://….supabase.co` address |
| Keys | Demo keys, har start par `supabase status` se milti hain. `.env.e2e` mein jaati hain (git-ignored) | Asli URL aur anon key `.env` mein (git-ignored) |
| Migrations kaun lagata hai | `supabase start` / `db reset` apne aap saari `supabase/migrations/*.sql` lagata hai | **Aap haath se**: SQL Editor mein paste, ya `supabase db push` (aapki settings mein `db push` blocked hai) |
| Data | Sirf test data. `pnpm db:reset` sab mita deta hai | **Asli users aur asli kaam.** Kabhi reset nahi |
| Sign-in | Sirf email + password. 6-digit code Mailpit mein: `http://127.0.0.1:54324` | Google, Microsoft, GitHub aur email + password |
| Edge Functions | **Band.** Invite email nahi jaata, Jira, MCP, CI token endpoint nahi chalte | Chalte hain |
| Storage (screenshots) | **Band** by default | Chalta hai, retention rules ke hisaab se purane files hat jaate hain |
| Realtime | Band | Chalta hai |
| Studio (database UI) | Band by default (port 54323 par on kar sakte ho) | Supabase dashboard |
| Daily cleanup (`apply_retention`) | Nahi chalta | `pg_cron` on ho toh roz 03:17 UTC, warna `purge-storage` Edge Function chalata hai |
| Email confirmation | On, 6-digit code ke saath | On |

Rule of thumb: **local mein jo kuch bhi todo, kuch nahi bigadta. Production mein har change asli logon par asar karta hai.**

## Local database kab use karna hai

| Kaam | Command |
| --- | --- |
| Database + extension + console ek saath, haath se try karne ke liye | `pnpm start` |
| Sirf database start / stop | `pnpm db:start` / `pnpm db:stop` (data bacha rehta hai) |
| Database ko khaali karke migrations dobara lagana | `pnpm db:reset` ⚠️ **saara local data mit jata hai** |
| Backend tests (sign-in, workspaces, access rules) | `pnpm test:e2e:backend` |
| Functional regression tests | `pnpm test:functional` ya console ka **Functional tests** page |
| Database ke rules ke unit tests (Docker nahi chahiye) | `pnpm test`, ye PGlite mein chalta hai (`supabase/tests/`) |

`pnpm start --cloud` production wale project ko use karta hai (`.env` se). Tests ko kabhi cloud par mat chalao: functional suite aur `scripts/e2e-env.mjs` dono localhost ke alawa kuch bhi use karne se mana kar dete hain.

## Schema kya hai

Dono jagah **ek hi schema** hona chahiye, kyunki dono ek hi `supabase/migrations/` folder se bante hain.

- `public` schema: workspaces, members, invites, test cases, reviews, suites, runs, scan reports, shared elements, reusable blocks, environments, page labels, activity log, workspace settings.
- `private` schema: andar ke helper functions aur tables (feature ids, disabled features, retention, storage trash). Ye API se bahar hai, sirf `security definer` functions use karte hain.
- **Row-level security (RLS)** har `public` table par on hai. Asli access rules database mein hain. Console ya extension mein kuch chhupa dene se koi protect nahi hota, sirf database protect karta hai ([Feature access](../feature-access.md)).
- Naya feature ho toh `private.features` mein ek row bhi chahiye, warna `set_feature` use mana kar deta hai.

```mermaid
erDiagram
  workspaces ||--o{ workspace_members : has
  workspaces ||--|| workspace_settings : has
  workspaces ||--o{ test_cases : has
  workspaces ||--o{ suites : has
  workspaces ||--o{ regression_runs : has
  workspaces ||--o{ activity_log : logs
```

## Migrations: local se production tak

Migration ek SQL file hai `supabase/migrations/<timestamp>_<naam>.sql`. Merge hui file ko **kabhi edit mat karo**, nayi file banao.

```mermaid
flowchart TD
  A["Nayi migration file likho<br/>(RLS ke saath)"] --> B["PGlite test likho<br/>supabase/tests/"]
  B --> C["pnpm test"]
  C --> D["Local DB par lagao<br/>pnpm db:reset ya psql"]
  D --> E["pnpm test:functional"]
  E --> F["PR mein likho: 'merge se pehle production par lagao'"]
  F --> G["Production par lagao<br/>SQL Editor ya db push"]
  G --> H["Migration list mein record dalo<br/>migration repair"]
  H --> I["Check: migration list --linked"]
```

### Production par lagane ke 4 steps

1. **SQL Editor kholo**: Supabase dashboard → project Bhramastra → **SQL Editor** → New query.
2. Migration file **poori copy karke paste karo**, **Run** dabao. "Success. No rows returned" aana chahiye.
3. **Record dalo**, kyunki SQL Editor database badalta hai par Supabase ki migration list update nahi karta:
   ```sh
   pnpm exec supabase migration repair --status applied <timestamp> --linked
   ```
   Production par badlav hone ki wajah se ye command confirmation maangti hai. Terminal mein khud chalao (agent mode mein ye ruk jaata hai).
4. **Check karo**:
   ```sh
   pnpm exec supabase migration list --linked
   ```
   Har migration ka **Local** aur **Remote**, dono column bhare hone chahiye.

Agar step 3 chhod diya, toh agla `supabase db push` wahi migration dobara chalane ki koshish karega aur "already exists" par ruk sakta hai.

### Local par kaise lagayein jab `supabase migration up` na chale

Agar local database mein doosri branch ki migrations lagi hon, toh `supabase migration up` `MigrationMissingLocalError` deta hai. Tab ek file seedhi lagao:

```sh
docker exec -i supabase_db_bhramastra psql -U postgres -v ON_ERROR_STOP=1 -q < supabase/migrations/<file>.sql
```

Ya `pnpm db:reset` chalao (ye local data mita deta hai).

## Dhyan rakhne wali baatein

| Galti | Nateeja | Kaise bachein |
| --- | --- | --- |
| Production migration SQL Editor se lagayi, repair nahi kiya | Agla `db push` atakta hai | Step 3 hamesha karo |
| Local mein migration lagi, production mein nahi | Naya feature production par error deta hai | PR mein "Before merging" likho, merge ke baad turant lagao |
| `supabase db reset --linked` chala diya | **Production ka poora database mit sakta hai** | Kabhi mat chalana. `pnpm db:reset` sirf local ko chhuta hai |
| Test ne data banaya aur chhoda | Local database mein kachra | Functional suite ka DisposalContext ye khud saaf karta hai |
| Account delete fail hona | Shared rows par `created_by` ka foreign key | `20261223100000` ke baad theek hai |
| `.env` ya `.env.*` print / commit | Production keys leak | Kabhi nahi padhna, kabhi commit nahi karna. Sirf `.env.example` |
| Production par `supabase db push` | Bina dekhe sab pending migrations lag jaati hain | Pehle `migration list --linked` se dekho kya pending hai |

## Kis cheez ke liye kahan dekhein

| Sawal | Jagah |
| --- | --- |
| Table aur columns kya hain | [Supabase backend](../supabase-backend.md) |
| Access rules aur feature switches | [Feature access](../feature-access.md) |
| Database aur functions ka setup | [Admin Console guide](../admin-console.md#set-up-the-database-and-functions) |
| Local database ke saath testing | [Testing](../testing.md#backend-e2e-against-a-local-supabase) |
| Functional tests console se chalana | [Functional regression suite](../../tests/functional-regression/README.md) |
