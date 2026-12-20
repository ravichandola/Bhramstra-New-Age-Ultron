-- Push for the run queue (docs/web-runs-design.md): the side panel stops polling claim_run_request.
-- Run this after 20261224120000_pdf_checks.sql.
--
-- When a run is queued or a cancel is asked for, a trigger sends a Realtime broadcast on the private topic
-- runs:<workspace>:<person>. It carries ids only; the panel still claims through claim_run_request, so every
-- rule of the queue stays where it is. The tables stay private. Only that person, while a member of the
-- workspace, may hear the topic or be present on it (the panel tracks presence there so the console can say
-- whether it is listening). Nobody can broadcast on it from a client.
--
-- Without this migration, or if Realtime is down, the panel falls back to asking every 30 seconds.

-- True when the topic is runs:<workspace>:<the caller> and the caller is a member of that workspace.
-- Lowercase only, as the trigger sends it: a topic nobody sends on is refused, so the panel falls back to polling.
create function private.can_hear_runs(p_topic text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts text[];
begin
  if auth.uid() is null or p_topic is null
     or p_topic !~ '^runs:[0-9a-f-]{36}:[0-9a-f-]{36}$' then
    return false;
  end if;
  v_parts := string_to_array(p_topic, ':');
  return v_parts[3]::uuid = auth.uid()
     and private.my_role(v_parts[2]::uuid) is not null;
exception when invalid_text_representation then
  return false;
end $$;

revoke all on function private.can_hear_runs(text) from public, anon;
grant execute on function private.can_hear_runs(text) to authenticated;

-- A hint, never a gate: a Realtime fault must not stop a run being asked for or cancelled.
create function private.signal_run_request() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_kind text;
begin
  if tg_op = 'INSERT' and new.status = 'queued' then
    v_kind := 'queued';
  -- A waiting request is cancelled outright; only a running one needs the panel to stop.
  elsif tg_op = 'UPDATE' and new.cancel_requested and not old.cancel_requested and old.status = 'running' then
    v_kind := 'cancel';
  else
    return null;
  end if;
  begin
    perform realtime.send(
      jsonb_build_object('kind', v_kind, 'id', new.id),
      'run_request',
      'runs:' || new.workspace_id::text || ':' || new.requested_by::text,
      true
    );
  exception when others then
    null;
  end;
  return null;
end $$;

revoke all on function private.signal_run_request() from public, anon, authenticated;

create trigger run_requests_signal
  after insert or update of cancel_requested on private.run_requests
  for each row execute function private.signal_run_request();

-- Realtime asks these policies when a client joins a private channel: SELECT to hear broadcasts and
-- presence, INSERT to track presence. There is no policy that lets a client broadcast on a runs: topic.
do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute $p$
      create policy "hear own run queue" on realtime.messages
        for select to authenticated
        using (
          extension in ('broadcast', 'presence')
          and realtime.messages.topic = (select realtime.topic())
          and private.can_hear_runs((select realtime.topic()))
        )
    $p$;
    execute $p$
      create policy "be present on own run queue" on realtime.messages
        for insert to authenticated
        with check (
          extension = 'presence'
          and realtime.messages.topic = (select realtime.topic())
          and private.can_hear_runs((select realtime.topic()))
        )
    $p$;
  end if;
end $$;
