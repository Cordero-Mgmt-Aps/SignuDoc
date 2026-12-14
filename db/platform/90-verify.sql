-- 90-verify.sql
--
-- What it does: checks that the role signudoc_app and the schema signudoc are
-- set up as the isolation contract requires (docs/harness/shared-supabase.md,
-- AC-006 and AC-007 of specs/001-foundation). It changes nothing.
--
-- Where to run it: after 01, 02 and 03, on the project just provisioned
-- (development first, then production), as postgres. The production-deployer
-- runs it through the Supabase MCP server, as this whole committed file,
-- unchanged, after provisioning and again before a rehearsal and a release.
-- It needs the role signudoc_app to exist: before 01 has run, it stops with
-- an error.
--
-- Catalog only: it reads pg_roles, pg_auth_members, pg_db_role_setting,
-- pg_namespace, pg_class, pg_proc, pg_type, pg_constraint, pg_default_acl and
-- the has_*_privilege functions. It never reads a row of another
-- application's tables, only their names and permissions.
--
-- How to read the result: one result set, columns check, expected, actual, ok.
--   ok = true    the check passed.
--   ok = false   stop: the production-deployer reports the row; nobody sets
--                the password or runs the migrations until it is fixed.
--   ok is empty  a value written down for the record, not a pass/fail check.
-- Every row with a value in ok must be true.
--
-- Not checkable in SQL: the Data API's exposed schemas live in the project
-- settings. The human checks Settings, API, Exposed schemas: signudoc must not
-- be listed.
-- The rows "API roles ..." below prove that even if it were listed, the API
-- roles could not use anything in it.

with
  app as (
    select * from pg_roles where rolname = 'signudoc_app'
  ),
  sch as (
    select * from pg_namespace where nspname = 'signudoc'
  ),
  -- Schemas that belong to neither SignuDoc nor the Postgres system catalogs.
  other_ns as (
    select oid, nspname
      from pg_namespace
     where nspname <> 'signudoc'
       and nspname not in ('pg_catalog', 'information_schema')
       and nspname not like 'pg\_toast%'
       and nspname not like 'pg\_temp\_%'
  ),
  api_roles as (
    select oid, rolname
      from pg_roles
     where rolname in ('anon', 'authenticated', 'service_role')
  ),
  setting as (
    select split_part(c, '=', 1) as name,
           substr(c, length(split_part(c, '=', 1)) + 2) as value
      from app, unnest(app.rolconfig) as c
  ),
  -- Relations outside signudoc where signudoc_app holds any privilege
  -- (directly or through PUBLIC), and whether it can reach the schema at all.
  -- A privilege without USAGE on the schema cannot be used, so the AC-007
  -- check counts only relations it can actually reach; the others are listed
  -- for the record (Supabase grants a few extension views to PUBLIC).
  foreign_rel as (
    select n.nspname || '.' || c.relname as name,
           has_schema_privilege('signudoc_app', n.oid, 'USAGE') as reachable
      from pg_class c
      join other_ns n on n.oid = c.relnamespace
     where (c.relkind in ('r', 'p', 'v', 'm', 'f')
            and (has_any_column_privilege('signudoc_app', c.oid,
                   'SELECT, INSERT, UPDATE, REFERENCES')
                 or has_table_privilege('signudoc_app', c.oid,
                   'DELETE, TRUNCATE, TRIGGER')))
        or (c.relkind = 'S'
            and has_sequence_privilege('signudoc_app', c.oid,
                  'USAGE, SELECT, UPDATE'))
  ),
  -- SECURITY DEFINER routines outside signudoc that signudoc_app can call.
  -- Such a routine runs with its owner's rights, so it could read or write
  -- another application's data on SignuDoc's behalf.
  foreign_definer as (
    select n.nspname || '.' || p.proname
             || '(' || pg_get_function_identity_arguments(p.oid) || ')' as name
      from pg_proc p
      join other_ns n on n.oid = p.pronamespace
     where p.prosecdef
       and has_schema_privilege('signudoc_app', n.oid, 'USAGE')
       and has_function_privilege('signudoc_app', p.oid, 'EXECUTE')
  ),
  -- Every ACL entry on the schema and on the objects in it, with NULL ACLs
  -- replaced by the built-in default (for functions that default includes
  -- EXECUTE for PUBLIC).
  sch_acl as (
    select 'schema signudoc' as object, a.grantee, a.privilege_type
      from sch, aclexplode(coalesce(sch.nspacl, acldefault('n', sch.nspowner))) a
    union all
    select c.relname, a.grantee, a.privilege_type
      from pg_class c, sch,
           aclexplode(coalesce(c.relacl,
             acldefault(case when c.relkind = 'S' then 's' else 'r' end::"char",
                        c.relowner))) a
     where c.relnamespace = sch.oid
    union all
    select p.proname || '()', a.grantee, a.privilege_type
      from pg_proc p, sch,
           aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     where p.pronamespace = sch.oid
  ),
  results ("check", expected, actual, ok, ord) as (
    -- AC-006: the role and its attributes ---------------------------------
    select 'role signudoc_app exists and can log in', 'true',
           coalesce((select rolcanlogin::text from app), 'missing'),
           coalesce((select rolcanlogin from app), false), 10
    union all
    select 'role is not a superuser', 'false',
           (select rolsuper::text from app), (select not rolsuper from app), 11
    union all
    select 'role has no createrole', 'false',
           (select rolcreaterole::text from app),
           (select not rolcreaterole from app), 12
    union all
    select 'role has no createdb', 'false',
           (select rolcreatedb::text from app),
           (select not rolcreatedb from app), 13
    union all
    select 'role has no bypassrls', 'false',
           (select rolbypassrls::text from app),
           (select not rolbypassrls from app), 14
    union all
    select 'role has no replication', 'false',
           (select rolreplication::text from app),
           (select not rolreplication from app), 15
    union all
    select 'role does not inherit (noinherit)', 'false',
           (select rolinherit::text from app),
           (select not rolinherit from app), 16

    -- AC-006: memberships ---------------------------------------------------
    union all
    select 'role is a member of ' || r.rolname, 'false',
           pg_has_role('signudoc_app', r.oid, 'MEMBER')::text,
           not pg_has_role('signudoc_app', r.oid, 'MEMBER'), 20
      from pg_roles r
     where r.rolname in ('postgres', 'service_role', 'authenticated', 'anon')
    union all
    select 'role is a member of any role at all', 'none',
           coalesce(string_agg(pg_get_userbyid(m.roleid), ', '
                               order by pg_get_userbyid(m.roleid)), 'none'),
           count(*) = 0, 21
      from pg_auth_members m, app
     where m.member = app.oid
    union all
    select 'roles that can act as signudoc_app (record)',
           'postgres on Supabase; none on a superuser install',
           coalesce(string_agg(distinct pg_get_userbyid(m.member)::text, ', '),
                    'none'),
           null, 22
      from pg_auth_members m, app
     where m.roleid = app.oid

    -- AC-006: limits (numbers from specs/001-foundation/tasks.md) ----------
    union all
    select 'connection limit', '10',
           (select rolconnlimit::text from app),
           (select rolconnlimit = 10 from app), 30
    union all
    select 'statement_timeout', '60s',
           coalesce((select value from setting where name = 'statement_timeout'), 'not set'),
           coalesce((select value = '60s' from setting where name = 'statement_timeout'), false), 31
    union all
    select 'lock_timeout', '10s',
           coalesce((select value from setting where name = 'lock_timeout'), 'not set'),
           coalesce((select value = '10s' from setting where name = 'lock_timeout'), false), 32
    union all
    select 'idle_in_transaction_session_timeout', '60s',
           coalesce((select value from setting where name = 'idle_in_transaction_session_timeout'), 'not set'),
           coalesce((select value = '60s' from setting where name = 'idle_in_transaction_session_timeout'), false), 33
    union all
    select 'search_path', 'signudoc',
           coalesce((select value from setting where name = 'search_path'), 'not set'),
           coalesce((select value = 'signudoc' from setting where name = 'search_path'), false), 34
    union all
    select 'no per-database setting overrides the role settings', 'none',
           coalesce(string_agg(array_to_string(s.setconfig, ', '), '; '), 'none'),
           count(*) = 0, 35
      from pg_db_role_setting s, app
     where s.setrole = app.oid and s.setdatabase <> 0
    union all
    select 'rolconfig (record)', '',
           coalesce((select array_to_string(rolconfig, ', ') from app), 'none'),
           null, 36

    -- AC-006: the schema and who may use it --------------------------------
    union all
    select 'schema signudoc exists, owned by signudoc_app', 'signudoc_app',
           coalesce((select pg_get_userbyid(nspowner)::text from sch), 'missing'),
           coalesce((select pg_get_userbyid(nspowner) = 'signudoc_app' from sch), false), 40
    union all
    select 'grants on schema signudoc and its objects to anyone but signudoc_app',
           'none',
           coalesce(string_agg(distinct object || ': '
                      || case when a.grantee = 0 then 'PUBLIC'
                              else pg_get_userbyid(a.grantee)::text end
                      || ' ' || a.privilege_type, ', '), 'none'),
           count(*) = 0, 41
      from sch_acl a
     where a.grantee <> (select oid from app)
    union all
    select 'API roles with a privilege on schema signudoc', 'none',
           coalesce(string_agg(r.rolname, ', ' order by r.rolname), 'none'),
           count(*) = 0, 42
      from api_roles r
     where has_schema_privilege(r.oid, 'signudoc', 'USAGE')
        or has_schema_privilege(r.oid, 'signudoc', 'CREATE')
    union all
    select 'API roles with a privilege on a table or sequence in signudoc', 'none',
           coalesce(string_agg(distinct r.rolname || ' on ' || c.relname, ', '), 'none'),
           count(*) = 0, 43
      from api_roles r
      join pg_class c on c.relnamespace = (select oid from sch)
     where (c.relkind in ('r', 'p', 'v', 'm', 'f')
            and (has_any_column_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
                 or has_table_privilege(r.oid, c.oid, 'DELETE, TRUNCATE, TRIGGER')))
        or (c.relkind = 'S'
            and has_sequence_privilege(r.oid, c.oid, 'USAGE, SELECT, UPDATE'))
    union all
    select 'new functions of signudoc_app: no EXECUTE for PUBLIC by default',
           'true',
           (exists (
              select 1 from pg_default_acl d, app
               where d.defaclrole = app.oid and d.defaclnamespace = 0
                 and d.defaclobjtype = 'f'
                 and not exists (select 1 from aclexplode(d.defaclacl) a
                                  where a.grantee = 0)))::text,
           exists (
              select 1 from pg_default_acl d, app
               where d.defaclrole = app.oid and d.defaclnamespace = 0
                 and d.defaclobjtype = 'f'
                 and not exists (select 1 from aclexplode(d.defaclacl) a
                                  where a.grantee = 0)), 44
    union all
    select 'default privileges that give others access to new objects in signudoc',
           'none',
           coalesce(string_agg(pg_get_userbyid(d.defaclrole) || ' ' || d.defaclobjtype::text
                      || ' -> ' || case when a.grantee = 0 then 'PUBLIC'
                                        else pg_get_userbyid(a.grantee)::text end, ', '),
                    'none'),
           count(*) = 0, 45
      from pg_default_acl d
      cross join lateral aclexplode(d.defaclacl) a
     where (d.defaclrole = (select oid from app)
            or d.defaclnamespace = (select oid from sch))
       and a.grantee <> (select oid from app)
    union all
    select 'objects in signudoc owned by another role', 'none',
           coalesce(string_agg(name, ', ' order by name), 'none'),
           count(*) = 0, 46
      from (
        select relname::text as name from pg_class
         where relnamespace = (select oid from sch)
           and relowner <> (select oid from app)
        union all
        select proname::text from pg_proc
         where pronamespace = (select oid from sch)
           and proowner <> (select oid from app)
        union all
        select typname::text from pg_type
         where typnamespace = (select oid from sch)
           and typowner <> (select oid from app)
      ) o

    -- AC-007: nothing outside signudoc -------------------------------------
    union all
    select 'tables, views, sequences outside signudoc it can reach', 'none',
           coalesce(string_agg(name, ', ' order by name), 'none'),
           count(*) = 0, 50
      from foreign_rel where reachable
    union all
    select 'privileges outside signudoc without schema USAGE (record)', '',
           coalesce(string_agg(name, ', ' order by name), 'none'),
           null, 51
      from foreign_rel where not reachable
    union all
    select 'SECURITY DEFINER routines outside signudoc it can call', 'none',
           coalesce(string_agg(name, ', ' order by name), 'none'),
           count(*) = 0, 52
      from foreign_definer
    union all
    select 'schemas other than signudoc where it can CREATE', 'none',
           coalesce(string_agg(nspname, ', ' order by nspname), 'none'),
           count(*) = 0, 53
      from other_ns
     where has_schema_privilege('signudoc_app', oid, 'CREATE')
    union all
    select 'CREATE on the database (new schemas)', 'false',
           has_database_privilege('signudoc_app', current_database(), 'CREATE')::text,
           not has_database_privilege('signudoc_app', current_database(), 'CREATE'), 54
    union all
    select 'schemas other than signudoc it has USAGE on (record)', '',
           coalesce(string_agg(nspname, ', ' order by nspname), 'none'),
           null, 55
      from other_ns
     where has_schema_privilege('signudoc_app', oid, 'USAGE')
    union all
    select 'TEMP on the database (record; PUBLIC default, session-private)', '',
           has_database_privilege('signudoc_app', current_database(), 'TEMP')::text,
           null, 56

    -- Risk in specs/001-foundation/tasks.md: constraint names that upstream
    -- migrations create must not already exist outside signudoc.
    union all
    select 'constraint names of SignuDoc migrations found outside signudoc',
           'none',
           coalesce(string_agg(n.nspname || '.' || c.conname, ', '
                               order by n.nspname, c.conname), 'none'),
           count(*) = 0, 60
      from pg_constraint c
      join other_ns n on n.oid = c.connamespace
     where c.conname in ('user_role_check', 'signers_signature_meaning_check',
                         'envelopes_signature_level_check')
  )
select "check", expected, actual, ok
  from results
 order by ord, "check";
