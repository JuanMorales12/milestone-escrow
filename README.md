# MilestoneEscrow

Milestone-based **USDC escrow** for freelance work, on Base Sepolia. The client locks the whole budget up front, the freelancer delivers milestone by milestone, and funds are released as each delivery is approved. A neutral arbiter settles disputes. Testnet only, unaudited.

[![contracts](https://github.com/JuanMorales12/milestone-escrow/actions/workflows/contracts.yml/badge.svg)](https://github.com/JuanMorales12/milestone-escrow/actions/workflows/contracts.yml)

| Layer | Status | Stack |
| --- | --- | --- |
| [`contracts/`](./contracts) | Done | Solidity ^0.8.24, Foundry, OpenZeppelin v5. 66 tests (unit, fuzz, invariants), 100% line coverage |
| [`web/`](./web) | Done | Next.js (App Router), TypeScript, Tailwind, shadcn/ui, wagmi v2 + viem, TanStack Query |
| [`indexer/`](./indexer) + [`supabase/`](./supabase) | Done | Ponder 0.18 → Postgres (Supabase), RLS read-only API; 15 unit tests + an end-to-end check against the chain |
| AI summaries | Next | An agent that summarises each milestone delivery to help the client approve |
| Deploy | Next | Base Sepolia with a verified contract, then Vercel for the frontend |

## Architecture

```mermaid
flowchart LR
    subgraph Browser
      UI[Next.js UI<br/>wagmi + viem]
    end
    W[Wallet<br/>MetaMask / Coinbase / WalletConnect]
    C[(MilestoneEscrow<br/>Base Sepolia)]
    T[(USDC)]
    I[Ponder indexer]
    S[(Supabase Postgres<br/>RLS, read-only views)]
    A[AI summary agent<br/>coming]

    UI -- signs txs --> W --> C
    C -- transferFrom / transfer --> T
    UI -- reads current state --> C
    C -- events --> I -- writes --> S
    UI -- history, lists, totals --> S
    UI -- newest blocks only --> C
    S -.-> A
```

- **Contract** ([`contracts/`](./contracts)): one contract manages many escrows by id; per-milestone state machine (`Pending, Submitted, Approved, Disputed, Resolved, Refunded`); every state change emits an event with indexed `escrowId`. Design, security decisions and trade-offs are in [`contracts/README.md`](./contracts/README.md).
- **Frontend** ([`web/`](./web)): reads are behind a small data-access module (`web/src/lib/data`) with two implementations of one interface: the **indexed** source (Supabase, topped up with an RPC tail) and the **RPC** source (`readContract` + `getLogs`). Components never know which one they got.
- **Indexer** ([`indexer/`](./indexer)): Ponder turns the 7 contract events into three tables (`escrow`, `milestone`, `escrow_event`). The accounting lives in pure functions (`indexer/src/logic.ts`), unit tested, and `npm run e2e` proves the index equals the contract after the full set of end-to-end flows.
- **Supabase** ([`supabase/`](./supabase)): Ponder writes to a private schema; the web app reads `api_<network>` views through PostgREST with the public publishable key. RLS gives public read-only access to on-chain data and no write path.
- **One source of truth for writes**: `web/src/lib/calls.ts` builds every contract call. The UI and the headless end-to-end tests use the same builders, so what the tests prove is what the buttons send.

## How reads work: index first, RPC for the last few blocks

An indexer is always a little behind the chain, and a user who just signed a transaction expects to see it at once. So every read is **indexed prefix + RPC tail**:

1. Ask Supabase for the data and for the last block the indexer processed (`indexer_status`), `B`.
2. Ask the RPC for the events after `B` (a single `eth_getLogs`, usually empty).
3. Escrows touched in that tail are re-read from the contract, which is the source of truth for state. Escrow *detail* always takes balances and statuses from the contract; the index only supplies history, delivery links, lists and totals.

If Supabase is not configured, or is down, the same interface is served by plain RPC reads and the dashboard says so. This is covered by unit tests (`web/src/lib/data/hybrid-source.test.ts`).

## What the UI covers

- **Create escrow**: dynamic milestone rows, USDC amounts parsed to 6 decimals (bigint, never floats), live total, inline validation, and a **two-step stepper**: approve USDC (allowance is checked first and approves exactly the total) then `createEscrow`.
- **Escrow detail** (by id): role-aware actions. The freelancer submits a delivery link, the client approves (two-click confirm) or disputes, the arbiter resolves with a **basis-points slider** and a live payout preview, and the client refunds after the deadline. Actions the role or status doesn't allow are hidden or disabled with the reason; deadlines use **chain time**, not the browser clock.
- **My escrows**: every escrow where you are client, freelancer or arbiter, from the index (or from events when no indexer is configured).
- **Dashboard** (`/dashboard`): funds locked / released / refunded, open and total disputes, where the money is, the latest escrows and the full history; protocol-wide or only "Mine". It says which backend it read from.
- **Transaction UX**: wallet signature, then submitted (with Basescan link), then confirmed, both in a status panel and toasts. The call is simulated first so reverts are explained before the wallet even opens. One transaction at a time app-wide (double-submit guard).
- **Human errors**: user rejected, wrong network (with a switch button), insufficient USDC, insufficient allowance, gas, RPC down, and **every custom error of the contract decoded through the ABI** (`NotClient`, `DeadlinePassed`, `InvalidBps`, …).
- **States**: wallet disconnected, wrong network, contract not deployed (`NEXT_PUBLIC_ESCROW_ADDRESS` empty), loading skeletons, empty list, escrow not found, load error with retry.

## Screenshots

Captured with Playwright against the local anvil setup (see below).

| | |
| --- | --- |
| ![My escrows](docs/screenshots/01-my-escrows.png) **My escrows** | ![Escrow detail as client](docs/screenshots/02-escrow-detail-client.png) **Escrow detail (client)** |
| ![Create escrow with validation](docs/screenshots/05-create-validation.png) **Create: inline validation** | ![Create escrow, step 2](docs/screenshots/06-create-approved-step2.png) **Create: allowance approved, step 2** |
| ![Transaction awaiting signature](docs/screenshots/03-tx-signing.png) **Awaiting wallet signature** | ![Transaction confirmed](docs/screenshots/04-tx-confirmed.png) **Confirmed** |
| ![Freelancer submits a delivery](docs/screenshots/08-freelancer-submit.png) **Freelancer: submit delivery** | ![Arbiter resolves a dispute](docs/screenshots/09-arbiter-resolve.png) **Arbiter: resolve with a split** |
| ![User rejected the request](docs/screenshots/10-error-user-rejected.png) **Error: user rejected** | ![Wrong network banner](docs/screenshots/11-error-wrong-network.png) **Error: wrong network** |
| ![Insufficient USDC](docs/screenshots/12-error-insufficient-usdc.png) **Error: insufficient USDC** | ![Contract not deployed](docs/screenshots/14-not-deployed.png) **Contract not deployed yet** |

Mobile layout: [`13-mobile-detail.png`](docs/screenshots/13-mobile-detail.png). The rest are in [`docs/screenshots`](docs/screenshots).

### Dashboard and history (indexed by Ponder → Supabase)

| |
| --- |
| ![Dashboard reading from the index](docs/screenshots/16-dashboard-indexed-all.png) **Dashboard, protocol-wide, read from the index** |
| ![Dashboard, only my escrows](docs/screenshots/16-dashboard-indexed-mine.png) **"Mine" scope** |
| ![Escrow detail with the indexed timeline](docs/screenshots/17-escrow-timeline-indexed.png) **Escrow detail: timeline served by the index** |

The same dashboard with no indexer configured (direct RPC fallback): [`15-dashboard-rpc-all.png`](docs/screenshots/15-dashboard-rpc-all.png), mobile: [`16-dashboard-indexed-mobile.png`](docs/screenshots/16-dashboard-indexed-mobile.png).

## Run it locally (no testnet, no keys)

Requires Node 20+ and [Foundry](https://book.getfoundry.sh/getting-started/installation).

```bash
git clone --recursive https://github.com/JuanMorales12/milestone-escrow
cd milestone-escrow/contracts && forge build && cd ../web
npm install

npm run anvil            # terminal 1: local chain on 127.0.0.1:8545
npm run local:seed       # terminal 2: deploys MockUSDC + MilestoneEscrow, funds accounts, seeds 3 demo escrows
npm run dev              # terminal 2: http://localhost:3000
```

In MetaMask add the network `http://127.0.0.1:8545` (chain id `31337`) and import anvil's dev accounts (mnemonic `test test test test test test test test test test test junk`): #1 is the client, #2 the freelancer, #3 the arbiter in the seeded data. The mock USDC has a public `mint`, so the create screen offers a one-click "Mint 10,000 test USDC".

Without `local:setup`, the app shows the **contract not deployed yet** state.

By default the UI reads straight from anvil. To also run the indexer locally (embedded PGlite, nothing to sign up for) see [`indexer/README.md`](./indexer/README.md); to read through your own Supabase project, see [`supabase/README.md`](./supabase/README.md) and `npm run local:setup -- --seed --indexed`.

## Verify

```bash
# contracts (66 tests: unit + fuzz + invariants, 100% line coverage on the contract)
cd contracts && forge fmt --check && forge build && forge test && forge coverage --report summary

# frontend
cd web
npm run lint && npm run typecheck && npm test && npm run build
npm run e2e              # headless end-to-end flows against a throwaway anvil (create, submit, approve, dispute 0/50/100%, refund, errors)

# indexer
cd ../indexer
npm run lint && npm run typecheck && npm test
npm run e2e              # anvil + Ponder + the web flows above, then compares the index with the contract
```

## Configuration (`web/.env.example`)

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_NETWORK` | `base-sepolia` (default) or `local` (anvil) |
| `NEXT_PUBLIC_ESCROW_ADDRESS` | Deployed contract. **Empty = "not deployed yet" state** |
| `NEXT_PUBLIC_ESCROW_DEPLOY_BLOCK` | Where to start reading logs (keeps `getLogs` ranges small) |
| `NEXT_PUBLIC_USDC_ADDRESS` | Defaults to Circle's Base Sepolia USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e` |
| `NEXT_PUBLIC_RPC_URL` | Optional own RPC; defaults to the free public `https://sepolia.base.org` |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | Optional; enables the WalletConnect connector |
| `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Optional; enable the indexed source. The key is the public **publishable** key (read-only through RLS). Empty = RPC reads |
| `NEXT_PUBLIC_INDEXER_SCHEMA` | PostgREST schema with the views; defaults to `api_base_sepolia` (`api_local` on anvil) |

The indexer has its own variables, see [`indexer/.env.example`](./indexer/.env.example).

## License

MIT
