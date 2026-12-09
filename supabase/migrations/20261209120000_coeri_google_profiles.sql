begin;

create table public.coeri_substitute_profiles (
  email text primary key check (email ~ '^[a-z0-9._%+\-]+@ifms[.]edu[.]br$' and email <> 'coeri.tl@ifms.edu.br'),
  full_name text not null check (char_length(btrim(full_name)) between 3 and 180),
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.coeri_substitute_profiles enable row level security;
revoke all on public.coeri_substitute_profiles from public, anon, authenticated;

create function public.is_ifms_google_session()
returns boolean language sql stable security definer set search_path = ''
as $$
  select lower(coalesce(auth.jwt()->>'email', '')) ~ '^[^@[:space:]]+@ifms[.]edu[.]br$'
    and exists (
      select 1 from jsonb_array_elements(coalesce(auth.jwt()->'amr', '[]'::jsonb)) method
      where method->>'method' = 'oauth'
    )
    and exists (
      select 1 from auth.identities identity
      where identity.user_id = auth.uid() and identity.provider = 'google'
        and identity.identity_data->>'email_verified' = 'true'
        and lower(identity.identity_data->>'email') = lower(auth.jwt()->>'email')
    );
$$;

create function public.is_coeri_owner()
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.is_ifms_google_session()
    and lower(auth.jwt()->>'email') = 'coeri.tl@ifms.edu.br';
$$;

create or replace function public.is_coeri_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.is_coeri_owner()
    or exists (select 1 from public.admin_users where user_id = auth.uid())
    or (public.is_ifms_google_session() and exists (
      select 1 from public.coeri_substitute_profiles
      where email = lower(auth.jwt()->>'email') and is_active
    ));
$$;

create function public.list_coeri_substitutes()
returns table(email text, full_name text, is_active boolean)
language sql stable security definer set search_path = ''
as $$
  select p.email, p.full_name, p.is_active from public.coeri_substitute_profiles p
  where public.is_coeri_owner()
  order by p.full_name, p.email;
$$;

create function public.save_coeri_substitute(p_email text, p_full_name text, p_active boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_coeri_owner() then
    raise exception 'Somente a conta titular da COERI pode gerenciar substitutos.';
  end if;
  insert into public.coeri_substitute_profiles(email, full_name, is_active)
  values (lower(btrim(p_email)), btrim(p_full_name), p_active)
  on conflict (email) do update
  set full_name = excluded.full_name, is_active = excluded.is_active, updated_at = now();
end;
$$;

create or replace function public.get_coordination_profile()
returns table(coordination_name text, email text, courses text[], must_change_password boolean)
language sql stable security definer set search_path = ''
as $$
  select min(a.coordination_name), lower(a.email), array_agg(a.course_key order by a.course_key),
    bool_or(a.must_change_password) and not public.is_ifms_google_session()
  from public.course_coordination_access a
  where lower(a.email) = lower(coalesce(auth.jwt()->>'email', '')) and a.is_active
  group by lower(a.email);
$$;

revoke all on function public.is_ifms_google_session(), public.is_coeri_owner(),
  public.list_coeri_substitutes(), public.save_coeri_substitute(text,text,boolean) from public;
grant execute on function public.is_coeri_owner(), public.list_coeri_substitutes(),
  public.save_coeri_substitute(text,text,boolean) to authenticated;

commit;
