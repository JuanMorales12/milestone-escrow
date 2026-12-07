# MilestoneEscrow

A milestone-based **USDC escrow** for freelance work, written in Solidity and tested with Foundry.

A client locks the full budget up front. Funds are released **milestone by milestone** as the client approves the freelancer's deliveries. If the work stalls, the client gets the rest back after the deadline. If the two sides disagree, a neutral **arbiter** splits the disputed milestone.

One contract manages **many escrows by id**, so an indexer (Ponder / subgraph) only has to watch a single address and a single event stream.

> Status: contract + tests (step 1 of the project). Frontend (Next.js + wagmi/viem), indexer (Ponder) and Supabase come next, in sibling folders. **Not audited. Testnet use only.**

## Contents

- [Design](#design)
- [State machine](#state-machine)
- [Public API](#public-api)
- [Events (indexing)](#events-indexing)
- [Security decisions](#security-decisions)
- [Trade-offs and known limitations](#trade-offs-and-known-limitations)
- [Testing](#testing)
- [Run it](#run-it)
- [Deploy to Base Sepolia](#deploy-to-base-sepolia)

## Design

| Decision | Choice | Why |
| --- | --- | --- |
| Contract topology | One contract, many escrows keyed by `escrowId` (starts at 1) | One address to index, cheaper than a factory per deal, ids are stable keys for the database |
| Token | Any ERC-20 passed per escrow (intended: USDC, 6 decimals) | No token baked in, easy to test with a mock |
| Funding | Full budget pulled at creation with `SafeERC20.transferFrom` | The freelancer knows the money exists before starting |
| Approval order | **By index, in any order** | Real projects deliver out of order; sequential gating would let one stuck milestone block the others |
| Approval precondition | Milestone must be `Submitted` | The client approves a delivery, not a promise |
| Refund | Client only, `block.timestamp > deadline`, takes every `Pending`/`Submitted` milestone in one call | Simple, bounded by `MAX_MILESTONES = 20` |
| Disputes | Either party, only **before** the deadline, on `Pending`/`Submitted` milestones; arbiter resolves with `freelancerBps` | See [trade-offs](#trade-offs-and-known-limitations) |
| Arbiter | Fixed at creation, must differ from client and freelancer | Removes the obvious conflict of interest |
| Delivery notes | `deliveryURI` is emitted in an event, not stored | Cheaper, and the indexer / AI summarizer reads it from logs |
| Accounting | Internal (`totalLocked[token]`, `Escrow.locked`), never derived from `balanceOf` | Direct token transfers to the contract cannot corrupt the books |

Amounts are `uint128` (enough for any real token supply) and packed with the `Status` enum into a single storage slot per milestone.

## State machine

Per-milestone status (`enum Status`):

```mermaid
stateDiagram-v2
    [*] --> Pending: createEscrow (funds locked)
    Pending --> Submitted: submitMilestone\n(freelancer, before deadline)
    Submitted --> Approved: approveMilestone\n(client) pays 100% to freelancer
    Pending --> Disputed: openDispute\n(client or freelancer, before deadline)
    Submitted --> Disputed: openDispute\n(client or freelancer, before deadline)
    Disputed --> Resolved: resolveDispute\n(arbiter) split by bps
    Pending --> Refunded: refund\n(client, after deadline)
    Submitted --> Refunded: refund\n(client, after deadline)
    Approved --> [*]
    Resolved --> [*]
    Refunded --> [*]
```

- `Pending`, `Submitted` and `Disputed` **hold funds**. `Approved`, `Resolved` and `Refunded` are terminal and hold nothing.
- A `Disputed` milestone is excluded from `refund`: it stays frozen until the arbiter resolves it (even after the deadline).
- `Submitted` milestones can still be approved after the deadline, as long as the client has not refunded them.

Typical flow:

```mermaid
sequenceDiagram
    participant C as Client
    participant E as MilestoneEscrow
    participant F as Freelancer
    participant A as Arbiter
    C->>E: approve(USDC) + createEscrow(...)
    E-->>C: EscrowCreated (funds locked)
    F->>E: submitMilestone(id, i, deliveryURI)
    alt happy path
        C->>E: approveMilestone(id, i)
        E-->>F: USDC for milestone i
    else disagreement (before deadline)
        C->>E: openDispute(id, i)
        A->>E: resolveDispute(id, i, freelancerBps)
        E-->>F: amount * bps / 10_000
        E-->>C: remainder
    else freelancer disappears
        Note over C,E: block.timestamp > deadline
        C->>E: refund(id)
        E-->>C: all Pending + Submitted milestones
    end
```

## Public API

| Function | Caller | Description |
| --- | --- | --- |
| `createEscrow(freelancer, arbiter, token, milestoneAmounts[], deadline, metadataURI) returns (escrowId)` | Client | Validates inputs, pulls `sum(milestoneAmounts)` via `transferFrom` (approve first), emits `EscrowCreated` |
| `submitMilestone(escrowId, index, deliveryURI)` | Freelancer | `Pending` -> `Submitted`, until the deadline |
| `approveMilestone(escrowId, index)` | Client | `Submitted` -> `Approved`, pays the freelancer |
| `openDispute(escrowId, index)` | Client or freelancer | `Pending`/`Submitted` -> `Disputed`, until the deadline |
| `resolveDispute(escrowId, index, freelancerBps)` | Arbiter | `Disputed` -> `Resolved`, splits by basis points (0 to 10,000) |
| `refund(escrowId)` | Client | After the deadline, returns all `Pending`/`Submitted` funds |
| `getEscrow(id)`, `getMilestone(id, i)`, `getMilestones(id)` | Anyone | Views |
| `escrowCount()`, `totalLocked(token)` | Anyone | Counters |

Validation on `createEscrow`: non-zero `freelancer`/`arbiter`/`token`; client, freelancer and arbiter all distinct; 1 to `MAX_MILESTONES` (20) milestones; every amount > 0 and <= `uint128.max`; `deadline > block.timestamp`; exact deposit received (rejects fee-on-transfer tokens).

## Events (indexing)

Every state change emits an event with `escrowId` indexed (milestone events also index `index`), so a subgraph/Ponder handler can rebuild the full state from logs alone.

| Event | Emitted by |
| --- | --- |
| `EscrowCreated(escrowId, client, freelancer, arbiter, token, totalAmount, deadline, milestoneAmounts[], metadataURI)` | `createEscrow` |
| `MilestoneSubmitted(escrowId, index, freelancer, deliveryURI)` | `submitMilestone` |
| `MilestoneApproved(escrowId, index, freelancer, amount)` | `approveMilestone` |
| `DisputeOpened(escrowId, index, openedBy, arbiter)` | `openDispute` |
| `DisputeResolved(escrowId, index, arbiter, freelancerBps, freelancerAmount, clientAmount)` | `resolveDispute` |
| `MilestoneRefunded(escrowId, index, amount)` | `refund` (one per milestone) |
| `EscrowRefunded(escrowId, client, totalRefunded)` | `refund` (one per call) |

## Security decisions

- **Checks-effects-interactions.** Status and balances are updated *before* any token transfer (`_release` runs first).
- **`ReentrancyGuard`** on every function that moves tokens (`createEscrow`, `approveMilestone`, `resolveDispute`, `refund`). A test uses a re-entrant token to prove a callback during a payout cannot approve another milestone.
- **`SafeERC20`** for every transfer (handles tokens that return nothing or `false`).
- **Custom errors** with context (cheaper than revert strings, and easier to decode in the frontend).
- **Strict access control**: only the client approves/refunds, only the freelancer submits, only the arbiter resolves, only the two parties dispute. A fuzz test checks that a stranger can call nothing.
- **Fee-on-transfer protection**: the contract compares balance before/after the deposit and reverts on any mismatch, so it can never owe more than it holds.
- **Internal accounting**: payouts are bounded by `totalLocked`, not by `balanceOf`. Tokens sent to the contract by mistake are not claimable by anyone (no rescue function, on purpose: fewer privileged paths).
- **No admin, no upgradeability, no pausing, no fees.** Nobody can touch user funds except through the rules above.
- **Bounded loops**: `refund` loops at most `MAX_MILESTONES` (20) times.
- **Zero-value transfers are skipped** in `resolveDispute`, so a 0% or 100% outcome is not blocked if one side's address is blacklisted by the token (relevant for USDC).
- **Rounding**: the freelancer share is rounded down; the remainder (dust) goes to the client. Nothing is created or lost (fuzz-tested).

## Trade-offs and known limitations

1. **Arbiter trust and liveness.** The arbiter is chosen by the client at creation and is a single address. If it never resolves, disputed funds stay locked (there is no timeout). A production version would use a multisig / on-chain court and a resolution timeout.
2. **Deadline vs. delivery.** After the deadline the client can refund milestones that were `Submitted` but never approved. The freelancer's protection is to open a dispute *before* the deadline (and the contract blocks disputes after it, so the client cannot race them). A client who ghosts a delivered milestone *and* a freelancer who never disputes loses the milestone: that is the cost of a simple, trust-minimised design.
3. **Single deadline per escrow**, not per milestone.
4. **No mutual cancel.** A cooperative cancel (both parties sign off) was left out to keep the surface small; it is the first extension to add.
5. **No fee-on-transfer / rebasing tokens** (rejected on purpose). USDC is neither.
6. **Blacklist risk.** USDC can blacklist addresses. If the freelancer is blacklisted, `approveMilestone` reverts; the arbiter can still resolve at 0% (all to client). If the client is blacklisted, their refunds revert. Pull-payments would remove this at the cost of an extra `withdraw` step.
7. **`deliveryURI` is not stored**, only emitted. Anyone reading on-chain state alone cannot see it; the indexer can.

## Testing

Everything runs offline in Foundry (no RPC, no keys).

| Suite | What it covers |
| --- | --- |
| Unit (51) | Happy path; every revert and access-control case; out-of-order approvals; deadline refund with `vm.warp` (including the exact `==` deadline edge); dispute resolution at **0%, 50% and 100%**; rounding dust; re-entrancy; fee-on-transfer token; views |
| Fuzz (9, 1,000 runs each) | Locked == sum of amounts for 1 to 20 milestones; exact payout of any milestone; split exactness for any amount and bps (`freelancer + client == amount`); bps > 10,000 always reverts; refund returns exactly the unreleased funds; refund never works at or before the deadline; strangers can call nothing |
| Invariant (5, 256 runs x 64 depth) | A handler drives random create / submit / approve / dispute / resolve / refund / time-warp sequences; see below |
| Deploy script (5) | Chain guard, token sanity check, env wiring, dry-run on a local EVM |

Invariants checked after every call sequence:

1. `token.balanceOf(escrow) == totalLocked(token)` (**fund conservation**)
2. `totalLocked == sum(Escrow.locked) == sum of Pending + Submitted + Disputed milestone amounts`
3. `deposited == paidOut + locked`, globally and **per escrow**, measured independently by the handler (ghost accounting)
4. **No double payouts**: each milestone is paid at most once, and exactly once if (and only if) it is `Approved` or `Resolved`

### Results

```
66 tests passed, 0 failed  (56 unit, 9 fuzz, 1 invariant suite with 5 invariants)

src/MilestoneEscrow.sol   100.00% lines (109/109) | 100.00% statements | 100.00% branches (27/27) | 100.00% functions
script/Deploy.s.sol       100.00% lines (12/12)
```

Gas (from `forge test --gas-report`): deployment ~1.65M gas, 7.3 KB; `approveMilestone` ~64k avg. A full per-test snapshot is in [`.gas-snapshot`](./.gas-snapshot).

## Run it

Requires [Foundry](https://book.getfoundry.sh/getting-started/installation) (`curl -L https://foundry.paradigm.xyz | bash && foundryup`).

```bash
cd contracts
git submodule update --init --recursive   # forge-std + OpenZeppelin Contracts v5.1.0

forge fmt --check
forge build
forge test -vv
forge test --match-contract MilestoneEscrowFuzzTest        # fuzz only
forge test --match-path "test/invariant/*" -vv             # invariants only
forge coverage --report summary
forge snapshot                                             # gas snapshot -> .gas-snapshot
```

Layout:

```
contracts/
  src/MilestoneEscrow.sol
  script/Deploy.s.sol
  test/MilestoneEscrow.t.sol            unit + fuzz
  test/Deploy.t.sol                     deploy script dry-run
  test/invariant/{Handler,MilestoneEscrowInvariant.t}.sol
  test/mocks/{MockUSDC,FeeOnTransferToken,ReentrantToken}.sol
  lib/                                  forge-std, OpenZeppelin v5.1.0 (git submodules)
```

## Deploy to Base Sepolia

```bash
cp .env.example .env     # fill PRIVATE_KEY (throwaway testnet wallet), ETHERSCAN_API_KEY
source .env
forge script script/Deploy.s.sol:Deploy --rpc-url base_sepolia --broadcast --verify
```

- The contract has no constructor arguments and is token-agnostic. The script only sanity-checks the token and logs it for the frontend.
- **Circle's official USDC on Base Sepolia:** `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (6 decimals). Source: [Circle, USDC contract addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) (testnet table, "Base Sepolia"). Override with `USDC_ADDRESS` if needed.
- Testnet USDC comes from [Circle's faucet](https://faucet.circle.com/); Base Sepolia ETH for gas comes from any public faucet.
- Never use a wallet that holds real funds. `.env` is git-ignored; only `.env.example` (no values) is committed.

## License

MIT
