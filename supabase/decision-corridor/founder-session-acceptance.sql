\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create schema pcc_hq;
create table auth.users(id uuid primary key,email_confirmed_at timestamptz,banned_until timestamptz,deleted_at timestamptz);
create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
create table pcc_hq.founder_private_subjects(auth_subject uuid,office_id text,state text);
create function auth.role() returns text language sql stable as $$select current_setting('request.jwt.claim.role',true)$$;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create function auth.jwt() returns jsonb language sql stable as $$select current_setting('request.jwt.claims',true)::jsonb$$;
grant usage on schema auth to authenticated;
insert into auth.users values('10000000-0000-4000-8000-000000000001',now(),null,null),('10000000-0000-4000-8000-000000000002',now(),null,null);
insert into auth.sessions values('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',null),('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002',null);
insert into pcc_hq.founder_private_subjects values('10000000-0000-4000-8000-000000000001','PHOENIX_KING','ACTIVE');
\ir founder-session-verifier.sql
set role authenticated;
set request.jwt.claim.role='authenticated';
set request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
set request.jwt.claims='{"session_id":"20000000-0000-4000-8000-000000000001"}';
do $$begin
 if not public.pcc_founder_decision_session_active_v1() then raise exception 'ACTIVE_FOUNDER_HELD';end if;
 if has_table_privilege('authenticated','auth.sessions','SELECT') then raise exception 'SESSION_TABLE_EXPOSED';end if;
end$$;
set request.jwt.claims='{"session_id":"20000000-0000-4000-8000-000000000002"}';
do $$begin if public.pcc_founder_decision_session_active_v1() then raise exception 'WRONG_SESSION_AUTHORIZED';end if;end$$;
set request.jwt.claim.sub='10000000-0000-4000-8000-000000000002';
do $$begin if public.pcc_founder_decision_session_active_v1() then raise exception 'NON_FOUNDER_AUTHORIZED';end if;end$$;
reset role;
delete from auth.sessions where id='20000000-0000-4000-8000-000000000001';
set role authenticated;
set request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
set request.jwt.claims='{"session_id":"20000000-0000-4000-8000-000000000001"}';
do $$begin if public.pcc_founder_decision_session_active_v1() then raise exception 'REVOKED_SESSION_AUTHORIZED';end if;end$$;
reset role;
do $$begin if has_function_privilege('anon','public.pcc_founder_decision_session_active_v1()','EXECUTE') or has_function_privilege('service_role','public.pcc_founder_decision_session_active_v1()','EXECUTE') then raise exception 'INVALID_RPC_GRANT';end if;end$$;
