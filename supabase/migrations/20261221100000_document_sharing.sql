-- Universal Sharing & Communication: secure links, share history, email BCC/forward,
-- share settings and reusable templates.
--
-- NOT APPLIED to production — written and tested against an isolated database only.
-- Additive: no existing table loses data; existing email_outbound_sends rows are untouched.
-- Rollback: rollback/20261221100000_document_sharing.rollback.sql
--
-- Design notes
--  * Secure links: a 256-bit random token is generated in the database and returned ONCE;
--    only its sha256 is stored. The PDF snapshot lives in the PRIVATE bucket
--    'shared-documents' (org-prefixed path) with its sha256, so the exact version shared is
--    preserved and tamper-evident. The public endpoint is the 'share-link' Edge Function
--    (service role); nothing here makes a bucket public.
--  * History: document_shares only ever stores "initiated"/"link_created" facts. The status
--    shown to users (Sending / Sent / Failed / Link Revoked / Link Expired) is COMPUTED in the
--    view from the real outbound-email row or the link row, so an external WhatsApp share can
--    never be recorded as "Sent", and "Delivered" is never produced (no confirmation source).
--  * Permissions: per-document module actions that already exist (invoices.share, ...) gate
--    sharing; three new actions on module 'document_sharing' gate link create / revoke /
--    history. Seeded with NO role grants (admins bypass), exactly like email.send.

-- ---------------------------------------------------------------- permissions
insert into public.permissions (module, action) values
  ('document_sharing', 'link_create'),
  ('document_sharing', 'link_revoke'),
  ('document_sharing', 'history_view')
on conflict (module, action) do nothing;

-- ---------------------------------------------------------------- settings
create table public.share_settings (
  organization_id uuid primary key default current_organization_id(),
  link_expiry_days integer not null default 7 check (link_expiry_days between 1 and 90),
  -- {"invoice": "<email_accounts.id>", "quotation": "...", "drawing": "...", "default": "..."}
  sender_defaults jsonb not null default '{}'::jsonb,
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.share_settings enable row level security;
create policy share_settings_select on public.share_settings for select
  using (organization_id = current_organization_id());
create policy share_settings_insert on public.share_settings for insert
  with check (organization_id = current_organization_id() and has_permission('settings', 'edit'));
create policy share_settings_update on public.share_settings for update
  using (organization_id = current_organization_id() and has_permission('settings', 'edit'))
  with check (organization_id = current_organization_id());

-- ---------------------------------------------------------------- templates
create table public.communication_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default current_organization_id(),
  created_by uuid not null default auth.uid(),
  name text not null check (length(btrim(name)) > 0),
  doc_type text,                       -- null = any document type
  subject text not null default '',
  body_text text not null default '',  -- {{doc_type}} {{doc_number}} {{customer}} {{amount}} {{company}} {{link}}
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.communication_templates enable row level security;
create policy communication_templates_all on public.communication_templates for all
  using (organization_id = current_organization_id() and has_permission('email', 'send'))
  with check (organization_id = current_organization_id() and has_permission('email', 'send'));

-- ---------------------------------------------------------------- doc type -> permission
-- Strict allow-list: an unknown type is refused. Returns the module that gates the document.
create or replace function public.share_doc_module(p_doc_type text)
returns text language sql immutable set search_path = public as $$
  select case p_doc_type
    when 'invoice' then 'invoices'
    when 'ewaybill' then 'invoices'
    when 'quotation' then 'quotations'
    when 'delivery_challan' then 'delivery_challans'
    when 'company_po' then 'company_po'
    when 'customer_po' then 'projects'
    when 'project_report' then 'projects'
    when 'payment_receipt' then 'payments'
    when 'statement' then 'ledger'
    when 'drawing' then 'drawing_editor'
    when 'export_report' then 'export_engine'
    when 'inspection_report' then 'inspection_sheets'
    else null
  end
$$;

-- Does the caller hold the permission this method needs on this document type?
-- download/print use the module's own download/print action, everything else 'share';
-- modules that have no such action fall back to 'view'.
create or replace function public.share_allowed(p_doc_type text, p_method text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare m text := public.share_doc_module(p_doc_type); a text;
begin
  if m is null then return false; end if;
  a := case when p_method in ('download', 'print') then p_method
            when p_method = 'export' then 'export' else 'share' end;
  if not exists (select 1 from public.permissions where module = m and action = a) then
    a := case when p_method in ('download', 'print') and exists
                (select 1 from public.permissions where module = m and action = 'export') then 'export'
              else 'view' end;
  end if;
  return public.has_permission(m, a);
end $$;

-- ---------------------------------------------------------------- secure links
create table public.shared_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default current_organization_id(),
  created_by uuid not null default auth.uid(),
  token_hash text not null unique,
  doc_type text not null,
  doc_id text not null,
  doc_number text,
  storage_path text not null unique,
  file_name text not null,
  content_type text not null default 'application/pdf',
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 20971520),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_by uuid,
  access_count integer not null default 0,
  last_accessed_at timestamptz,
  created_at timestamptz not null default now()
);
create index shared_links_org_doc_idx on public.shared_links (organization_id, doc_type, doc_id);

create table public.shared_link_accesses (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.shared_links(id) on delete cascade,
  organization_id uuid not null,
  accessed_at timestamptz not null default now(),
  action text not null check (action in ('view', 'download')),
  outcome text not null check (outcome in ('ok', 'expired', 'revoked', 'missing_file', 'integrity_failed')),
  user_agent text
);
create index shared_link_accesses_link_idx on public.shared_link_accesses (link_id, accessed_at desc);

alter table public.shared_links enable row level security;
alter table public.shared_link_accesses enable row level security;
-- Reads only; every write goes through the SECURITY DEFINER functions below (or the Edge Function).
create policy shared_links_select on public.shared_links for select
  using (organization_id = current_organization_id()
         and (created_by = auth.uid() or has_permission('document_sharing', 'history_view')));
create policy shared_link_accesses_select on public.shared_link_accesses for select
  using (organization_id = current_organization_id()
         and (has_permission('document_sharing', 'history_view')
              or exists (select 1 from public.shared_links l where l.id = link_id and l.created_by = auth.uid())));

-- Creates the link row and returns the one-time token. The caller then uploads the PDF to
-- storage_path (storage policy below only allows that exact path, by the creator).
create or replace function public.create_shared_link(
  p_doc_type text, p_doc_id text, p_doc_number text, p_file_name text,
  p_content_type text, p_size_bytes bigint, p_sha256 text, p_expiry_days integer default null
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  org uuid := public.current_organization_id();
  days integer; token text; lid uuid := gen_random_uuid(); path text; exp timestamptz;
  safe_name text := regexp_replace(coalesce(nullif(btrim(p_file_name), ''), 'document.pdf'), '[^A-Za-z0-9._-]+', '_', 'g');
begin
  if org is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if not public.has_permission('document_sharing', 'link_create') or not public.share_allowed(p_doc_type, 'link') then
    raise exception 'You do not have permission to create a secure link for this document' using errcode = '42501';
  end if;
  if nullif(btrim(coalesce(p_doc_id, '')), '') is null then raise exception 'Document id is required'; end if;
  select s.link_expiry_days into days from public.share_settings s where s.organization_id = org;
  days := least(greatest(coalesce(p_expiry_days, days, 7), 1), 90);
  exp := now() + make_interval(days => days);
  token := translate(encode(extensions.gen_random_bytes(32), 'base64'), E'+/=\n', '-_');
  path := org::text || '/links/' || lid::text || '/' || safe_name;
  insert into public.shared_links (id, organization_id, created_by, token_hash, doc_type, doc_id, doc_number,
                                   storage_path, file_name, content_type, size_bytes, sha256, expires_at)
  values (lid, org, auth.uid(), encode(extensions.digest(token, 'sha256'), 'hex'), p_doc_type, p_doc_id, p_doc_number,
          path, safe_name, coalesce(nullif(p_content_type, ''), 'application/pdf'), p_size_bytes, p_sha256, exp);
  insert into public.document_shares (organization_id, created_by, doc_type, doc_id, doc_number, method, file_name, shared_link_id)
  values (org, auth.uid(), p_doc_type, p_doc_id, p_doc_number, 'link', safe_name, lid);
  return jsonb_build_object('id', lid, 'token', token, 'storage_path', path, 'expires_at', exp);
end $$;

create or replace function public.revoke_shared_link(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare l public.shared_links;
begin
  select * into l from public.shared_links where id = p_id and organization_id = public.current_organization_id();
  if not found then raise exception 'Link not found' using errcode = 'P0002'; end if;
  if not (l.created_by = auth.uid() or public.has_permission('document_sharing', 'link_revoke')) then
    raise exception 'You do not have permission to revoke this link' using errcode = '42501';
  end if;
  update public.shared_links set revoked_at = coalesce(revoked_at, now()), revoked_by = coalesce(revoked_by, auth.uid())
   where id = p_id;
end $$;

-- Called by the share-link Edge Function (service role) for every attempt.
create or replace function public.log_shared_link_access(p_link_id uuid, p_action text, p_outcome text, p_user_agent text)
returns void language plpgsql security definer set search_path = public as $$
declare org uuid;
begin
  select organization_id into org from public.shared_links where id = p_link_id;
  if org is null then return; end if;
  insert into public.shared_link_accesses (link_id, organization_id, action, outcome, user_agent)
  values (p_link_id, org, p_action, p_outcome, left(p_user_agent, 200));
  if p_outcome = 'ok' then
    update public.shared_links set access_count = access_count + 1, last_accessed_at = now() where id = p_link_id;
  end if;
end $$;
revoke all on function public.log_shared_link_access(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.log_shared_link_access(uuid, text, text, text) to service_role;

-- ---------------------------------------------------------------- email: BCC + forward
alter table public.email_outbound_sends
  add column bcc_addresses jsonb not null default '[]'::jsonb,
  add column forward_of_message_id uuid references public.email_messages(id) on delete set null;
alter table public.email_outbound_sends drop constraint email_outbound_sends_kind_check;
alter table public.email_outbound_sends
  add constraint email_outbound_sends_kind_check check (kind in ('reply', 'new', 'forward'));
alter table public.email_outbound_sends
  add constraint email_outbound_sends_forward_requires_target
  check (kind <> 'forward' or forward_of_message_id is not null);

-- Same payload lock as before, now also covering the two new columns.
create or replace function public.lock_confirmed_email_send_payload()
returns trigger language plpgsql as $$
begin
  if old.status <> 'draft' or new.status <> 'draft' then
    if new.to_addresses is distinct from old.to_addresses
       or new.cc_addresses is distinct from old.cc_addresses
       or new.bcc_addresses is distinct from old.bcc_addresses
       or new.subject is distinct from old.subject
       or new.body_text is distinct from old.body_text
       or new.body_html is distinct from old.body_html
       or new.attachments is distinct from old.attachments
       or new.email_account_id is distinct from old.email_account_id
       or new.reply_to_message_id is distinct from old.reply_to_message_id
       or new.forward_of_message_id is distinct from old.forward_of_message_id
       or new.kind is distinct from old.kind
    then
      raise exception 'Cannot modify the send payload of email_outbound_sends % once it has left draft status (current status %)', old.id, old.status;
    end if;
  end if;
  new.updated_at = now();
  return new;
end $$;

-- ---------------------------------------------------------------- history
create table public.document_shares (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default current_organization_id(),
  created_by uuid not null default auth.uid(),
  doc_type text not null,
  doc_id text not null,
  doc_number text,
  method text not null check (method in (
    'whatsapp_link', 'whatsapp_pdf', 'whatsapp_download', 'native', 'email', 'email_reply', 'email_forward',
    'link', 'download', 'print', 'reminder_whatsapp', 'reminder_email')),
  recipient text,
  file_name text,
  attachments jsonb not null default '[]'::jsonb,
  outbound_send_id uuid references public.email_outbound_sends(id) on delete set null,
  shared_link_id uuid references public.shared_links(id) on delete set null,
  created_at timestamptz not null default now()
);
create index document_shares_doc_idx on public.document_shares (organization_id, doc_type, doc_id, created_at desc);
alter table public.document_shares enable row level security;
-- Reads only; rows are written by record_document_share / create_shared_link.
create policy document_shares_select on public.document_shares for select
  using (organization_id = current_organization_id()
         and (created_by = auth.uid() or has_permission('document_sharing', 'history_view')));

create or replace function public.record_document_share(
  p_doc_type text, p_doc_id text, p_doc_number text, p_method text,
  p_file_name text default null, p_recipient text default null,
  p_attachments jsonb default '[]'::jsonb, p_outbound_send_id uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare org uuid := public.current_organization_id(); rid uuid;
begin
  if org is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p_method not in ('whatsapp_link', 'whatsapp_pdf', 'whatsapp_download', 'native', 'email', 'email_reply',
                      'email_forward', 'download', 'print', 'reminder_whatsapp', 'reminder_email') then
    raise exception 'Unsupported share method %', p_method;
  end if;
  if not public.share_allowed(p_doc_type, p_method) then
    raise exception 'You do not have permission to share this document' using errcode = '42501';
  end if;
  if p_outbound_send_id is not null and not exists
     (select 1 from public.email_outbound_sends o where o.id = p_outbound_send_id and o.organization_id = org) then
    raise exception 'Unknown email send' using errcode = 'P0002';
  end if;
  insert into public.document_shares (organization_id, created_by, doc_type, doc_id, doc_number, method,
                                      recipient, file_name, attachments, outbound_send_id)
  values (org, auth.uid(), p_doc_type, p_doc_id, p_doc_number, p_method,
          left(p_recipient, 500), p_file_name, coalesce(p_attachments, '[]'::jsonb), p_outbound_send_id)
  returning id into rid;
  return rid;
end $$;

-- What users see. Status is derived from the real source of truth for each channel.
create or replace view public.document_share_history as
select d.id, d.organization_id, d.created_by, pr.username as created_by_name,
       d.doc_type, d.doc_id, d.doc_number, d.method, d.recipient, d.file_name, d.attachments,
       d.outbound_send_id, d.shared_link_id, d.created_at,
       case
         when d.outbound_send_id is not null then
           case o.status when 'sent' then 'sent'
                         when 'sending' then 'sending'
                         when 'failed_before_provider' then 'failed'
                         when 'provider_rejected' then 'failed'
                         when 'unknown' then 'unknown'
                         else 'draft' end
         when d.shared_link_id is not null then
           case when l.revoked_at is not null then 'link_revoked'
                when l.expires_at <= now() then 'link_expired'
                else 'link_created' end
         else 'share_initiated'
       end as status,
       o.to_addresses as email_to, o.cc_addresses as email_cc, o.bcc_addresses as email_bcc, o.subject as email_subject,
       o.last_error as email_error, l.expires_at as link_expires_at, l.revoked_at as link_revoked_at,
       l.access_count as link_access_count
  from public.document_shares d
  left join public.profiles pr on pr.id = d.created_by
  left join public.email_outbound_sends o on o.id = d.outbound_send_id
  left join public.shared_links l on l.id = d.shared_link_id
 where d.organization_id = public.current_organization_id()
   and (d.created_by = auth.uid() or public.has_permission('document_sharing', 'history_view'));
grant select on public.document_share_history to authenticated;

-- ---------------------------------------------------------------- storage
insert into storage.buckets (id, name, public, file_size_limit)
values ('shared-documents', 'shared-documents', false, 20971520)
on conflict (id) do nothing;

-- Link snapshots: only the creator, only the exact path reserved by create_shared_link.
create policy shared_documents_insert_link on storage.objects for insert to authenticated
with check (bucket_id = 'shared-documents' and exists (
  select 1 from public.shared_links l
   where l.storage_path = name and l.created_by = auth.uid() and l.revoked_at is null));
-- Email attachments generated in the browser: own organisation, 'email' folder, email.send.
create policy shared_documents_insert_email on storage.objects for insert to authenticated
with check (bucket_id = 'shared-documents'
  and (storage.foldername(name))[1] = public.current_organization_id()::text
  and (storage.foldername(name))[2] = 'email'
  and public.has_permission('email', 'send'));
create policy shared_documents_select on storage.objects for select to authenticated
using (bucket_id = 'shared-documents'
  and (storage.foldername(name))[1] = public.current_organization_id()::text
  and ((storage.foldername(name))[2] = 'email' and public.has_permission('email', 'send')
       or exists (select 1 from public.shared_links l where l.storage_path = name
                   and (l.created_by = auth.uid() or public.has_permission('document_sharing', 'history_view')))));
-- No UPDATE/DELETE policy: a shared snapshot is immutable.

grant execute on function public.create_shared_link(text, text, text, text, text, bigint, text, integer) to authenticated;
grant execute on function public.revoke_shared_link(uuid) to authenticated;
grant execute on function public.record_document_share(text, text, text, text, text, text, jsonb, uuid) to authenticated;
revoke execute on function public.create_shared_link(text, text, text, text, text, bigint, text, integer) from public, anon;
revoke execute on function public.revoke_shared_link(uuid) from public, anon;
revoke execute on function public.record_document_share(text, text, text, text, text, text, jsonb, uuid) from public, anon;
revoke execute on function public.share_allowed(text, text) from public, anon;
