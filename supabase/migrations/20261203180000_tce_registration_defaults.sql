create table if not exists public.internship_year_sequences (
  year integer primary key,
  last_number bigint not null check (last_number >= 0)
);

alter table public.internship_year_sequences enable row level security;
revoke all on public.internship_year_sequences from anon, authenticated;

insert into public.internship_year_sequences (year, last_number)
select split_part(internship_number, '/', 2)::integer,
       max(split_part(internship_number, '/', 1)::bigint)
from public.internships
where internship_number ~ '^[0-9]{1,9}/[0-9]{4}$'
group by 1
on conflict (year) do update
set last_number = greatest(internship_year_sequences.last_number, excluded.last_number);

create or replace function public.tce_internship_last_number(p_year integer)
returns bigint
language sql stable security definer set search_path = public
as $$
  select greatest(
    coalesce((select last_number from public.internship_year_sequences where year = p_year), 0),
    coalesce((
      select max(split_part(internship_number, '/', 1)::bigint)
      from public.internships
      where internship_number ~ ('^[0-9]{1,9}/' || p_year || '$')
    ), 0)
  );
$$;
revoke all on function public.tce_internship_last_number(integer) from public, anon, authenticated;

create or replace function public.tce_registration_defaults(p_request_id uuid)
returns table(internship_number text, partial_date date, final_date date)
language plpgsql stable security definer set search_path = public
as $$
declare
  request_row public.tce_requests%rowtype;
  registration_year integer := extract(year from now() at time zone 'America/Cuiaba');
  next_number text;
begin
  if not public.is_coeri_admin() then raise exception 'Acesso não autorizado'; end if;
  select * into strict request_row from public.tce_requests where id = p_request_id;
  next_number := (public.tce_internship_last_number(registration_year) + 1)::text;
  return query select lpad(next_number, greatest(3, length(next_number)), '0') || '/' || registration_year,
    case when request_row.expected_end_date >= request_row.start_date
      then request_row.start_date + ((request_row.expected_end_date - request_row.start_date + 1) / 2)
    end,
    request_row.expected_end_date + 5;
end;
$$;
revoke all on function public.tce_registration_defaults(uuid) from public, anon;
grant execute on function public.tce_registration_defaults(uuid) to authenticated;

create or replace function public.register_tce_with_defaults(
  p_request_id uuid,
  p_internship_number text,
  p_partial_report_date date,
  p_final_report_date date,
  p_insurance_provider text
)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  registration_year integer := extract(year from now() at time zone 'America/Cuiaba');
  number_text text := nullif(trim(p_internship_number), '');
  number_value bigint;
  defaults record;
  registered uuid;
begin
  if not public.is_coeri_admin() then raise exception 'Acesso não autorizado'; end if;
  if number_text is not null then
    if number_text !~ '^[0-9]{1,9}/[0-9]{4}$' or split_part(number_text, '/', 1)::bigint = 0 then
      raise exception 'Use um número no formato 001/2026.';
    end if;
    registration_year := split_part(number_text, '/', 2)::integer;
  end if;
  perform pg_advisory_xact_lock(18462, registration_year);
  select * into strict defaults from public.tce_registration_defaults(p_request_id);

  if number_text is null then
    number_text := defaults.internship_number;
  end if;
  number_value := split_part(number_text, '/', 1)::bigint;
  number_text := lpad(number_value::text, greatest(3, length(number_value::text)), '0') || '/' || registration_year;
  if exists (
    select 1 from public.internships
    where internship_number ~ ('^0*' || number_value || '/' || registration_year || '$')
  ) then
    raise unique_violation using message = 'Já existe um estágio com esse número.';
  end if;

  registered := public.process_tce_request(
    p_request_id, number_text,
    coalesce(p_partial_report_date, defaults.partial_date),
    coalesce(p_final_report_date, defaults.final_date), p_insurance_provider
  );
  insert into public.internship_year_sequences (year, last_number)
  values (registration_year, number_value)
  on conflict (year) do update
  set last_number = greatest(internship_year_sequences.last_number, excluded.last_number);
  return registered;
end;
$$;
revoke all on function public.register_tce_with_defaults(uuid,text,date,date,text) from public, anon;
grant execute on function public.register_tce_with_defaults(uuid,text,date,date,text) to authenticated;
