-- 1. "Awaiting reply" only looks at mail inside each mailbox's history period: replies to older
--    mail were never read from Sent. Nothing is deleted; an earlier date brings it back.
create or replace function public.email_conversation_states()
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
      (m.email_account_id in (select id from mine)) as readable,
      (coalesce(m.sent_at, m.created_at) at time zone 'Asia/Kolkata')::date >=
        (select h.sync_from from email_accounts h where h.id = m.email_account_id) as in_history
    from email_messages m join visible v on v.conversation_id = m.conversation_id
    where m.organization_id = current_organization_id()
  ),
  inbound as (
    select distinct on (msgs.conversation_id) msgs.conversation_id, msgs.id, msgs.at, msgs.from_address, msgs.is_automated
    from msgs where not ours and readable and in_history order by msgs.conversation_id, msgs.at desc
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
-- 2. Keep one week of scheduler run records. Only this table is touched.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('prune-scheduler-log', '37 2 * * *',
      $job$delete from cron.job_run_details where coalesce(end_time, start_time) < now() - interval '7 days'$job$);
    delete from cron.job_run_details where coalesce(end_time, start_time) < now() - interval '7 days';
  end if;
end $$;
