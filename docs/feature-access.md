# Switching features on and off per person

Owners and admins choose what each person can use: **Admin Console → Features**, pick the person, flip the
switches. Everything is on until switched off. The owner's features can only be changed by the owner.

| Feature | Off means |
| --- | --- |
| Record, Review, Export, Repository, Scan, Metrics | The extension tab is hidden |
| Bulk authorize | The bulk button is hidden in the extension and the console |
| API import | The Import API button (in Review) is hidden |
| API suites | The suite segment and console page are hidden; the database refuses sharing and reading |
| AI tester | The AI Tester view in Scan is hidden |
| Test runs, Run reports, Connectors | The console page is hidden |

Turning off a tab also hides what lives in it: Import API needs Review, API suites in the extension need
Repository.

```mermaid
sequenceDiagram
  actor A as Admin
  participant C as Admin Console
  participant DB as Supabase
  participant E as Extension
  A->>C: switch Scan off for Asha
  C->>DB: set_feature (owner/admin only, logged)
  E->>DB: my_features (on opening or returning to the panel)
  DB-->>E: ["scan"]
  E->>E: hide the tab, remember the answer for offline use
```

**This controls what people see; it is not a security boundary.** Apart from API suites, the database still
allows what the person's role allows, and someone working signed out or without a workspace has everything.
To stop someone changing shared data, change their role or remove them.

Setup: run `supabase/migrations/20261221090000_features_and_api_suites.sql` once, then ship the extension and
console built from the same code. Without it everything stays on.

A new feature is one entry in `src/shared/featureCatalog.ts`, plus hiding it where it is drawn
(`useFeature(id)` in the extension, `feature` in `web/src/app/pages.ts`).
