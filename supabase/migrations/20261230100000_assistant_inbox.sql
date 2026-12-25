-- Stage 1: the Assistant Inbox is the existing email alerts table with a kind,
-- an owner, a history and links from email to ERP records. Additive only.

alter table public.email_operational_alerts
  add column kind text not null default 'alert',          -- 'alert' | 'customer_po' | later workflows
  add column assigned_to uuid references public.profiles(id) on delete set null,
  add column postponed_until date,
  add column due_date date,
  add column read_by uuid[] not null default '{}',
  add column result jsonb not null default '{}',          -- ERP records created on confirm
  drop constraint email_operational_alerts_status_check,
  add constraint email_operational_alerts_status_check
    check (status in ('new','acknowledged','resolved','rejected'));

-- "rejected" is final, like "resolved"
create or replace function public.validate_email_alert_status_transition()
returns trigger language plpgsql as $$
begin
  if new.status <> old.status and (old.status, new.status) not in (
    ('new', 'acknowledged'), ('new', 'resolved'), ('acknowledged', 'resolved'),
    ('new', 'rejected'), ('acknowledged', 'rejected')
  ) then
    raise exception 'Invalid email_operational_alerts status transition from % to % (id=%)', old.status, new.status, old.id;
  end if;
  return new;
end;
$$;

alter table public.email_operational_alerts
  drop constraint email_operational_alerts_issue_type_check,
  add constraint email_operational_alerts_issue_type_check check (issue_type in (
    'delivery_delay', 'quantity_change', 'quality_rejection', 'po_change',
    'invoice_po_mismatch', 'price_discrepancy', 'correction_revision',
    'follow_up_reminder', 'duplicate', 'unanswered', 'ambiguous_match', 'other',
    'mailbox_connection', 'customer_po'));

-- Only someone who can already read the mailbox can be given its actions, and
-- the source email of an action cannot be re-pointed by a signed-in user.
create function public.guard_assistant_action() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'UPDATE' and auth.uid() is not null and (
       new.organization_id is distinct from old.organization_id
    or new.email_account_id is distinct from old.email_account_id
    or new.email_message_id is distinct from old.email_message_id) then
    raise exception 'The source of an action cannot be changed';
  end if;
  if new.assigned_to is not null
     and (tg_op = 'INSERT' or new.assigned_to is distinct from old.assigned_to)
     and not exists (
       select 1 from profiles p where p.id = new.assigned_to and p.is_active
         and p.organization_id = new.organization_id
         and (exists (select 1 from user_roles ur join roles r on r.id = ur.role_id
                      where ur.user_id = p.id and r.is_admin)
           or exists (select 1 from email_mailbox_access a
                      where a.user_id = p.id and a.email_account_id = new.email_account_id))) then
    raise exception 'That person does not have access to this mailbox';
  end if;
  return new;
end $$;
create trigger guard_assistant_action before insert or update on public.email_operational_alerts
  for each row execute function public.guard_assistant_action();

create function public.assistant_assignees(p_account uuid)
returns table (id uuid, name text)
language sql stable security definer set search_path to 'public' as $$
  select p.id, coalesce((select nullif(btrim(e.name), '') from employees e where e.id = p.employee_id), p.username)
  from profiles p
  where can_access_mailbox(p_account) and has_permission('email','view')
    and p.is_active and p.organization_id = current_organization_id()
    and exists (select 1 from email_accounts e
                where e.id = p_account and e.organization_id = p.organization_id)
    and (exists (select 1 from user_roles ur join roles r on r.id = ur.role_id
                 where ur.user_id = p.id and r.is_admin)
      or exists (select 1 from email_mailbox_access a
                 where a.user_id = p.id and a.email_account_id = p_account))
  order by 2
$$;
revoke all on function public.assistant_assignees(uuid) from public, anon;
grant execute on function public.assistant_assignees(uuid) to authenticated;

-- History. Written only by the trigger, so every path (screen, AI, monitor) is recorded.
create table public.assistant_action_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  alert_id uuid not null references public.email_operational_alerts(id) on delete cascade,
  actor uuid,
  event text not null,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index assistant_action_events_alert on public.assistant_action_events (alert_id, id);
alter table public.assistant_action_events enable row level security;
-- The subquery runs under the reader's own alert policy (permission + mailbox).
create policy assistant_action_events_select on public.assistant_action_events for select
  using (exists (select 1 from public.email_operational_alerts a where a.id = alert_id));
revoke all on public.assistant_action_events from anon, authenticated;
grant select on public.assistant_action_events to authenticated;
grant all on public.assistant_action_events to service_role;

create function public.log_assistant_action() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare
  v_event text;
  v_detail jsonb := '{}';
begin
  if tg_op = 'INSERT' then
    v_event := 'created';
  elsif new.status is distinct from old.status then
    v_event := case new.status
      when 'resolved' then case when new.result <> '{}'::jsonb then 'confirmed' else 'done' end
      when 'rejected' then 'rejected' when 'acknowledged' then 'acknowledged' else 'reopened' end;
    v_detail := new.result;
  elsif new.assigned_to is distinct from old.assigned_to then
    v_event := 'assigned';
    v_detail := jsonb_build_object('to', new.assigned_to);
  elsif new.postponed_until is distinct from old.postponed_until then
    v_event := 'postponed';
    v_detail := jsonb_build_object('until', new.postponed_until);
  elsif new.details is distinct from old.details or new.severity <> old.severity
     or new.due_date is distinct from old.due_date then
    v_event := 'edited';
  else
    return null; -- read markers and timestamps are not history
  end if;
  insert into assistant_action_events (organization_id, alert_id, actor, event, detail)
  values (new.organization_id, new.id, auth.uid(), v_event, v_detail);
  return null;
end $$;
create trigger log_assistant_action after insert or update on public.email_operational_alerts
  for each row execute function public.log_assistant_action();

create function public.mark_assistant_actions_read(p_ids uuid[]) returns void
language sql security invoker set search_path to 'public' as $$
  update email_operational_alerts set read_by = array_append(read_by, auth.uid())
  where id = any(p_ids) and not auth.uid() = any(read_by)
$$;
revoke all on function public.mark_assistant_actions_read(uuid[]) from public, anon;
grant execute on function public.mark_assistant_actions_read(uuid[]) to authenticated;

-- Confirmed links between an email and an ERP record: what the AI "remembers".
create table public.email_record_links (
  organization_id uuid not null default public.current_organization_id(),
  email_message_id uuid not null references public.email_messages(id) on delete cascade,
  record_type text not null check (record_type in ('project','customer_po','quotation','customer','vendor')),
  record_id uuid not null,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (email_message_id, record_type, record_id)
);
create index email_record_links_record on public.email_record_links (record_type, record_id);
alter table public.email_record_links enable row level security;
create policy email_record_links_all on public.email_record_links for all
  using (organization_id = current_organization_id()
    and exists (select 1 from public.email_messages m where m.id = email_message_id))
  with check (organization_id = current_organization_id()
    and exists (select 1 from public.email_messages m where m.id = email_message_id));
revoke all on public.email_record_links from anon;
grant select, insert, delete on public.email_record_links to authenticated;
grant all on public.email_record_links to service_role;

-- Linked conversations for a record. Invoker rights: mailbox permission applies.
create function public.record_correspondence(p_type text, p_id uuid)
returns table (message_id uuid, conversation_id uuid, direction text, from_address text,
               to_addresses jsonb, subject text, sent_at timestamptz, excerpt text)
language sql stable security invoker set search_path to 'public' as $$
  select m.id, m.conversation_id, m.direction, m.from_address, m.to_addresses, m.subject, m.sent_at,
         left(coalesce(nullif(m.body_text, ''), m.snippet, ''), 600)
  from email_messages m
  where m.conversation_id in (
    select lm.conversation_id from email_record_links l
    join email_messages lm on lm.id = l.email_message_id
    where l.record_type = p_type and l.record_id = p_id)
  order by m.sent_at desc nulls last
  limit 40
$$;
revoke all on function public.record_correspondence(text, uuid) from public, anon;
grant execute on function public.record_correspondence(text, uuid) to authenticated;

-- A message that keeps failing analysis must not cost an AI call every 15 minutes forever.
alter table public.email_messages
  add column analysis_attempts smallint not null default 0,
  add column received_at timestamptz;   -- when the mail server got it (IMAP INTERNALDATE)

create or replace function public.email_pending_analysis(p_account uuid) returns setof public.email_messages
language sql stable set search_path to 'public' as $$
  select m.* from email_messages m join email_accounts a on a.id = m.email_account_id
  where m.email_account_id = p_account and m.direction = 'in' and not m.is_automated
    and m.analysis_attempts < 3
    and coalesce(m.sent_at, m.created_at) >= a.analyze_from
    and lower(m.from_address) not in (select lower(email_address) from email_accounts o where o.organization_id = m.organization_id)
    and not exists (select 1 from email_operational_alerts x where x.email_message_id = m.id)
    and not exists (select 1 from email_monitor_considered c where c.email_message_id = m.id)
    and not exists (select 1 from email_messages d
      where d.organization_id = m.organization_id and d.id <> m.id
        and d.provider_internet_message_id = m.provider_internet_message_id
        and (exists (select 1 from email_operational_alerts x where x.email_message_id = d.id)
          or exists (select 1 from email_monitor_considered c where c.email_message_id = d.id)))
  order by m.created_at, m.id
$$;
revoke all on function public.email_pending_analysis(uuid) from public, anon, authenticated;
grant execute on function public.email_pending_analysis(uuid) to service_role;

-- Outgoing timing and the copy in the mailbox's Sent folder.
alter table public.email_outbound_sends
  add column smtp_ms integer,
  add column sent_copy text;            -- 'saved' | 'provider' | 'failed: …'
