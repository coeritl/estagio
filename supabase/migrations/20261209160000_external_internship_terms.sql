begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('external-internship-terms', 'external-internship-terms', false, 5242880, array['application/pdf']);

create table public.external_internship_requests (
  id uuid primary key default gen_random_uuid(),
  protocol text not null unique default ('EXT-' || upper(gen_random_uuid()::text)),
  student_email text not null,
  student_name text not null,
  student_cpf text not null,
  course text not null,
  company_name text not null,
  agency_name text,
  term_number text,
  advisor_name text,
  internship_type text not null check (internship_type in ('Obrigatório', 'Não obrigatório')),
  start_date date not null,
  end_date date not null check (end_date >= start_date),
  total_hours integer not null check (total_hours between 1 and 10000),
  pdf_path text not null unique,
  status text not null default 'em_analise' check (status in ('em_analise','correcao_solicitada','aprovado')),
  review_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  internship_id uuid references public.internships(id) on delete set null,
  agreement_id text references public.internship_agreements(academic_agreement_id) on delete set null
);
create unique index external_request_pending_identity
  on public.external_internship_requests(student_email, student_cpf, lower(company_name), start_date)
  where status <> 'aprovado';
alter table public.external_internship_requests enable row level security;
revoke all on public.external_internship_requests from anon, authenticated;
grant select on public.external_internship_requests to authenticated;
grant all on public.external_internship_requests to service_role;
create policy "COERI consulta termos externos" on public.external_internship_requests
  for select to authenticated using (public.is_coeri_admin());
create policy "COERI baixa termos externos" on storage.objects for select to authenticated
  using (bucket_id = 'external-internship-terms' and public.is_coeri_admin());

alter table public.internships add column if not exists external_term_number text;
alter table public.internships add column if not exists external_agency_name text;
alter table public.internships add column if not exists external_agreement_id text references public.internship_agreements(academic_agreement_id) on delete set null;
alter table public.internships add column if not exists external_term_registered boolean not null default false;
alter table public.internships add column if not exists external_total_hours integer;

alter table public.email_notifications drop constraint if exists email_notifications_event_type_check;
alter table public.email_notifications add constraint email_notifications_event_type_check check (event_type in (
  'tce_recebido','tce_gerado','tce_correcao','estagio_concluido','previsao_termino','relatorio_parcial',
  'relatorios_recebidos','relatorio_correcao','orientador_pendencias','atraso_longo','convenio_renovacao',
  'termo_externo_revisado'
));

create function public.review_external_internship(
  p_id uuid, p_note text, p_existing uuid, p_agreement text,
  p_partial date, p_final date
) returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  r public.external_internship_requests%rowtype;
  existing public.internships%rowtype;
  concedente text;
  target uuid;
  notification_id uuid;
begin
  if not public.is_coeri_admin() then raise exception 'Acesso restrito à COERI.'; end if;
  select * into r from public.external_internship_requests where id = p_id for update;
  if not found or r.status <> 'em_analise' then raise exception 'Pedido indisponível para análise.'; end if;
  if p_note is not null then
    if length(btrim(p_note)) not between 5 and 2000 then raise exception 'Descreva a correção (5 a 2000 caracteres).'; end if;
    update public.external_internship_requests set status = 'correcao_solicitada',
      review_note = btrim(p_note), reviewed_at = now() where id = r.id;
  else
    perform pg_advisory_xact_lock(hashtextextended(r.student_cpf, 0));
    if p_agreement is not null then
      select external_institution into concedente from public.internship_agreements
        where academic_agreement_id = p_agreement and deleted_at is null;
      if not found then raise exception 'Convênio indisponível.'; end if;
    end if;
    if p_existing is not null then
      select * into existing from public.internships where id = p_existing and status = 'em_andamento'
        and regexp_replace(coalesce(student_cpf, ''), '\D', '', 'g') = r.student_cpf for update;
      if not found then raise exception 'Selecione um estágio ativo com o mesmo CPF.'; end if;
      if existing.external_term_registered then raise exception 'Esse estágio já tem um termo externo registrado.'; end if;
      if nullif(btrim(existing.student_email), '') is not null and lower(btrim(existing.student_email)) <> r.student_email then
        raise exception 'Confira o e-mail do estudante antes de vincular.';
      end if;
      target := existing.id;
    else
      if exists (select 1 from public.internships
        where status = 'em_andamento' and regexp_replace(coalesce(student_cpf, ''), '\D', '', 'g') = r.student_cpf) then
        raise exception 'Já há acompanhamento ativo para esse CPF. Revise e selecione o registro existente.';
      end if;
      insert into public.internships(student_name, student_cpf, student_email, course, company_name,
        start_date, expected_end_date, internship_type, advisor_name, partial_report_date, final_report_date)
      values(r.student_name, r.student_cpf, r.student_email, r.course, coalesce(concedente, r.company_name),
        r.start_date, r.end_date, r.internship_type, r.advisor_name, p_partial, coalesce(p_final, r.end_date))
      returning id into target;
    end if;
    update public.internships set student_email = r.student_email, external_term_registered = true,
      external_term_number = r.term_number, external_agency_name = r.agency_name,
      external_agreement_id = p_agreement, external_total_hours = r.total_hours,
      company_name = coalesce(concedente, company_name),
      partial_report_date = coalesce(p_partial, partial_report_date),
      final_report_date = coalesce(p_final, final_report_date, expected_end_date),
      advisor_name = coalesce(advisor_name, r.advisor_name)
      where id = target;
    update public.external_internship_requests set internship_id = target, agreement_id = p_agreement,
      status = 'aprovado', reviewed_at = now(), review_note = null where id = r.id;
  end if;
  insert into public.email_notifications(event_type, reference_key, recipient_email, student_name, subject, template_data)
  values ('termo_externo_revisado', r.id::text || ':' || gen_random_uuid()::text, r.student_email, r.student_name,
    case when p_note is null then 'Estágio com termo externo registrado' else 'Correção necessária no registro do estágio' end,
    jsonb_build_object('protocol', r.protocol, 'correctionNote', nullif(btrim(p_note), '')))
  returning id into notification_id;
  return notification_id;
end;
$$;
revoke all on function public.review_external_internship(uuid,text,uuid,text,date,date) from public;
grant execute on function public.review_external_internship(uuid,text,uuid,text,date,date) to authenticated;
commit;
