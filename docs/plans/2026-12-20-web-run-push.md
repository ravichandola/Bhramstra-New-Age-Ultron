# Web run pickup: push instead of a 5 s poll: design brief

Size: L. Author: architect subagent and Claude, for the project owner. Status: built on `claude/admiring-babbage-f64v69`; see "What was built differently" at the end.

## Problem
While the side panel was open on a workspace, it called `claim_run_request` every 5 s to find runs queued in the Admin Console, even with nothing queued. Each call is a database write (it upserts `private.run_agents`, takes an advisory lock and runs the expiry `UPDATE`). That is load for every open panel, it shows as a stream of requests in the panel's network log, and a queued run still waited up to 5 s.

## Goals and non-goals
- Goal: with push working and nothing queued, the panel makes no requests.
- Goal: a queued run starts, and a cancel stops a run, within about 1 s.
- Goal: the console's "Your side panel is connected" stays correct.
- Goal: nothing breaks before the migration is applied or while Realtime is down.
- Non-goal: running requests while the panel is closed, or from the service worker.
- Non-goal: the console's own 3 s `run_queue` poll on **Run tests** (a later change).

## Constraints and assumptions
- `private.run_requests` and `private.run_agents` stay private; every write still goes through the definer RPCs.
- The MV3 worker can stop at any time, and `chrome.alarms` fire at most every 30 s, so the loop stays in the panel.
- `@supabase/supabase-js` ^2.120 supports private broadcast channels and presence with Realtime Authorization.
- Assumed without asking: the owner applies the migration in Supabase; the panel's fallback covers the time before.

## Approach
1. **Signal, not data.** An AFTER trigger on `private.run_requests` calls `realtime.send({kind, id}, 'run_request', 'runs:<workspace>:<person>', private => true)` on INSERT with status `queued` and when `cancel_requested` turns true on a running request. A Realtime fault is caught and ignored, so it never blocks queuing or cancelling.
2. **Who can listen.** Policies on `realtime.messages`: SELECT (broadcast and presence) and INSERT (presence only) for `authenticated` when the row's topic is `realtime.topic()` and `private.can_hear_runs(topic)` is true: the topic is `runs:<ws>:<auth.uid()>` and the caller has a role in `<ws>`. No policy allows a client broadcast.
3. **Panel.** `src/features/regression/runPickup.ts` is a pure scheduler with one `setTimeout` chain. `nextDelay`: 5 s while a run is going; after errors 30 s doubling to 5 min with ±20% jitter; push down 30 s (60 s hidden); push up and idle, no timer. `wake()` ticks at once, merging wakes within 1 s. `webRunner.tick()` returns `'idle' | 'active' | 'error'`.
4. **Wakes.** Mount, channel `SUBSCRIBED` (covers anything missed), a broadcast, `visibilitychange` to visible, `online`.
5. **Channel.** `supabaseRunQueue.listen` joins the private topic, passes broadcasts on as wakes and channel status as push up or down, and tracks presence.
6. **Console.** `RunRequestRepository.watchRunner` watches presence on the same topic; `isListening(view, live)` is true when present, or when the panel asked in the last 90 s (a panel without push).

## Alternatives considered
| Option | Why not |
| --- | --- |
| Public mirror table and `postgres_changes` with owner-only RLS | Duplicates private state and opens a table that is private by design; delete events skip RLS. |
| Public view and `postgres_changes` | Realtime does not stream views. |
| Keep polling, slower and only while visible | Still requests with nothing to do, and 15 to 30 s pickup. |
| The console messages the extension directly (`externally_connectable`) | Only works with the console in the same Chrome profile; widens the extension's surface. |
| The loop in the service worker | The worker stops; alarms fire at most every 30 s; the runner needs the panel's stores. |
| `seen_at` as the console's heartbeat (poll every 30 s) | Needs a periodic request, which is what this removes; presence is exact and free. |

## Failure modes
- **Migration not applied, token refused, Realtime down:** the channel reports `CHANNEL_ERROR`, `TIMED_OUT` or `CLOSED`; the panel polls every 30 s (60 s hidden). The console falls back to the 90 s `seen_at` rule.
- **A broadcast lost while the channel looks healthy:** the request waits until the panel is focused, comes online or rejoins; it expires after 30 minutes as before. This is the one case that used to heal in 5 s.
- **RPC errors:** backoff 30 s to 5 min, reset on success; during a run the 5 s tick continues so the run's heartbeat does not expire.
- **Two panels:** `claim_run_request`'s lock and `status = 'running'` check let only one claim.
- **Hidden panel during a run:** Chrome may slow the 5 s tick to about 60 s, inside the 2-minute heartbeat expiry (as before).

## Security and privacy
The topic holds the person's id and the policy checks it against `auth.uid()` and their workspace role, so no one else can hear or join it. The payload is `{kind, id}`. Clients cannot broadcast on it. The tables stay private. No new extension permission.

## Testing
- PGlite (`supabase/tests/runRequestPush.test.ts`, with a Realtime stub in `supabase/tests/db.ts`): what the trigger sends; who may hear or be present; malformed topics; a member who left; Realtime failing.
- Unit: `runPickup.test.ts` (every delay branch, wakes, merging, backoff reset, stop), `webRunner.test.ts` (outcomes), `useWebRuns.test.ts` (wiring with and without push), `src/backend/__tests__/runQueue.test.ts` (the channel), `web/src/infrastructure/supabase/runRequestRepository.test.ts` (presence), `web/src/domain/runRequests.test.ts`, `web/src/__tests__/admin.test.tsx` (the pill).
- Not covered here: the real WebSocket join, presence and token refresh against Supabase. Checked by hand after the migration is applied.

## Rollback
Revert the client commits: the panel goes back to polling. To remove the backend part, add a migration that drops the trigger, `private.signal_run_request`, `private.can_hear_runs` and the two policies; clients fall back by themselves.

## What was built differently
- The brief proposed keeping a 30 s idle poll as the heartbeat. At the owner's request there is no idle poll when push works; the console uses presence instead, with the 90 s `seen_at` rule only as a fallback.
- The migration is `20261225090000_run_request_push.sql`: `20261220090000` was already taken.
