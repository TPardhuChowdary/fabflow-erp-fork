-- Stages 2-5: enquiry, complaint, drawing, finance and project mail become Assistant Inbox
-- items; follow-ups, a briefing and faster processing. Additive: no column is dropped or
-- rewritten and no business table is touched.

alter table public.email_operational_alerts
  drop constraint email_operational_alerts_issue_type_check,
  add constraint email_operational_alerts_issue_type_check check (issue_type in (
    'delivery_delay', 'quantity_change', 'quality_rejection', 'po_change',
    'invoice_po_mismatch', 'price_discrepancy', 'correction_revision',
    'follow_up_reminder', 'duplicate', 'unanswered', 'ambiguous_match', 'other',
    'mailbox_connection', 'customer_po',
    'enquiry', 'complaint', 'drawing', 'finance', 'project_update'));

alter table public.email_record_links
  drop constraint email_record_links_record_type_check,
  add constraint email_record_links_record_type_check check (record_type in (
    'project', 'customer_po', 'quotation', 'customer', 'vendor',
    'invoice', 'payable', 'company_po', 'delivery_challan', 'drawing'));

-- A reminder or escalation is its own history entry, not an "edit".
create or replace function public.log_assistant_action() returns trigger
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
  elsif new.details -> 'reminded' is distinct from old.details -> 'reminded' then
    v_event := 'reminder';
    v_detail := coalesce(new.details -> 'reminded', '{}');
  elsif new.result is distinct from old.result then
    v_event := 'updated';
    v_detail := new.result;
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

-- Timing preferences. Saved in company_settings (settings permission); read with defaults.
create function public.assistant_settings(p_org uuid default public.current_organization_id())
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
      'followUpDays', 2, 'quoteFollowUpDays', 5, 'briefingDays', 7,
      'workDays', jsonb_build_array(1, 2, 3, 4, 5, 6), 'workStart', 9, 'workEnd', 18,
      'escalateTo', null, 'briefingTime', '09:00')
    || coalesce((select s.setting_value from company_settings s
                 where s.organization_id = p_org and s.setting_key = 'assistant_settings'), '{}')
  where p_org = coalesce(current_organization_id(), p_org)
$$;
revoke all on function public.assistant_settings(uuid) from public, anon;
grant execute on function public.assistant_settings(uuid) to authenticated, service_role;

-- Where each enquiry stands, from mail and records only. Sent is not accepted:
-- acceptance and rejection come only from the quotation's own status.
create function public.enquiry_lifecycle()
returns table (alert_id uuid, stage text, quotation_id uuid, quotation_no text,
               received_at timestamptz, replied_at timestamptz, customer_wrote_again_at timestamptz,
               sent_at timestamptz)
language sql stable security invoker set search_path to 'public' as $$
  with item as (
    select a.id, a.status, a.assigned_to, a.created_at, m.conversation_id,
           coalesce(m.sent_at, m.created_at) as received,
           nullif(a.result ->> 'quotationId', '')::uuid as qid
    from email_operational_alerts a join email_messages m on m.id = a.email_message_id
    where a.kind = 'enquiry'
  ),
  mail as (
    select i.id,
      least(
        (select min(coalesce(o.sent_at, o.created_at)) from email_messages o
          where o.conversation_id = i.conversation_id and o.direction = 'out'
            and coalesce(o.sent_at, o.created_at) > i.received),
        (select min(s.sent_at) from email_outbound_sends s join email_messages r on r.id = s.reply_to_message_id
          where r.conversation_id = i.conversation_id and s.status = 'sent' and s.sent_at > i.received)
      ) as replied
    from item i
  ),
  quote as (
    select i.id, q.id as qid, q.qt_no, q.status,
      (select count(*) from quotation_revisions v where v.quotation_id = q.id) as revisions,
      (select max(d.created_at) from document_shares d left join email_outbound_sends s on s.id = d.outbound_send_id
        where d.doc_type = 'quotation' and d.doc_id = q.id::text
          and (s.status = 'sent' or d.method = 'whatsapp')) as shared
    from item i join quotations q on q.id = i.qid
  )
  select i.id,
    case
      when q.status = 'Accepted' then 'accepted'
      when q.status = 'Rejected' or i.status = 'rejected' then 'rejected'
      when q.revisions > 1 then 'revised'
      when q.shared is not null or q.status = 'Sent' then 'sent'
      when q.qid is not null then 'quoted'
      when exists (select 1 from email_messages x where x.conversation_id = i.conversation_id
                    and x.direction = 'in' and coalesce(x.sent_at, x.created_at) > ml.replied) then 'clarified'
      when ml.replied is not null then 'acknowledged'
      when coalesce((assistant_settings() ->> 'followUpDays')::int, 2) * interval '1 day' < now() - i.received then 'unanswered'
      when i.assigned_to is not null then 'assigned'
      else 'received'
    end,
    q.qid, q.qt_no, i.received, ml.replied,
    (select max(coalesce(x.sent_at, x.created_at)) from email_messages x
      where x.conversation_id = i.conversation_id and x.direction = 'in'
        and coalesce(x.sent_at, x.created_at) > ml.replied),
    q.shared
  from item i join mail ml on ml.id = i.id left join quote q on q.id = i.id
$$;
revoke all on function public.enquiry_lifecycle() from public, anon;
grant execute on function public.enquiry_lifecycle() to authenticated;

-- The day each person last saw the briefing, so it is announced once a day on any device.
create table public.assistant_briefing_reads (
  user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  day date not null
);
alter table public.assistant_briefing_reads enable row level security;
create policy assistant_briefing_reads_own on public.assistant_briefing_reads
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.assistant_briefing_reads from anon;
grant select, insert, update on public.assistant_briefing_reads to authenticated;

-- The briefing: computed from records, so it costs no AI and states nothing unrecorded.
-- Invoker rights: every section shows only what the reader may already see.
create function public.assistant_briefing()
returns table (section text, total bigint, record_type text, record_id text,
               title text, detail text, due date)
language sql stable security invoker set search_path to 'public' as $$
  with cfg as (
    select (now() at time zone 'Asia/Kolkata')::date as today,
           coalesce((assistant_settings() ->> 'briefingDays')::int, 7) as days
  ),
  items as (
    select a.* from email_operational_alerts a, cfg
    where a.status in ('new', 'acknowledged') and (a.postponed_until is null or a.postponed_until <= cfg.today)
  ),
  everything (section, record_type, record_id, title, detail, due, rank) as (
    select case i.kind when 'enquiry' then 'enquiries' when 'customer_po' then 'purchase_orders'
             when 'complaint' then 'complaints' when 'drawing' then 'drawings' when 'finance' then 'finance'
             when 'project_update' then 'developments' when 'follow_up' then 'follow_ups' else 'other_email' end,
           'action', i.id::text, i.summary, i.severity || ' priority', i.due_date,
           row_number() over (order by array_position(array['critical','high','medium','low'], i.severity), i.created_at desc)
    from items i
    union all
    select 'overdue_tasks', 'action', i.id::text, i.summary, 'Assistant item past its date', i.due_date,
           row_number() over (order by i.due_date)
    from items i, cfg where i.due_date < cfg.today
    union all
    select 'quotations', 'quotation', q.id::text, q.qt_no,
           case q.status when 'Draft' then 'Draft, not sent' else 'Sent, no decision recorded' end,
           q.valid_until, row_number() over (order by q.created_at desc)
    from quotations q where q.status in ('Draft', 'Sent') and q.created_at > now() - interval '90 days'
    union all
    select 'unanswered', 'email', s.message_id::text, coalesce(nullif(m.subject, ''), '(no subject)'),
           m.from_address, s.last_inbound_at::date, row_number() over (order by s.last_inbound_at desc)
    from email_conversation_states() s join email_messages m on m.id = s.message_id
    where s.state = 'awaiting_reply'
    union all
    select 'deliveries', 'project', p.id::text, concat_ws(' · ', p.project_number, p.name),
           case when d.due < cfg.today then 'Delivery date passed' else 'Delivery due' end, d.due,
           row_number() over (order by d.due)
    from cfg, projects p
    cross join lateral (select coalesce(p.customer_committed_delivery_date, p.target_completion_date) as due) d
    where p.actual_completion_date is null and coalesce(p.status, '') not in ('Completed', 'Cancelled')
      and d.due <= cfg.today + cfg.days and d.due >= cfg.today - 30
    union all
    select 'receivables', 'invoice', v.id::text, v.inv_no,
           'Outstanding ' || to_char(v.total_amount - coalesce(v.paid_amount, 0), 'FM9999999990.00'),
           v.due_date, row_number() over (order by v.due_date)
    from invoices v, cfg
    where coalesce(v.invoice_type, 'tax') <> 'proforma' and v.total_amount - coalesce(v.paid_amount, 0) >= 1
      and v.due_date < cfg.today
    union all
    select 'payables', 'payable', y.id::text, concat_ws(' · ', y.vendor_name, y.bill_number),
           'To pay ' || to_char(y.total_amount - coalesce(y.paid_amount, 0), 'FM9999999990.00'),
           y.due_date, row_number() over (order by y.due_date)
    from payables y, cfg
    where y.total_amount - coalesce(y.paid_amount, 0) >= 1 and y.due_date <= cfg.today + cfg.days
    union all
    select 'supplier_commitments', 'company_po', c.id::text, concat_ws(' · ', c.cpo_number, c.vendor_name),
           'Expected from supplier', c.expected_delivery_date,
           row_number() over (order by c.expected_delivery_date)
    from company_pos c, cfg
    where c.status <> 'Received' and c.expected_delivery_date <= cfg.today + cfg.days
      and c.expected_delivery_date >= cfg.today - 60
    union all
    select 'overdue_tasks', 'job_card', j.id::text, concat_ws(' · ', j.job_no, j.employee_name),
           'Job card open past the project date', d.due, row_number() over (order by d.due)
    from cfg, job_cards j join projects p on p.id = j.project_id
    cross join lateral (select coalesce(p.customer_committed_delivery_date, p.target_completion_date) as due) d
    where j.status <> 'Completed' and d.due < cfg.today and d.due >= cfg.today - 30
  ),
  counted as (
    select e.*, count(*) over (partition by e.section) as total,
           row_number() over (partition by e.section order by e.rank) as n
    from everything e
  )
  select c.section, c.total, c.record_type, c.record_id, c.title, c.detail, c.due
  from counted c where c.n <= 10 order by c.section, c.n
$$;
revoke all on function public.assistant_briefing() from public, anon;
grant execute on function public.assistant_briefing() to authenticated;

-- Reminders and escalation. Each reason fires once per item; an unchanged item stays quiet.
-- Run by the scheduler only, and only inside working hours (India time).
create function public.assistant_run_reminders(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare
  v_local timestamp := p_now at time zone 'Asia/Kolkata';
  v_today date := (p_now at time zone 'Asia/Kolkata')::date;
  v_org record;
  v_cfg jsonb;
  v_item record;
  v_reason text;
  v_severity text;
  v_to uuid;
  v_count integer := 0;
  v_added integer;
begin
  for v_org in select distinct organization_id as id from email_accounts loop
    v_cfg := assistant_settings(v_org.id);
    continue when v_cfg is null or not (v_cfg -> 'workDays') @> to_jsonb(extract(isodow from v_local)::int)
      or extract(hour from v_local) < (v_cfg ->> 'workStart')::int
      or extract(hour from v_local) >= (v_cfg ->> 'workEnd')::int;

    for v_item in
      select a.*, coalesce(a.details -> 'reminded', '{}') as reminded,
             coalesce(m.sent_at, m.created_at) as received, m.conversation_id
      from email_operational_alerts a left join email_messages m on m.id = a.email_message_id
      where a.organization_id = v_org.id and a.status in ('new', 'acknowledged')
        and a.issue_type <> 'mailbox_connection'
        and (a.postponed_until is null or a.postponed_until <= v_today)
    loop
      v_reason := case
        when v_item.due_date < v_today and not v_item.reminded ? 'overdue' then 'overdue'
        when v_item.due_date between v_today and v_today + 1 and not v_item.reminded ? 'dueSoon' then 'dueSoon'
        when v_item.postponed_until = v_today and v_item.reminded ->> 'back' is distinct from v_today::text then 'back'
        when v_item.kind in ('enquiry', 'complaint', 'customer_po') and v_item.reminded = '{}'::jsonb
          and v_item.received < p_now - (v_cfg ->> 'followUpDays')::int * interval '1 day'
          and not exists (select 1 from email_messages o where o.conversation_id = v_item.conversation_id
                            and o.direction = 'out' and coalesce(o.sent_at, o.created_at) > v_item.received)
          and not exists (select 1 from email_outbound_sends s join email_messages r on r.id = s.reply_to_message_id
                            where r.conversation_id = v_item.conversation_id and s.status = 'sent'
                              and s.sent_at > v_item.received)
          then 'noReply'
      end;
      continue when v_reason is null;

      v_severity := v_item.severity;
      v_to := v_item.assigned_to;
      if v_reason = 'overdue' then
        v_severity := case v_item.severity when 'low' then 'medium' when 'medium' then 'high' else 'critical' end;
        -- hand an ownerless overdue item to the escalation contact, if they may read that mailbox
        if v_to is null then
          select p.id into v_to from profiles p
          where p.id = nullif(v_cfg ->> 'escalateTo', '')::uuid and p.is_active and p.organization_id = v_org.id
            and (exists (select 1 from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = p.id and r.is_admin)
              or exists (select 1 from email_mailbox_access x where x.user_id = p.id and x.email_account_id = v_item.email_account_id));
        end if;
      end if;

      update email_operational_alerts
      set details = jsonb_set(details, '{reminded}', v_item.reminded || jsonb_build_object(v_reason, v_today)),
          severity = v_severity, assigned_to = v_to, read_by = '{}'
      where id = v_item.id;
      v_count := v_count + 1;
    end loop;

    -- quotations emailed from FabFlow that the customer has not answered
    insert into email_operational_alerts (organization_id, email_account_id, created_by, kind, issue_type,
      severity, confidence, summary, matched_records, details, recommended_action, due_date)
    select v_org.id, s.email_account_id, null, 'follow_up', 'follow_up_reminder', 'medium', 'high_confidence',
      'No reply yet on quotation ' || q.qt_no || ' sent on ' || to_char(s.sent_at at time zone 'Asia/Kolkata', 'DD Mon'),
      jsonb_build_array(jsonb_build_object('type', 'quotation', 'id', q.id, 'label', q.qt_no, 'confidence', 'high_confidence')),
      jsonb_build_object('quotationId', q.id, 'quotationNo', q.qt_no, 'sendId', s.id,
        'to', s.to_addresses, 'sentAt', s.sent_at),
      'Send a follow-up, or record the customer''s decision on the quotation.',
      null
    from quotations q
    cross join lateral (
      select s.* from document_shares d join email_outbound_sends s on s.id = d.outbound_send_id
      where d.organization_id = v_org.id and d.doc_type = 'quotation' and d.doc_id = q.id::text and s.status = 'sent'
      order by s.sent_at desc limit 1) s
    where q.organization_id = v_org.id and q.status = 'Sent'
      and s.sent_at < p_now - (v_cfg ->> 'quoteFollowUpDays')::int * interval '1 day'
      and s.sent_at > p_now - interval '90 days'
      and not exists (select 1 from email_messages m
        where m.organization_id = v_org.id and m.direction = 'in' and coalesce(m.sent_at, m.created_at) > s.sent_at
          and lower(m.from_address) in (select lower(t) from jsonb_array_elements_text(s.to_addresses) t))
      and not exists (select 1 from email_operational_alerts x
        where x.organization_id = v_org.id and x.kind = 'follow_up' and x.details ->> 'sendId' = s.id::text);
    get diagnostics v_added = row_count;
    v_count := v_count + v_added;
  end loop;
  return v_count;
end $$;
revoke all on function public.assistant_run_reminders(timestamptz) from public, anon, authenticated;
grant execute on function public.assistant_run_reminders(timestamptz) to service_role;

-- Scheduler: reminders hourly. The monitor is now called straight after a sync that
-- brought new mail, so its schedule is only the recovery path (5 minutes, not 15).
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('assistant-reminders', '7 * * * *', 'select public.assistant_run_reminders()');
    perform cron.alter_job(jobid, schedule := '*/5 * * * *') from cron.job where jobname = 'email-monitor-scan';
  end if;
end $$;
