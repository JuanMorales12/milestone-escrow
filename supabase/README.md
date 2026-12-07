# Supabase read API

The Ponder indexer writes to a Postgres schema that is **never exposed** to the public API. The web app reads through a second schema made of views.

| Schema | Owner of the data | Exposed to PostgREST | Who can do what |
| --- | --- | --- | --- |
| `ponder_<network>` (e.g. `ponder_base_sepolia`) | Ponder (connects as `postgres`) | No | `anon`/`authenticated`: `SELECT` through an RLS policy; nobody else but the table owner writes |
| `api_<network>` (e.g. `api_base_sepolia`) | `supabase/sql/expose_network.sql` | Yes | `anon`/`authenticated`: `SELECT` only |

`sql/expose_network.sql` is a template (`{{PONDER}}`, `{{API}}`) rendered and applied by `indexer/scripts/db-apply.mjs`. It is idempotent.

## Row level security

- RLS is **enabled** on the indexed tables with one policy, `public_read` (`for select to anon, authenticated using (true)`): on-chain data is public, so public read is the right policy.
- There is **no** `insert`/`update`/`delete` policy and no such privilege is granted, so the publishable key cannot modify anything. Ponder is unaffected: it connects as the table owner, which bypasses RLS.
- The views use `security_invoker = true`: they run with the caller's rights, so RLS on the tables is what gates access (no `SECURITY DEFINER` bypass, which Supabase's advisor flags).
- Amount columns are cast to `text` in the views so JSON never rounds `uint256` values; the web app parses them as `bigint`.

## Views

| View | Contents |
| --- | --- |
| `escrows` | one row per escrow with running totals: `locked`, `released`, `refunded`, open/total disputes |
| `milestones` | one row per milestone: status, amount, delivery URI, dispute split |
| `escrow_events` | append-only activity feed (timeline of every escrow, global history) |
| `dashboard_stats` | one row of protocol-wide totals |
| `indexer_status` | last block the indexer has processed (the web app fetches anything newer over RPC) |

## Apply

```bash
cd indexer
# direct Postgres (DATABASE_URL, e.g. the session pooler):
npm run db:apply -- --network base-sepolia
# or over HTTPS with a Supabase personal access token (works from hosts without outbound Postgres):
SUPABASE_ACCESS_TOKEN=… SUPABASE_PROJECT_REF=… npm run db:apply -- --network base-sepolia --via api
```

With a token and project ref, the script also adds `api_<network>` to PostgREST's exposed schemas (additive). Otherwise add it by hand in *Settings → API → Exposed schemas*.

Never put the access token, the database password or the `service_role`/secret key in the web app or in git. The web app only needs the project URL and the **publishable** key, which is public by design.
