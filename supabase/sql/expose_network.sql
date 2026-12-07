-- Read API for one indexed network.
--
--   {{PONDER}}  schema Ponder writes to (DATABASE_SCHEMA / --schema), e.g. ponder_base_sepolia
--   {{API}}     schema exposed through PostgREST, e.g. api_base_sepolia
--
-- Rendered and applied by `npm run db:apply` (indexer/). Idempotent: safe to re-run after every Ponder
-- (re)deploy. It must run AFTER Ponder created its tables (first `ponder start`).
--
-- Security model
--   * Ponder connects as the table owner (`postgres`), which bypasses RLS, so indexing is unaffected.
--   * The Ponder tables have RLS enabled with a single read-only policy for anon/authenticated.
--     Nothing grants INSERT/UPDATE/DELETE to them, so the public API cannot write indexed data.
--   * The API views are `security_invoker`: they run with the caller's rights, so RLS on the tables
--     is what actually gates access (no SECURITY DEFINER bypass).
--   * Amount columns are cast to text so JSON never rounds uint256 values.

create schema if not exists {{API}};

do $$
declare
  t text;
begin
  foreach t in array array['escrow', 'milestone', 'escrow_event', '_ponder_checkpoint'] loop
    execute format('alter table %I.%I enable row level security', '{{PONDER}}', t);
    execute format('drop policy if exists public_read on %I.%I', '{{PONDER}}', t);
    execute format(
      'create policy public_read on %I.%I for select to anon, authenticated using (true)', '{{PONDER}}', t
    );
    execute format('revoke all on %I.%I from anon, authenticated', '{{PONDER}}', t);
    execute format('grant select on %I.%I to anon, authenticated', '{{PONDER}}', t);
  end loop;
end
$$;

grant usage on schema {{PONDER}} to anon, authenticated;
grant usage on schema {{API}} to anon, authenticated;

create or replace view {{API}}.escrows with (security_invoker = true) as
select
  id, client, freelancer, arbiter, token, deadline, metadata_uri, milestone_count,
  total_amount::text as total_amount,
  locked::text as locked,
  released::text as released,
  refunded::text as refunded,
  open_disputes, total_disputes, created_at, created_block, updated_at
from {{PONDER}}.escrow;

create or replace view {{API}}.milestones with (security_invoker = true) as
select
  escrow_id, "index",
  amount::text as amount,
  status, delivery_uri,
  freelancer_amount::text as freelancer_amount,
  client_amount::text as client_amount,
  updated_at
from {{PONDER}}.milestone;

create or replace view {{API}}.escrow_events with (security_invoker = true) as
select
  id, escrow_id, milestone_index, kind, actor,
  amount::text as amount,
  counter_amount::text as counter_amount,
  detail, block_number, log_index, "timestamp", tx_hash
from {{PONDER}}.escrow_event;

-- Protocol-wide totals for the dashboard (one row, also when nothing is indexed yet).
create or replace view {{API}}.dashboard_stats with (security_invoker = true) as
select
  (select count(*) from {{PONDER}}.escrow)::int as escrow_count,
  coalesce((select sum(total_amount) from {{PONDER}}.escrow), 0)::text as total_deposited,
  coalesce((select sum(locked) from {{PONDER}}.escrow), 0)::text as total_locked,
  coalesce((select sum(released) from {{PONDER}}.escrow), 0)::text as total_released,
  coalesce((select sum(refunded) from {{PONDER}}.escrow), 0)::text as total_refunded,
  coalesce((select sum(open_disputes) from {{PONDER}}.escrow), 0)::int as open_disputes,
  coalesce((select sum(total_disputes) from {{PONDER}}.escrow), 0)::int as total_disputes,
  coalesce((select max(block_number) from {{PONDER}}.escrow_event), 0) as last_indexed_block;

-- How far the indexer has processed. Ponder keeps a checkpoint per chain in `_ponder_checkpoint`; its
-- text encoding is: 10 digits timestamp | 16 chain id | 16 block number | 16 tx index | 1 | 16 event index.
-- The web app uses this block to know which events it must still fetch over RPC (the "tail").
create or replace view {{API}}.indexer_status with (security_invoker = true) as
select
  chain_id,
  substring(latest_checkpoint from 27 for 16)::numeric as indexed_block
from {{PONDER}}._ponder_checkpoint;

-- Read-only API: no table privileges beyond SELECT, whatever the schema defaults are.
revoke all on all tables in schema {{API}} from anon, authenticated;
grant select on all tables in schema {{API}} to anon, authenticated;

notify pgrst, 'reload schema';
