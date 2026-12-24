-- Shared agent memory / company knowledge, usage log, document snapshots for the
-- WhatsApp agent, and WhatsApp number verification. Additive only.

-- ---------------------------------------------------------------- switches
create table if not exists public.agent_settings (
  organization_id uuid primary key default public.current_organization_id() references public.organizations(id),
  whatsapp_enabled boolean not null default false,
  memory_enabled boolean not null default true,
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.agent_settings enable row level security;
revoke all on public.agent_settings from anon;
grant select, insert, update on public.agent_settings to authenticated;
create policy agent_settings_select on public.agent_settings for select to authenticated
  using (organization_id = public.current_organization_id());
create policy agent_settings_insert on public.agent_settings for insert to authenticated
  with check (organization_id = public.current_organization_id() and public.has_permission('settings','edit'));
create policy agent_settings_update on public.agent_settings for update to authenticated
  using (organization_id = public.current_organization_id() and public.has_permission('settings','edit'))
  with check (organization_id = public.current_organization_id());

-- ---------------------------------------------------------------- memory and knowledge
-- scope 'user'    : one person's preferences and notes; only that person can read them.
-- scope 'company' : the knowledge base. Only 'verified' entries reach the agent;
--                   anyone may propose, only a settings editor may verify.
create table if not exists public.agent_memory (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_organization_id() references public.organizations(id),
  scope text not null check (scope in ('user','company')),
  user_id uuid references public.profiles(id) on delete cascade,
  kind text not null default 'note'
    check (kind in ('preference','instruction','correction','terminology','process','product','customer','machine','material','quality','policy','note')),
  title text not null default '' check (length(title) <= 200),
  content text not null check (length(btrim(content)) between 1 and 8000),
  status text not null default 'verified' check (status in ('proposed','verified')),
  source text not null default 'app' check (source in ('app','web_agent','whatsapp','file')),
  is_active boolean not null default true,
  revision int not null default 1,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  search tsvector generated always as (to_tsvector('simple', coalesce(title,'') || ' ' || content)) stored,
  constraint agent_memory_owner check ((scope = 'user') = (user_id is not null)),
  -- a last line of defence; the app refuses these earlier with a clearer message
  constraint agent_memory_no_secrets check (
    (title || ' ' || content) !~* '(password|passwd|pwd|passcode|otp|pin|api[ _-]?key|secret|token)\s*(is|:|=)\s*\S'
    and (title || ' ' || content) !~ '(sk-[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]{20,})'
  )
);
create index if not exists agent_memory_search_idx on public.agent_memory using gin (search);
create index if not exists agent_memory_scope_idx on public.agent_memory (organization_id, scope, user_id);

create table if not exists public.agent_memory_revisions (
  id uuid primary key default gen_random_uuid(),
  memory_id uuid not null references public.agent_memory(id) on delete cascade,
  revision int not null,
  title text not null,
  content text not null,
  status text not null,
  changed_by uuid,
  changed_at timestamptz not null default now()
);

create or replace function public.agent_memory_keep_revision() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.organization_id := old.organization_id;
  new.scope := old.scope;
  new.user_id := old.user_id;
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  if (new.title, new.content, new.status) is distinct from (old.title, old.content, old.status) then
    insert into public.agent_memory_revisions (memory_id, revision, title, content, status, changed_by)
    values (old.id, old.revision, old.title, old.content, old.status, auth.uid());
    new.revision := old.revision + 1;
  else
    new.revision := old.revision;
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.agent_memory_keep_revision() from public, anon;
drop trigger if exists agent_memory_revision on public.agent_memory;
create trigger agent_memory_revision before update on public.agent_memory
  for each row execute function public.agent_memory_keep_revision();

alter table public.agent_memory enable row level security;
alter table public.agent_memory_revisions enable row level security;
revoke all on public.agent_memory, public.agent_memory_revisions from anon;
grant select, insert, update, delete on public.agent_memory to authenticated;
revoke insert, update, delete on public.agent_memory_revisions from authenticated;
grant select on public.agent_memory_revisions to authenticated;

create policy agent_memory_select on public.agent_memory for select to authenticated using (
  organization_id = public.current_organization_id() and (
    user_id = auth.uid()
    or (scope = 'company' and (status = 'verified' or created_by = auth.uid() or public.has_permission('settings','edit')))
  )
);
create policy agent_memory_insert on public.agent_memory for insert to authenticated with check (
  organization_id = public.current_organization_id() and created_by = auth.uid() and (
    (scope = 'user' and user_id = auth.uid())
    or (scope = 'company' and (status = 'proposed' or public.has_permission('settings','edit')))
  )
);
create policy agent_memory_update on public.agent_memory for update to authenticated using (
  organization_id = public.current_organization_id() and (
    user_id = auth.uid() or (scope = 'company' and public.has_permission('settings','edit'))
  )
) with check (organization_id = public.current_organization_id());
create policy agent_memory_delete on public.agent_memory for delete to authenticated using (
  organization_id = public.current_organization_id() and (
    user_id = auth.uid() or (scope = 'company' and public.has_permission('settings','edit'))
  )
);
-- earlier wording may be what somebody removed: only the owner or a settings editor
create policy agent_memory_revisions_select on public.agent_memory_revisions for select to authenticated
  using (exists (select 1 from public.agent_memory m where m.id = memory_id
    and (m.user_id = auth.uid() or public.has_permission('settings','edit'))));

-- ---------------------------------------------------------------- conversation and token log
create table if not exists public.agent_turns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_organization_id() references public.organizations(id),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  channel text not null check (channel in ('web','whatsapp')),
  question text not null default '' check (length(question) <= 2000),
  answer text not null default '' check (length(answer) <= 4000),
  tools text[] not null default '{}',
  input_tokens int not null default 0,
  cached_tokens int not null default 0,
  output_tokens int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists agent_turns_user_idx on public.agent_turns (user_id, created_at desc);
alter table public.agent_turns enable row level security;
revoke all on public.agent_turns from anon;
revoke update on public.agent_turns from authenticated;
grant select, insert, delete on public.agent_turns to authenticated;
create policy agent_turns_own on public.agent_turns for all to authenticated
  using (organization_id = public.current_organization_id() and user_id = auth.uid())
  with check (organization_id = public.current_organization_id() and user_id = auth.uid());

-- What one question needs: your own memory, the matching company knowledge and
-- (when asked) your last few exchanges. Security invoker: row policies decide.
create or replace function public.agent_recall(p_query text, p_recent boolean default false)
returns jsonb language sql stable security invoker set search_path = public as $$
  with enabled as (
    select coalesce((select memory_enabled from agent_settings where organization_id = current_organization_id()), true) as on_
  ), q as (
    select to_tsquery('simple', string_agg(quote_literal(w) || ':*', ' | ')) as tsq
    from (select distinct w from regexp_split_to_table(lower(coalesce(p_query,'')), '[[:space:][:punct:]]+') w
          where length(w) > 2 limit 24) s
    having count(*) > 0
  ), company as (
    select kind, title, content, updated_at,
           (kind in ('instruction','terminology','correction','policy')) as standing,
           coalesce((select ts_rank(m.search, q.tsq) from q where m.search @@ q.tsq), 0) as rank
    from agent_memory m
    where scope = 'company' and status = 'verified' and is_active
  )
  select jsonb_build_object(
    'personal', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'title', title, 'content', left(content, 300)))
      from (select kind, title, content from agent_memory
            where scope = 'user' and user_id = auth.uid() and is_active order by updated_at desc limit 20) p), '[]'),
    'company', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'title', title, 'content', left(content, 600)))
      from ((select * from company where standing order by rank desc, updated_at desc limit 10)
            union all
            (select * from company where not standing and rank > 0 order by rank desc, updated_at desc limit 5)) c), '[]'),
    'recent', case when p_recent then coalesce((select jsonb_agg(jsonb_build_object(
        'at', created_at, 'channel', channel, 'question', left(question, 200), 'answer', left(answer, 240)) order by created_at)
      from (select * from agent_turns where user_id = auth.uid() and created_at > now() - interval '48 hours'
            order by created_at desc limit 4) t), '[]') else '[]' end
  )
  from enabled where enabled.on_
$$;
revoke all on function public.agent_recall(text, boolean) from public, anon;
grant execute on function public.agent_recall(text, boolean) to authenticated;

-- totals only: an administrator sees who used how much, never what was asked
create or replace function public.agent_usage(p_since timestamptz)
returns table (username text, channel text, turns bigint, input_tokens bigint, cached_tokens bigint, output_tokens bigint)
language sql stable security definer set search_path = public as $$
  select p.username, t.channel, count(*), sum(t.input_tokens), sum(t.cached_tokens), sum(t.output_tokens)
  from agent_turns t join profiles p on p.id = t.user_id
  where t.organization_id = current_organization_id() and t.created_at >= p_since
    and has_permission('settings','edit')
  group by p.username, t.channel order by 1, 2
$$;
revoke all on function public.agent_usage(timestamptz) from public, anon;
grant execute on function public.agent_usage(timestamptz) to authenticated;

-- ---------------------------------------------------------------- document snapshots
-- The signed-in app renders the PDF (same renderers as Print/Download) and keeps
-- it here; the server only ever attaches a stored file. Rows and files are immutable.
create table if not exists public.document_snapshots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_organization_id() references public.organizations(id),
  doc_type text not null,
  doc_id text not null,
  doc_number text,
  fingerprint text not null check (length(fingerprint) = 64),
  storage_path text not null unique,
  file_name text not null check (length(file_name) <= 200),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  constraint document_snapshots_once unique (organization_id, doc_type, doc_id, fingerprint)
);
alter table public.document_snapshots enable row level security;
revoke all on public.document_snapshots from anon;
revoke update, delete on public.document_snapshots from authenticated;
grant select, insert on public.document_snapshots to authenticated;
-- a PDF shows data from several tables: being allowed to share that kind of
-- document is not enough, the person must also be allowed to see what is on it
create or replace function public.document_allowed(p_doc_type text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.share_allowed(p_doc_type, 'link') and not exists (
    select 1 from unnest(case p_doc_type
        when 'invoice' then array['invoices','customers']
        when 'quotation' then array['quotations','customers']
        when 'delivery_challan' then array['delivery_challans','customers','projects']
        when 'company_po' then array['company_po']
        when 'project_report' then array['projects']
        when 'statement' then array['customers','vendors','invoices','payments','quotations','payables','company_po']
        else array['']
      end) m
    where not public.has_permission(m, 'view'))
$$;
revoke all on function public.document_allowed(text) from public, anon;
grant execute on function public.document_allowed(text) to authenticated;

create policy document_snapshots_select on public.document_snapshots for select to authenticated
  using (organization_id = public.current_organization_id() and public.document_allowed(doc_type));
create policy document_snapshots_insert on public.document_snapshots for insert to authenticated
  with check (
    organization_id = public.current_organization_id() and created_by = auth.uid()
    and public.document_allowed(doc_type)
    and storage_path like organization_id::text || '/snapshot/' || doc_type || '/%'
  );
-- path: {org}/snapshot/{doc_type}/{uuid}.pdf in the existing private bucket
create policy shared_documents_insert_snapshot on storage.objects for insert to authenticated
  with check (bucket_id = 'shared-documents'
    and (storage.foldername(name))[1] = public.current_organization_id()::text
    and (storage.foldername(name))[2] = 'snapshot'
    and public.document_allowed((storage.foldername(name))[3]));
create policy shared_documents_select_snapshot on storage.objects for select to authenticated
  using (bucket_id = 'shared-documents'
    and (storage.foldername(name))[1] = public.current_organization_id()::text
    and (storage.foldername(name))[2] = 'snapshot'
    and public.document_allowed((storage.foldername(name))[3]));

-- A document asked for on WhatsApp that has no current snapshot waits here until
-- a signed-in FabFlow tab renders it.
create table if not exists public.document_render_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_organization_id() references public.organizations(id),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  doc_type text not null,
  doc_id text not null,
  params jsonb not null default '{}',
  status text not null default 'pending' check (status in ('pending','ready','sent','failed')),
  snapshot_id uuid references public.document_snapshots(id) on delete set null,
  error text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '23 hours'
);
create index if not exists document_render_requests_pending on public.document_render_requests (organization_id, status, expires_at);
alter table public.document_render_requests enable row level security;
revoke all on public.document_render_requests from anon;
revoke update, delete on public.document_render_requests from authenticated;
grant select, insert on public.document_render_requests to authenticated;
grant update (status, snapshot_id, error) on public.document_render_requests to authenticated;
create policy document_render_requests_select on public.document_render_requests for select to authenticated
  using (organization_id = public.current_organization_id() and public.document_allowed(doc_type));
create policy document_render_requests_insert on public.document_render_requests for insert to authenticated
  with check (organization_id = public.current_organization_id() and user_id = auth.uid()
    and status = 'pending' and public.document_allowed(doc_type));
create policy document_render_requests_update on public.document_render_requests for update to authenticated
  using (organization_id = public.current_organization_id() and status = 'pending' and public.document_allowed(doc_type))
  with check (organization_id = public.current_organization_id() and status in ('ready','failed'));

-- ---------------------------------------------------------------- WhatsApp
alter table public.whatsapp_links add column if not exists verify_code text;
alter table public.whatsapp_links add column if not exists verified_at timestamptz;

-- A number counts only after a message from that phone carried the code. Signed-in
-- users can never set verified_at; changing the number or user starts over.
create or replace function public.guard_whatsapp_verification() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or (new.phone_e164, new.user_id) is distinct from (old.phone_e164, old.user_id) then
    new.verify_code := lpad(floor(random() * 1000000)::int::text, 6, '0');
    new.verified_at := null;
  elsif coalesce(auth.role(), '') = 'authenticated' then
    new.verify_code := old.verify_code;
    new.verified_at := old.verified_at;
  end if;
  return new;
end $$;
drop trigger if exists whatsapp_links_verification on public.whatsapp_links;
create trigger whatsapp_links_verification before insert or update on public.whatsapp_links
  for each row execute function public.guard_whatsapp_verification();
-- numbers mapped before this get a code to send; they are not verified
update public.whatsapp_links
  set verify_code = lpad(floor(random() * 1000000)::int::text, 6, '0')
  where verify_code is null;

alter table public.whatsapp_messages add column if not exists media_type text;
alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_status_check;
alter table public.whatsapp_messages add constraint whatsapp_messages_status_check
  check (status in ('received','processing','answered','sent','delivered','read','simulated','rejected','rate_limited','failed'));

-- an action waiting for the user's YES; service role only (no policies)
create table if not exists public.whatsapp_pending_actions (
  phone text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  payload jsonb not null,
  expires_at timestamptz not null
);
alter table public.whatsapp_pending_actions enable row level security;
revoke all on public.whatsapp_pending_actions from anon, authenticated;
