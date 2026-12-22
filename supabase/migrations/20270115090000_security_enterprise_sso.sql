-- SEC-02: Enterprise SSO provider binding, SSO-only policy checks and deprovisioning.
-- Live federation remains unavailable until customer tenant validation succeeds.
-- Never links accounts or grants membership based solely on matching email domain.

create table private.security_sso_configs (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  provider_id text check (provider_id is null or char_length(provider_id) between 1 and 128),
  allowed_callback_origins text[] not null default '{}',
  state text not null default 'unconfigured' check (state in ('unconfigured', 'configured', 'tested', 'enforced')),
  sso_only boolean not null default false,
  recovery_verified boolean not null default false,
  updated_at timestamptz not null default clock_timestamp(),
  check (not sso_only or (state in ('tested', 'enforced') and recovery_verified and provider_id is not null and cardinality(allowed_callback_origins) > 0))
);

create table private.security_sso_bindings (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  provider_id text not null check (char_length(provider_id) between 1 and 128),
  subject text not null check (char_length(subject) between 1 and 256),
  user_id uuid not null references auth.users(id) on delete cascade,
  active boolean not null default true,
  created_at timestamptz not null default clock_timestamp(),
  deprovisioned_at timestamptz,
  primary key (workspace_id, provider_id, subject),
  unique (workspace_id, user_id)
);

alter table private.security_sso_configs enable row level security;
alter table private.security_sso_bindings enable row level security;
revoke all on private.security_sso_configs, private.security_sso_bindings from public, anon, authenticated, service_role;

create function public.security_sso_status(p_workspace uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c private.security_sso_configs;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '28000'; end if;
  if private.my_role(p_workspace) is null then
    return jsonb_build_object('state', 'unavailable', 'reasonCode', 'not_found');
  end if;
  select * into c from private.security_sso_configs where workspace_id = p_workspace;
  if not found then
    return jsonb_build_object(
      'state', 'unconfigured',
      'ssoOnly', false,
      'recoveryVerified', false,
      'providerConfigured', false,
      'liveValidation', 'pending'
    );
  end if;
  return jsonb_build_object(
    'state', c.state,
    'ssoOnly', c.sso_only,
    'recoveryVerified', c.recovery_verified,
    'providerConfigured', c.provider_id is not null,
    'liveValidation', 'pending'
  );
end $$;
revoke all on function public.security_sso_status(uuid) from public, anon;
grant execute on function public.security_sso_status(uuid) to authenticated;

-- Server-side decision verifying provider/subject binding and SSO-only policy.
-- Password sessions cannot access an SSO-only workspace. Email domain alone grants nothing.
create function public.security_sso_check_access(
  p_workspace uuid,
  p_provider text,
  p_subject text,
  p_auth_method text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c private.security_sso_configs;
  b private.security_sso_bindings;
  v_req uuid := gen_random_uuid();
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '28000'; end if;
  if p_auth_method is null or p_auth_method <> all(array['saml', 'oidc', 'password']) then
    return jsonb_build_object('allowed', false, 'reasonCode', 'method_unknown', 'requestId', v_req);
  end if;
  select * into c from private.security_sso_configs where workspace_id = p_workspace;
  if not found or c.state = 'unconfigured' then
    return jsonb_build_object('allowed', false, 'reasonCode', 'sso_unconfigured', 'requestId', v_req);
  end if;
  if c.sso_only and p_auth_method = 'password' then
    perform private.security_audit(p_workspace, 'policy.manage', null, 'DENY', 'role_denied', v_req);
    return jsonb_build_object('allowed', false, 'reasonCode', 'sso_required', 'requestId', v_req);
  end if;
  if p_provider is distinct from c.provider_id then
    perform private.security_audit(p_workspace, 'policy.manage', null, 'DENY', 'role_denied', v_req);
    return jsonb_build_object('allowed', false, 'reasonCode', 'provider_mismatch', 'requestId', v_req);
  end if;
  select * into b from private.security_sso_bindings
   where workspace_id = p_workspace and provider_id = p_provider and subject = p_subject;
  if not found or not b.active or b.user_id is distinct from auth.uid() then
    perform private.security_audit(p_workspace, 'policy.manage', null, 'DENY', 'not_found', v_req);
    return jsonb_build_object('allowed', false, 'reasonCode', 'binding_missing', 'requestId', v_req);
  end if;
  if not exists (select 1 from public.workspace_members where workspace_id = p_workspace and user_id = b.user_id) then
    perform private.security_audit(p_workspace, 'policy.manage', null, 'DENY', 'not_found', v_req);
    return jsonb_build_object('allowed', false, 'reasonCode', 'membership_inactive', 'requestId', v_req);
  end if;
  perform private.security_audit(p_workspace, 'policy.manage', b.user_id, 'ALLOW', 'allowed', v_req);
  return jsonb_build_object('allowed', true, 'reasonCode', 'allowed', 'requestId', v_req);
end $$;
revoke all on function public.security_sso_check_access(uuid, text, text, text) from public, anon;
grant execute on function public.security_sso_check_access(uuid, text, text, text) to authenticated;

-- Deprovisions a federated member's binding and membership atomically under privileged action proof.
create function public.security_sso_deprovision(p_workspace uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace, array['owner', 'admin']::public.workspace_role[]);
  perform private.security_require_action(p_workspace, 'membership.manage', p_user);
  update private.security_sso_bindings
     set active = false, deprovisioned_at = clock_timestamp()
   where workspace_id = p_workspace and user_id = p_user and active;
  perform private.security_audit(p_workspace, 'membership.manage', p_user, 'ALLOW', 'allowed', gen_random_uuid());
end $$;
revoke all on function public.security_sso_deprovision(uuid, uuid) from public, anon;
grant execute on function public.security_sso_deprovision(uuid, uuid) to authenticated;
