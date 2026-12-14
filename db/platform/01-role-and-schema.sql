-- 01-role-and-schema.sql
--
-- What it does: creates the login role signudoc_app (no password) and the
-- schema signudoc owned by it. Nothing else in the database is touched.
--
-- Where to run it: the DEVELOPMENT project first (vtuafbtzybztozoucajw), then,
-- after the rehearsal, the PRODUCTION project (lumdcicucgjwtccycxtk), as
-- postgres. The production-deployer runs it through the Supabase MCP server,
-- as this whole committed file, unchanged; on production only after the human
-- has typed "provision production". Safe to run again: a second run changes
-- nothing.
--
-- Then 02-limits.sql, 03-grants.sql and 90-verify.sql. The human then sets the
-- password and checks the Exposed schemas, as db/platform/README.md explains.
--
-- How to check it worked (also covered by 90-verify.sql):
--   select rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb,
--          rolcanlogin, rolreplication, rolbypassrls
--     from pg_roles where rolname = 'signudoc_app';
--   -- one row: only rolcanlogin is true
--   select nspname, pg_get_userbyid(nspowner) as owner
--     from pg_namespace where nspname = 'signudoc';
--   -- one row: owner signudoc_app

do $$
declare
  existing pg_roles%rowtype;
begin
  select * into existing from pg_roles where rolname = 'signudoc_app';

  if not found then
    -- No password here: the human sets it afterwards with a SCRAM verifier,
    -- so the password never appears in a file or in the query history.
    create role signudoc_app
      login noinherit nosuperuser nocreatedb nocreaterole nobypassrls noreplication;
  elsif existing.rolsuper or existing.rolcreaterole or existing.rolcreatedb
     or existing.rolbypassrls or existing.rolreplication or existing.rolinherit
     or not existing.rolcanlogin then
    -- Changing these attributes needs rights the editor's user may not have,
    -- so a role that drifted is reported, not silently "fixed".
    raise exception 'Role signudoc_app exists with unsafe attributes (superuser, createrole, createdb, bypassrls, replication, inherit, or no login). Investigate before going on.';
  end if;
end
$$;

-- On Supabase, postgres is not a superuser. To create a schema owned by
-- another role, the creator must be able to SET ROLE to it (Postgres 16 and
-- later; plain membership before 16). Supabase's own guide grants custom roles
-- to postgres for the same reason, so the dashboard can see their objects.
-- This makes postgres a member of signudoc_app, never the other way round:
-- signudoc_app gains nothing.
do $$
declare
  can_set boolean;
begin
  if (select rolsuper from pg_roles where rolname = current_user) then
    return;
  end if;

  if current_setting('server_version_num')::int >= 160000 then
    can_set := pg_has_role(current_user, 'signudoc_app', 'SET');
  else
    can_set := pg_has_role(current_user, 'signudoc_app', 'MEMBER');
  end if;

  if not can_set then
    execute format('grant signudoc_app to %I', current_user);
  end if;
end
$$;

create schema if not exists signudoc authorization signudoc_app;

do $$
begin
  if (select pg_get_userbyid(nspowner) from pg_namespace where nspname = 'signudoc')
     <> 'signudoc_app' then
    raise exception 'Schema signudoc exists but is not owned by signudoc_app. Investigate before going on.';
  end if;
end
$$;
