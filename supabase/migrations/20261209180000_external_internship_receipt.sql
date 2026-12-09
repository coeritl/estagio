begin;
alter table public.email_notifications drop constraint if exists email_notifications_event_type_check;
alter table public.email_notifications add constraint email_notifications_event_type_check check (event_type in (
  'tce_recebido','tce_gerado','tce_correcao','estagio_concluido','previsao_termino','relatorio_parcial',
  'relatorios_recebidos','relatorio_correcao','orientador_pendencias','atraso_longo','convenio_renovacao',
  'termo_externo_revisado','termo_externo_recebido'
));

create function public.queue_external_internship_receipt()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.email_notifications(event_type, reference_key, recipient_email, student_name, subject, template_data)
  values ('termo_externo_recebido', new.id::text, new.student_email, new.student_name,
    'Pedido de registro de estágio recebido', jsonb_build_object('protocol', new.protocol))
  on conflict (event_type, reference_key) do nothing;
  return new;
end;
$$;
revoke all on function public.queue_external_internship_receipt() from public;
create trigger external_internship_receipt after insert on public.external_internship_requests
for each row execute function public.queue_external_internship_receipt();
commit;
