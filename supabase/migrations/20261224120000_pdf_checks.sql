-- PDF checks: allow the 'pdf' check kind, with a bounded, well-formed payload. Keeps every kind allowed so far.
-- Must be applied before the pull request is merged: until then submitting a case with a PDF check is refused.
create or replace function private.validate_case_for_submit(p_title text, p_steps jsonb)
returns void
language plpgsql immutable as $$
declare
  v_included integer := 0;
  v_step jsonb;
  v_assertion text;
  v_val text;
begin
  if btrim(coalesce(p_title, '')) = '' then
    raise exception 'Write a summary of what is being tested before submitting.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) = 0 then
    raise exception 'Keep at least one step before submitting.' using errcode = '22023';
  end if;

  for v_step in select * from jsonb_array_elements(p_steps) loop
    if coalesce((v_step ->> 'included')::boolean, true) then
      v_included := v_included + 1;
      if btrim(coalesce(v_step ->> 'expected', '')) = '' and (v_step ->> 'assertion') is null then
        raise exception 'Every included step needs an expected result or automated check.' using errcode = '22023';
      end if;
      v_assertion := v_step ->> 'assertion';
      if v_assertion is not null then
        if v_assertion not in ('visible', 'hidden', 'enabled', 'text_equals', 'text_contains', 'url_matches', 'count', 'table', 'pdf') then
          raise exception 'Unsupported assertion kind: %.', v_assertion using errcode = '22023';
        end if;
        if v_assertion = 'table' then
          if jsonb_typeof(v_step -> 'table') is distinct from 'object'
             or (v_step -> 'table' -> 'check' ->> 'type') is null
             or (v_step -> 'table' -> 'check' ->> 'type') not in ('rowCount', 'row', 'cell', 'column', 'sorted') then
            raise exception 'A table check needs a valid table payload.' using errcode = '22023';
          end if;
          if length((v_step -> 'table')::text) > 20000 then
            raise exception 'The table check is too large.' using errcode = '22023';
          end if;
        end if;
        if v_assertion = 'pdf' then
          if jsonb_typeof(v_step -> 'pdf') is distinct from 'object'
             or (v_step -> 'pdf' -> 'check' ->> 'type') is null
             or (v_step -> 'pdf' -> 'check' ->> 'type') not in ('text', 'pageCount', 'fileName') then
            raise exception 'A PDF check needs a valid PDF payload.' using errcode = '22023';
          end if;
          if length((v_step -> 'pdf')::text) > 4000 then
            raise exception 'The PDF check is too large.' using errcode = '22023';
          end if;
        end if;
        if v_assertion in ('text_equals', 'text_contains', 'url_matches', 'count') then
          v_val := btrim(coalesce(v_step ->> 'assertValue', ''));
          if v_val = '' then
            raise exception 'Automated check "%" needs an expected value.', v_assertion using errcode = '22023';
          end if;
          if v_assertion = 'count' and v_val !~ '^\d+$' then
            raise exception 'Item count check must be a non-negative whole number.' using errcode = '22023';
          end if;
        end if;
      end if;
    end if;
  end loop;

  if v_included = 0 then
    raise exception 'Include at least one step before submitting for review.' using errcode = '22023';
  end if;
end $$;

revoke all on function private.validate_case_for_submit(text, jsonb) from public;
