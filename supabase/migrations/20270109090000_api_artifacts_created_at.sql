-- Retention cleanup (api_retention_cleanup, migration 20270102090000) deletes kept artifacts older than each workspace's
-- setting by their creation time. The table the runs migration created has no such column, so the cleanup failed with
-- "column created_at does not exist". This adds it. Existing rows get the time this runs, which only means they are
-- kept for one full retention period from now. No policy changes: the table stays closed to people.

alter table private.api_artifacts add column if not exists created_at timestamptz not null default now();
