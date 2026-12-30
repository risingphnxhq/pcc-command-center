-- SOURCE ONLY: narrowly scoped self-session introspection, not a decision or a role grant.
create schema if not exists pcc_founder_decision_private;
revoke all on schema pcc_founder_decision_private from public,anon,authenticated;
create or replace function pcc_founder_decision_private.session_active_v1()
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(auth.role()='authenticated',false) and auth.uid() is not null
   and exists(select 1 from auth.sessions s join auth.users u on u.id=s.user_id
     where s.id::text=auth.jwt()->>'session_id' and s.user_id=auth.uid()
       and (s.not_after is null or s.not_after>now())
       and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())
       and u.deleted_at is null)
   and exists(select 1 from pcc_hq.founder_private_subjects b
     where b.auth_subject=auth.uid() and b.office_id='PHOENIX_KING' and b.state='ACTIVE')
$$;
revoke all on function pcc_founder_decision_private.session_active_v1() from public,anon,authenticated,service_role;
grant usage on schema pcc_founder_decision_private to authenticated;
grant execute on function pcc_founder_decision_private.session_active_v1() to authenticated;
create or replace function public.pcc_founder_decision_session_active_v1()
returns boolean language sql stable security invoker set search_path='' as $$
 select pcc_founder_decision_private.session_active_v1()
$$;
revoke all on function public.pcc_founder_decision_session_active_v1() from public,anon,authenticated,service_role;
grant execute on function public.pcc_founder_decision_session_active_v1() to authenticated;
-- No broad auth table grants; private helper accepts no user or session arguments, checks authenticated JWT subject and own current session.
