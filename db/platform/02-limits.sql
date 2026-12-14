-- 02-limits.sql
--
-- What it does: bounds the role signudoc_app so a SignuDoc bug or a slow
-- migration cannot use up the shared connections or hold a lock the other
-- applications wait on. Run after 01-role-and-schema.sql.
--
-- Where to run it: development project first, then production, as postgres.
-- The production-deployer runs it through the Supabase MCP server, as this
-- whole committed file, unchanged; on production only after the human has
-- typed "provision production". Safe to run again.
--
-- The numbers are decided in specs/001-foundation/tasks.md (Approach):
--   connection limit 10        one sixth of max_connections = 60, leaving
--                              about 47 for Supabase's services and the three
--                              neighbours. Production must have at least 60.
--   statement_timeout 60s      below the project's 120 s default.
--   lock_timeout 10s           a migration waiting for a lock gives up instead
--                              of queueing everyone else behind it.
--   idle_in_transaction 60s    a forgotten open transaction is ended.
--   search_path signudoc       unqualified names resolve in our schema only.
--                              Role settings apply to every backend the pooler
--                              opens for this role.
-- These apply to new sessions only. Existing sessions keep the old values
-- until they reconnect.
--
-- How to check it worked (also covered by 90-verify.sql):
--   select rolconnlimit, rolconfig from pg_roles where rolname = 'signudoc_app';
--   -- 10 | {statement_timeout=60s,lock_timeout=10s,
--   --       idle_in_transaction_session_timeout=60s,search_path=signudoc}

alter role signudoc_app connection limit 10;
alter role signudoc_app set statement_timeout = '60s';
alter role signudoc_app set lock_timeout = '10s';
alter role signudoc_app set idle_in_transaction_session_timeout = '60s';
alter role signudoc_app set search_path = signudoc;
