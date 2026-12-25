-- Proactive assistant, stage 0: who may open each mailbox, conversations,
-- where history starts, what still needs analysis, and a notice when a
-- mailbox stops syncing. Additive.

-- ---------------------------------------------------------------- access
create table public.email_mailbox_access (
  email_account_id uuid not null references public.email_accounts(id) on delete cascade deferrable initially deferred,
  user_id uuid not null references public.profiles(id) on delete cascade,
  organization_id uuid not null default current_organization_id(),
  granted_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (email_account_id, user_id)
);

create function public.is_super_admin() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from profiles p join user_roles ur on ur.user_id = p.id
    join roles r on r.id = ur.role_id where p.id = auth.uid() and p.is_active and r.is_admin)
$$;

-- every use of this also checks the organisation
create function public.can_access_mailbox(p_account uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select is_super_admin() or exists (select 1 from email_mailbox_access a
    join profiles p on p.id = a.user_id and p.is_active
    where a.email_account_id = p_account and a.user_id = auth.uid())
$$;

alter table public.email_mailbox_access enable row level security;
create policy email_mailbox_access_select on public.email_mailbox_access for select
  using (organization_id = current_organization_id() and (user_id = auth.uid() or is_super_admin()));
create policy email_mailbox_access_insert on public.email_mailbox_access for insert
  with check (organization_id = current_organization_id() and is_super_admin()
    and exists (select 1 from email_accounts a where a.id = email_account_id and a.organization_id = current_organization_id())
    and exists (select 1 from profiles p where p.id = user_id and p.organization_id = current_organization_id()));
create policy email_mailbox_access_delete on public.email_mailbox_access for delete
  using (organization_id = current_organization_id() and is_super_admin());
grant select, insert, delete on public.email_mailbox_access to authenticated;
grant all on public.email_mailbox_access to service_role;

-- whoever connects a mailbox (and so knows its password) may open it
create function public.grant_connector_mailbox_access() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.connected_by is not null and exists (select 1 from profiles where id = new.connected_by) then
    insert into email_mailbox_access (email_account_id, user_id, organization_id, granted_by)
    values (new.id, new.connected_by, new.organization_id, new.connected_by) on conflict do nothing;
  end if;
  return new;
end $$;
create trigger grant_connector_mailbox_access before insert on public.email_accounts
  for each row execute function public.grant_connector_mailbox_access();

alter policy email_accounts_select on public.email_accounts
  using (has_permission('email','view') and organization_id = current_organization_id() and can_access_mailbox(id));
alter policy email_accounts_update on public.email_accounts
  using (has_permission('email','edit') and organization_id = current_organization_id() and can_access_mailbox(id))
  with check (organization_id = current_organization_id());
alter policy email_accounts_delete on public.email_accounts
  using (has_permission('email','delete') and organization_id = current_organization_id() and can_access_mailbox(id));
alter policy email_messages_select on public.email_messages
  using (has_permission('email','view') and organization_id = current_organization_id() and can_access_mailbox(email_account_id));
alter policy email_messages_update on public.email_messages
  using (has_permission('email','edit') and organization_id = current_organization_id() and can_access_mailbox(email_account_id))
  with check (organization_id = current_organization_id() and can_access_mailbox(email_account_id));
-- the inner select is itself filtered by the message policy
alter policy email_attachments_select on public.email_attachments
  using (has_permission('email','view') and organization_id = current_organization_id()
    and exists (select 1 from email_messages m where m.id = email_message_id));
alter policy email_operational_alerts_select on public.email_operational_alerts
  using (has_permission('email','view') and organization_id = current_organization_id() and can_access_mailbox(email_account_id));
alter policy email_operational_alerts_insert on public.email_operational_alerts
  with check (has_permission('email','view') and organization_id = current_organization_id() and can_access_mailbox(email_account_id));
alter policy email_operational_alerts_update on public.email_operational_alerts
  using (has_permission('email','view') and organization_id = current_organization_id() and can_access_mailbox(email_account_id))
  with check (organization_id = current_organization_id() and can_access_mailbox(email_account_id));
alter policy email_outbound_sends_select on public.email_outbound_sends
  using (has_permission('email','view') and organization_id = current_organization_id() and can_access_mailbox(email_account_id));
alter policy email_outbound_sends_insert on public.email_outbound_sends
  with check (has_permission('email','send') and organization_id = current_organization_id() and can_access_mailbox(email_account_id));
alter policy email_outbound_sends_update on public.email_outbound_sends
  using (has_permission('email','send') and organization_id = current_organization_id() and can_access_mailbox(email_account_id))
  with check (organization_id = current_organization_id() and can_access_mailbox(email_account_id));
alter policy email_sync_state_select on public.email_sync_state
  using (has_permission('email','view') and organization_id = current_organization_id() and can_access_mailbox(email_account_id));
alter policy email_monitor_state_select on public.email_monitor_state
  using (has_permission('email','view') and organization_id = current_organization_id() and can_access_mailbox(email_account_id));
alter policy email_monitor_considered_select on public.email_monitor_considered
  using (has_permission('email','view') and organization_id = current_organization_id()
    and exists (select 1 from email_messages m where m.id = email_message_id));

-- ---------------------------------------------------------------- history
alter table public.email_accounts
  add column sync_from date not null default (current_date - 30),
  add column analyze_from timestamptz not null default now();
-- mail that arrived while a mailbox was stopped is still new
update public.email_accounts a set analyze_from = s.last_successful_sync_at
  from public.email_sync_state s where s.email_account_id = a.id and s.last_successful_sync_at is not null;

alter table public.email_sync_state add column sent_cursor text;

create function public.reset_sync_for_earlier_history() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  update email_sync_state set cursor = null, sent_cursor = null where email_account_id = new.id;
  return null;
end $$;
create trigger reset_sync_for_earlier_history after update of sync_from on public.email_accounts
  for each row when (new.sync_from < old.sync_from) execute function public.reset_sync_for_earlier_history();

-- ---------------------------------------------------------------- conversations
alter table public.email_messages
  add column direction text not null default 'in' check (direction in ('in','out')),
  add column in_reply_to text,
  add column reference_ids text[] not null default '{}',
  add column is_automated boolean not null default false,
  add column conversation_id uuid not null default gen_random_uuid();
create index email_messages_internet_id on public.email_messages (organization_id, provider_internet_message_id);
create index email_messages_in_reply_to on public.email_messages (organization_id, in_reply_to);
create index email_messages_conversation on public.email_messages (conversation_id);
create index email_messages_references on public.email_messages using gin (reference_ids);

create function public.link_email_conversation() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare target uuid; others uuid[];
begin
  with related as (
    select m.conversation_id, m.sent_at from email_messages m
    where m.organization_id = new.organization_id and m.id <> new.id and (
      m.provider_internet_message_id = any(new.reference_ids || array[new.in_reply_to])
      or (new.provider_internet_message_id is not null and (
        m.provider_internet_message_id = new.provider_internet_message_id
        or m.in_reply_to = new.provider_internet_message_id
        or m.reference_ids @> array[new.provider_internet_message_id])))
    union all
    -- an answer to something sent from FabFlow belongs with what FabFlow answered
    select m.conversation_id, m.sent_at from email_outbound_sends s
      join email_messages m on m.id = s.reply_to_message_id
    where s.organization_id = new.organization_id and m.id <> new.id
      and s.provider_message_id = any(new.reference_ids || array[new.in_reply_to])
  )
  select (array_agg(conversation_id order by sent_at nulls last))[1], array_agg(distinct conversation_id)
    into target, others from related;
  if target is not null then
    update email_messages set conversation_id = target
    where organization_id = new.organization_id
      and (conversation_id = any(others) or conversation_id = new.conversation_id)
      and conversation_id <> target;
  end if;
  return null;
end $$;
create trigger link_email_conversation
  after insert or update of in_reply_to, reference_ids, provider_internet_message_id on public.email_messages
  for each row execute function public.link_email_conversation();

-- a later sync must not turn mail read in FabFlow back into unread
create function public.keep_email_read() returns trigger language plpgsql as $$
begin
  if old.is_read and not new.is_read and new.synced_at is distinct from old.synced_at then
    new.is_read := true;
  end if;
  return new;
end $$;
create trigger keep_email_read before update on public.email_messages
  for each row execute function public.keep_email_read();

create table public.email_conversation_closures (
  conversation_id uuid primary key,
  organization_id uuid not null default current_organization_id(),
  closed_by uuid not null default auth.uid(),
  closed_at timestamptz not null default now()
);
alter table public.email_conversation_closures enable row level security;
create policy email_conversation_closures_all on public.email_conversation_closures for all
  using (organization_id = current_organization_id()
    and exists (select 1 from email_messages m where m.conversation_id = email_conversation_closures.conversation_id))
  with check (organization_id = current_organization_id()
    and exists (select 1 from email_messages m where m.conversation_id = email_conversation_closures.conversation_id));
grant select, insert, update, delete on public.email_conversation_closures to authenticated;
grant all on public.email_conversation_closures to service_role;

-- State of every conversation the caller can see. A reply from a mailbox the
-- caller cannot open still counts as a reply; nothing of it is returned.
create function public.email_conversation_states()
returns table (conversation_id uuid, message_id uuid, state text, last_inbound_at timestamptz)
language sql stable security definer set search_path to 'public' as $$
  with mine as (
    select a.id from email_accounts a
    where a.organization_id = current_organization_id() and has_permission('email','view') and can_access_mailbox(a.id)
  ),
  own as (select lower(email_address) as address from email_accounts where organization_id = current_organization_id()),
  visible as (select distinct m.conversation_id from email_messages m where m.email_account_id in (select id from mine)),
  msgs as (
    select m.id, m.conversation_id, m.from_address, m.is_automated, coalesce(m.sent_at, m.created_at) as at,
      (m.direction = 'out' or lower(m.from_address) in (select address from own)) as ours,
      (m.email_account_id in (select id from mine)) as readable
    from email_messages m join visible v on v.conversation_id = m.conversation_id
    where m.organization_id = current_organization_id()
  ),
  inbound as (
    select distinct on (msgs.conversation_id) msgs.conversation_id, msgs.id, msgs.at, msgs.from_address, msgs.is_automated
    from msgs where not ours and readable order by msgs.conversation_id, msgs.at desc
  ),
  outbound as (
    select x.conversation_id, max(x.at) as at from (
      select msgs.conversation_id, msgs.at from msgs where ours
      union all
      select msgs.conversation_id, s.sent_at from email_outbound_sends s join msgs on msgs.id = s.reply_to_message_id
      where s.status = 'sent'
    ) x group by x.conversation_id
  )
  select v.conversation_id, i.id,
    case
      when i.id is null then 'sent'
      when c.closed_at >= i.at then 'closed'
      when o.at >= i.at then 'replied'
      when i.is_automated or i.from_address ~* '^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|notifications?)@' then 'no_reply_needed'
      else 'awaiting_reply'
    end,
    i.at
  from visible v
  left join inbound i on i.conversation_id = v.conversation_id
  left join outbound o on o.conversation_id = v.conversation_id
  left join email_conversation_closures c on c.conversation_id = v.conversation_id and c.organization_id = current_organization_id()
$$;
revoke all on function public.email_conversation_states() from public, anon;
grant execute on function public.email_conversation_states() to authenticated;

-- ---------------------------------------------------------------- analysis
-- One rule for what the monitor still has to read, used by it and by the status panel.
create function public.email_pending_analysis(p_account uuid) returns setof public.email_messages
language sql stable set search_path to 'public' as $$
  select m.* from email_messages m join email_accounts a on a.id = m.email_account_id
  where m.email_account_id = p_account and m.direction = 'in' and not m.is_automated
    and coalesce(m.sent_at, m.created_at) >= a.analyze_from
    and lower(m.from_address) not in (select lower(email_address) from email_accounts o where o.organization_id = m.organization_id)
    and not exists (select 1 from email_operational_alerts x where x.email_message_id = m.id)
    and not exists (select 1 from email_monitor_considered c where c.email_message_id = m.id)
    -- the same mail in another mailbox has been dealt with
    and not exists (select 1 from email_messages d
      where d.organization_id = m.organization_id and d.id <> m.id
        and d.provider_internet_message_id = m.provider_internet_message_id
        and (exists (select 1 from email_operational_alerts x where x.email_message_id = d.id)
          or exists (select 1 from email_monitor_considered c where c.email_message_id = d.id)))
  order by m.created_at, m.id
$$;
revoke all on function public.email_pending_analysis(uuid) from public, anon, authenticated;
grant execute on function public.email_pending_analysis(uuid) to service_role;

create or replace function public.email_monitor_find_eligible_messages(p_email_account_id uuid, p_limit integer default 10)
returns table (id uuid, subject text, from_address text, from_name text, sent_at timestamptz, created_at timestamptz)
language sql stable set search_path to 'public' as $$
  select p.id, p.subject, p.from_address, p.from_name, p.sent_at, p.created_at
  from email_pending_analysis(p_email_account_id) p limit greatest(p_limit, 0)
$$;

create function public.email_mailbox_status()
returns table (email_account_id uuid, sync_from date, last_successful_sync_at timestamptz, last_error text,
  consecutive_failures integer, pending_analysis bigint)
language sql stable security definer set search_path to 'public' as $$
  select a.id, a.sync_from, s.last_successful_sync_at, s.last_error, coalesce(s.consecutive_failures, 0),
    (select count(*) from email_pending_analysis(a.id))
  from email_accounts a left join email_sync_state s on s.email_account_id = a.id
  where a.organization_id = current_organization_id() and has_permission('email','view') and can_access_mailbox(a.id)
$$;
revoke all on function public.email_mailbox_status() from public, anon;
grant execute on function public.email_mailbox_status() to authenticated;

-- ---------------------------------------------------------------- notices
alter table public.email_operational_alerts
  alter column email_message_id drop not null,
  alter column created_by drop not null,
  drop constraint email_operational_alerts_issue_type_check,
  add constraint email_operational_alerts_issue_type_check check (issue_type in (
    'delivery_delay', 'quantity_change', 'quality_rejection', 'po_change',
    'invoice_po_mismatch', 'price_discrepancy', 'correction_revision',
    'follow_up_reminder', 'duplicate', 'unanswered', 'ambiguous_match', 'other', 'mailbox_connection'));
create unique index email_operational_alerts_one_open_mailbox
  on public.email_operational_alerts (email_account_id) where issue_type = 'mailbox_connection' and status <> 'resolved';

create function public.notify_mailbox_problem() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.status = 'auth_required' or (new.status = 'sync_failed'
      and coalesce((select consecutive_failures from email_sync_state where email_account_id = new.id), 0) >= 5) then
    insert into email_operational_alerts
      (organization_id, created_by, email_account_id, issue_type, severity, confidence, summary, recommended_action)
    values (new.organization_id, new.connected_by, new.id, 'mailbox_connection', 'high', 'high_confidence',
      new.email_address || ' is not syncing: ' || coalesce(new.status_detail, 'unknown error'),
      case when new.status = 'auth_required' then 'Open Settings > Email Accounts and use Update Password.'
        else 'FabFlow keeps trying. If this continues, check the mailbox and use Test.' end)
    on conflict do nothing;
  elsif new.status in ('connected', 'disconnected') then
    update email_operational_alerts set status = 'resolved', resolved_at = now()
    where email_account_id = new.id and issue_type = 'mailbox_connection' and status <> 'resolved';
  end if;
  return null;
end $$;
create trigger notify_mailbox_problem after update of status on public.email_accounts
  for each row execute function public.notify_mailbox_problem();

-- ---------------------------------------------------------------- contacts
-- suppliers get several addresses, in the shape customers already use
alter table public.vendors add column emails jsonb;

-- ---------------------------------------------------------------- once
-- fetch the last 30 days again so those messages get their reply headers
update public.email_sync_state set cursor = null;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.alter_job(jobid, schedule := '*/3 * * * *') from cron.job where jobname = 'email-sync-scan';
  end if;
end $$;
