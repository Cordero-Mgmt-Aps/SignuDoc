-- 03-grants.sql
--
-- What it does: makes sure nobody but signudoc_app can use the schema
-- signudoc: not PUBLIC, not the Data API roles (anon, authenticated,
-- service_role). It only revokes; it grants nothing. It changes nothing
-- outside the schema signudoc and the role signudoc_app: no other schema, no
-- project-wide setting, no extension. Run after 02-limits.sql.
--
-- Where to run it: development project first, then production, as postgres.
-- The production-deployer runs it through the Supabase MCP server, as this
-- whole committed file, unchanged; on production only after the human has
-- typed "provision production". Safe to run again, also after the migrations
-- have created tables (it then also closes those).
--
-- It acts as signudoc_app (SET ROLE), so every revoke is made by the owner of
-- the objects. 01-role-and-schema.sql gave postgres the right to do that.
--
-- Not done here, by design: the schema is not added to the Data API's
-- exposed schemas (Settings, API). The human checks there that signudoc is
-- not listed.
--
-- How to check it worked (also covered by 90-verify.sql):
--   select nspacl from pg_namespace where nspname = 'signudoc';
--   -- null, or only signudoc_app=UC/signudoc_app
--   select defaclobjtype, defaclacl from pg_default_acl
--    where defaclrole = 'signudoc_app'::regrole;
--   -- the 'f' row lists only signudoc_app=X/signudoc_app

set role signudoc_app;

do $$
declare
  grantee text;
begin
  -- PUBLIC, plus the Supabase API roles that exist on this database (they do
  -- on every Supabase project; a plain Postgres may not have them).
  for grantee in
    select 'public'
    union all
    select quote_ident(rolname) from pg_roles
     where rolname in ('anon', 'authenticated', 'service_role')
  loop
    execute format('revoke all on schema signudoc from %s', grantee);
    execute format('revoke all on all tables in schema signudoc from %s', grantee);
    execute format('revoke all on all sequences in schema signudoc from %s', grantee);
    execute format('revoke all on all routines in schema signudoc from %s', grantee);
  end loop;
end
$$;

-- Default privileges for what signudoc_app creates from now on. Postgres gives
-- PUBLIC EXECUTE on every new function by default. That built-in default is a
-- global one, and a per-schema ("in schema") revoke cannot remove a global
-- default, so these are global for the role. They affect only objects that
-- signudoc_app creates, and it can create objects only in signudoc.
alter default privileges revoke all on tables from public;
alter default privileges revoke all on sequences from public;
alter default privileges revoke all on functions from public;

reset role;
