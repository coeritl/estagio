-- Estado do arquivamento dos PDFs de relatórios no Google Drive.
-- O storage_path permanece registrado para auditoria mesmo após a remoção do objeto.
alter table public.internship_report_submissions
  add column if not exists drive_file_id text,
  add column if not exists drive_file_url text,
  add column if not exists drive_archived_at timestamptz,
  add column if not exists drive_archive_error text;

create unique index if not exists internship_report_submissions_drive_file_idx
  on public.internship_report_submissions(drive_file_id)
  where drive_file_id is not null;

comment on column public.internship_report_submissions.drive_archived_at is
  'Preenchido somente após o Drive confirmar ID, MIME application/pdf e tamanho do arquivo.';
