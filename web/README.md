# web

Next.js (App Router) frontend for MilestoneEscrow. See the [root README](../README.md) for the architecture, screenshots and the quick start.

```bash
npm install
cp .env.example .env.local     # or run the local anvil setup (writes .env.local for you)
npm run dev
```

| Script | What it does |
| --- | --- |
| `npm run dev` / `build` / `start` | Next.js |
| `npm run lint` / `typecheck` | ESLint and `tsc --noEmit` |
| `npm test` | Vitest unit tests (amount parsing, error mapping, role/status rules) |
| `npm run abi` | Re-export the ABI from `../contracts/out` into `src/lib/contracts/escrow-abi.ts` |
| `npm run anvil` | Local chain on `127.0.0.1:8545` (chain 31337, 1s blocks) |
| `npm run local:setup` / `local:seed` | Deploy MockUSDC + MilestoneEscrow to anvil, write `.env.local` (`seed` also creates 3 demo escrows) |
| `npm run e2e` | Starts its own anvil, deploys, runs the headless end-to-end flows with viem, stops anvil |
| `npm run screenshots` | Full demo capture with Playwright (writes `../docs/screenshots`) |

## Code map

```
src/lib/config.ts            env-driven network, addresses, RPC (Base Sepolia default, `local` for anvil)
src/lib/calls.ts             every contract write as plain data (used by the UI and the e2e tests)
src/lib/errors.ts            wallet / RPC / revert errors -> human text (decodes custom errors via the ABI)
src/lib/amount.ts            USDC parsing/formatting (6 decimals, bigint) and the bps split preview
src/lib/permissions.ts       which action each role may take on each milestone status (mirrors the contract)
src/lib/data/                data access boundary: EscrowDataSource + the RPC (getLogs) implementation
src/hooks/use-tx.tsx         one-transaction-at-a-time state machine: simulate -> sign -> pending -> confirmed
src/components/escrow/       create form, escrow detail, milestone cards, activity timeline, stepper, tx panel
```
