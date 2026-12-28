create table if not exists public.login_attempt_lockouts (
  email text primary key,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.login_attempt_lockouts enable row level security;

create or replace function public.check_login_lockout(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_row public.login_attempt_lockouts%rowtype;
begin
  select * into v_row
  from public.login_attempt_lockouts
  where email = v_email;

  if v_row.email is not null and v_row.locked_until is not null
     and v_row.locked_until > now() then
    return jsonb_build_object(
      'locked', true,
      'locked_until', v_row.locked_until,
      'failed_attempts', v_row.failed_attempts
    );
  end if;

  return jsonb_build_object('locked', false, 'failed_attempts', coalesce(v_row.failed_attempts, 0));
end;
$$;

create or replace function public.record_failed_login(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_attempts integer;
begin
  insert into public.login_attempt_lockouts (email, failed_attempts, locked_until, updated_at)
  values (v_email, 1, null, now())
  on conflict (email) do update
  set failed_attempts = case
        when public.login_attempt_lockouts.locked_until is not null
             and public.login_attempt_lockouts.locked_until > now()
          then public.login_attempt_lockouts.failed_attempts
        when public.login_attempt_lockouts.locked_until is not null
             and public.login_attempt_lockouts.locked_until <= now()
          then 1
        else public.login_attempt_lockouts.failed_attempts + 1
      end,
      locked_until = case
        when public.login_attempt_lockouts.locked_until is not null
             and public.login_attempt_lockouts.locked_until > now()
          then public.login_attempt_lockouts.locked_until
        when public.login_attempt_lockouts.locked_until is not null
             and public.login_attempt_lockouts.locked_until <= now()
          then null
        when public.login_attempt_lockouts.failed_attempts + 1 >= 3
          then now() + interval '20 minutes'
        else null
      end,
      updated_at = now()
  returning failed_attempts into v_attempts;

  if v_attempts >= 3 then
    update public.login_attempt_lockouts
    set failed_attempts = 3
    where email = v_email;
  end if;

  return public.check_login_lockout(v_email);
end;
$$;

create or replace function public.reset_failed_logins(p_email text)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.login_attempt_lockouts
  where email = lower(btrim(coalesce(p_email, '')));
$$;

revoke execute on function public.check_login_lockout(text) from public, anon, authenticated;
revoke execute on function public.record_failed_login(text) from public, anon, authenticated;
revoke execute on function public.reset_failed_logins(text) from public, anon, authenticated;
grant execute on function public.check_login_lockout(text) to service_role;
grant execute on function public.record_failed_login(text) to service_role;
grant execute on function public.reset_failed_logins(text) to service_role;
