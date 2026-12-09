alter table public.external_internship_requests
  alter column total_hours drop not null,
  add column supervisor_name text,
  add column supervisor_email text,
  add column supervisor_qualification text;
