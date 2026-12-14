-- 91-inventory.sql
--
-- What it does: takes an inventory of every schema's objects, so a migration
-- run can be shown to have changed nothing outside signudoc (AC-008, AC-009
-- of specs/001-foundation). It changes nothing.
--
-- Where to run it: the production-deployer runs it through the Supabase MCP
-- server, as this whole committed file, unchanged: before and after the
-- provisioning scripts, before and after `npm run db:migrate` on development,
-- and around the production build. Save both results and compare
-- them: every row with ours = false must be identical (same count, same md5).
-- The neighbours are live applications, so a difference outside signudoc
-- can also be their own deployment; check the names before raising an alarm.
--
-- Catalog only: it reads object names from pg_class, pg_proc, pg_type,
-- pg_constraint, pg_trigger, pg_policy, pg_event_trigger and pg_extension.
-- It never reads a row of another application's tables. The one table it
-- reads is SignuDoc's own signudoc.signudoc_migrations, and only when it
-- exists.
--
-- Columns: schema, kind, ours, objects (count), md5 (of the sorted names),
-- detail (the applied migration versions, on the last row only).
-- Database-wide objects (event triggers, extensions) use schema '(database)'.

with
  ns as (
    select oid, nspname
      from pg_namespace
     where nspname not in ('pg_catalog', 'information_schema')
       and nspname not like 'pg\_toast%'
       and nspname not like 'pg\_temp\_%'
  ),
  item (schema, kind, name) as (
    select n.nspname,
           'relation ' || case c.relkind
             when 'r' then 'table' when 'p' then 'partitioned table'
             when 'v' then 'view' when 'm' then 'materialized view'
             when 'S' then 'sequence' when 'f' then 'foreign table'
             when 'i' then 'index' when 'I' then 'partitioned index'
             when 'c' then 'composite type' when 't' then 'toast table'
             else c.relkind::text end,
           c.relname::text
      from pg_class c join ns n on n.oid = c.relnamespace
    union all
    select n.nspname, 'function',
           p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'
      from pg_proc p join ns n on n.oid = p.pronamespace
    union all
    select n.nspname, 'type', t.typname::text
      from pg_type t join ns n on n.oid = t.typnamespace
    union all
    select n.nspname, 'constraint',
           coalesce(r.relname::text, '(domain)') || '.' || c.conname
      from pg_constraint c
      join ns n on n.oid = c.connamespace
      left join pg_class r on r.oid = c.conrelid
    union all
    select n.nspname, 'trigger', r.relname || '.' || t.tgname
      from pg_trigger t
      join pg_class r on r.oid = t.tgrelid
      join ns n on n.oid = r.relnamespace
     where not t.tgisinternal
    union all
    select n.nspname, 'policy', r.relname || '.' || p.polname
      from pg_policy p
      join pg_class r on r.oid = p.polrelid
      join ns n on n.oid = r.relnamespace
    union all
    select '(database)', 'event trigger',
           e.evtname || ' ' || e.evtevent || ' ' || e.evtenabled::text
      from pg_event_trigger e
    union all
    select '(database)', 'extension',
           x.extname || ' ' || x.extversion || ' in '
             || x.extnamespace::regnamespace::text
      from pg_extension x
  ),
  summary as (
    select schema, kind, schema = 'signudoc' as ours,
           count(*) as objects,
           md5(string_agg(name, E'\n' order by name collate "C")) as md5,
           null::text as detail
      from item
     group by schema, kind
  ),
  migrations as (
    select 'signudoc' as schema, 'applied migrations' as kind, true as ours,
           v.objects, md5(coalesce(v.versions, '')) as md5, v.versions as detail
      from (
        select case when to_regclass('signudoc.signudoc_migrations') is not null
                 then (xpath('/row/n/text()', query_to_xml(
                   'select count(*) as n from signudoc.signudoc_migrations',
                   false, true, '')))[1]::text::bigint
                 else 0 end as objects,
               case when to_regclass('signudoc.signudoc_migrations') is not null
                 then (xpath('/row/v/text()', query_to_xml(
                   'select string_agg(version, '' '' order by version) as v
                      from signudoc.signudoc_migrations',
                   false, true, '')))[1]::text
               end as versions
      ) v
  )
select schema, kind, ours, objects, md5, detail
  from (
    select *, 0 as part from summary
    union all
    select *, 1 from migrations
  ) r
 order by part, ours, schema collate "C", kind collate "C";
