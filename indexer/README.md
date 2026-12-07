# Indexer (Ponder → Postgres/Supabase)

Indexes every `MilestoneEscrow` event into three tables (`escrow`, `milestone`, `escrow_event`) that the web app reads for lists, history and the dashboard. Built with [Ponder](https://ponder.sh) 0.18.

```text
chain (anvil / Base Sepolia) ──events──▶ Ponder ──writes──▶ Postgres schema ponder_<network>
                                                                 │  (RLS: public read-only)
                                                                 ▼
                                   api_<network> views (security_invoker) ──PostgREST──▶ web app
```

- `ponder.schema.ts`: the read model. `escrow` keeps running counters (`locked`, `released`, `refunded`, open disputes), `milestone` the per-milestone status and delivery URI, `escrow_event` an append-only feed.
- `src/logic.ts`: **pure** state transitions, one per event (no database, no Ponder). All the accounting lives here and is unit tested.
- `src/index.ts`: thin handlers: load rows → run the transition → write rows.
- `ponder.config.ts`: env-driven network and address, so the same code indexes anvil today and Base Sepolia after the deploy.
- Conservation is enforced the same way as on-chain: for every escrow `locked + released + refunded == totalAmount`, and `scripts/verify.mjs` checks the index against the contract.

## Run it locally (anvil, no accounts, no keys)

```bash
# terminal 1 and 2: chain + demo data (from web/)
npm run anvil
npm run local:seed                      # prints/writes the escrow address and deploy block into web/.env.local

# terminal 3 (from indexer/)
npm install
cp .env.example .env.local              # set ESCROW_ADDRESS and ESCROW_START_BLOCK from web/.env.local
npm run dev                             # PGlite (embedded Postgres) in .ponder/, GraphQL explorer: http://localhost:42069/graphql
npm run verify                          # compares every indexed escrow/milestone with the contract
```

Without `DATABASE_URL` Ponder uses PGlite, so nothing else is needed. The UI keeps reading straight from anvil unless you also configure Supabase (see below).

One-command proof (throwaway anvil + Ponder + the web app's headless flows + comparison with the chain):

```bash
npm run e2e
```

## Run it against Supabase (Base Sepolia, prod)

1. Create a free Supabase project. Take the **session pooler** connection string (port `5432`; Ponder needs session mode, not the transaction pooler on `6543`) and URL-encode the password.
2. Configure `indexer/.env.local`:

   ```bash
   PONDER_NETWORK=base-sepolia
   ESCROW_ADDRESS=0x…                  # printed by contracts/script/Deploy.s.sol
   ESCROW_START_BLOCK=…                # block of the deployment tx
   PONDER_RPC_URL_84532=…              # optional; a free Alchemy/Infura/QuickNode key avoids public RPC rate limits
   DATABASE_URL=postgresql://postgres.<ref>:<password>@aws-<n>-<region>.pooler.supabase.com:5432/postgres
   DATABASE_SCHEMA=ponder_base_sepolia
   ```

3. Start the indexer: `npm start` (that is `ponder start`; the schema comes from `DATABASE_SCHEMA`). It creates the tables on first start and resumes from its checkpoint after a restart.
4. Once, after the first start (and after any schema change): `npm run db:apply -- --network base-sepolia`. This enables RLS, creates the read-only `api_base_sepolia` views and exposes them to PostgREST. See [`../supabase/README.md`](../supabase/README.md).
5. In the web app set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (the publishable key) and, if you want, `NEXT_PUBLIC_INDEXER_SCHEMA` (defaults to `api_base_sepolia`).

> **Egress note.** Ponder talks to Postgres over the Postgres wire protocol. Hosts that only allow HTTPS egress (some CI sandboxes and corporate proxies) cannot reach Supabase's pooler. Run the indexer somewhere with normal outbound TCP.

### Changing the schema

Ponder never drops tables created by `ponder start`. If you change `ponder.schema.ts`, deploy with a **new** `DATABASE_SCHEMA` (e.g. `ponder_base_sepolia_v2`), wait for it to backfill, then re-run `npm run db:apply -- --network base-sepolia --ponder-schema ponder_base_sepolia_v2`: the `api_*` views are re-pointed in one transaction, so the web app never sees a half-built index. `test/schema.test.ts` fails if the schema and the SQL views drift apart.

## Where to host it for free

Ponder is a long-running Node process (≥ 22.12) plus a Postgres database. The database is already free on Supabase, so you only need somewhere to run `npm start`:

| Option | Notes |
| --- | --- |
| **Your own machine** (laptop, PC, a Raspberry Pi) | Zero signup, zero cost. For a testnet portfolio project this is enough: when the process is off the UI still works (the web app reads the missing tail from the RPC), and Ponder catches up from its checkpoint when you start it again. |
| A scheduled catch-up job | Run `timeout 240 npm start` from a cron / a scheduled CI job every few minutes; the checkpoint lives in Supabase so each run resumes where the last stopped. Free on public repos, a bit crude. |
| Free tiers of app hosts (Railway trial credit, Render free web service, Koyeb free instance, Fly.io, Oracle Cloud Always Free VM) | All need a signup, and free-tier terms change often: check the current limits first. Free web services that sleep after inactivity are fine here for the same catch-up reason. |

Whatever you pick: set the env vars above, run `npm ci && npm start`, and expose nothing (the web app talks to Supabase, not to Ponder). `GET /health` and `GET /ready` (200 once caught up to the chain head) are available for probes.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` / `npm start` | `ponder dev` (hot reload, default schema `public`) / `ponder start` (production, needs a schema) |
| `npm test` | Unit tests: accounting transitions and schema ↔ SQL view consistency |
| `npm run e2e` | anvil + Ponder + the web app's e2e flows + `verify` |
| `npm run verify` | Index vs. contract comparison (needs a running indexer and `ESCROW_ADDRESS`) |
| `npm run abi` | Re-exports the event ABI from `contracts/out` |
| `npm run db:apply` | RLS + read API for a network (direct Postgres, or `--via api` with a Supabase access token) |
| `npm run lint` / `npm run typecheck` | ESLint / `tsc --noEmit` |
