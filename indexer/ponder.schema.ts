import { index, onchainTable, primaryKey } from "ponder";

/**
 * Read model of `MilestoneEscrow`. Amounts are raw token units (USDC = 6 decimals).
 *
 * One row per escrow. The counters (`locked`, `released`, `refunded`, ...) are maintained by the
 * handlers in `src/logic.ts` and mirror the on-chain accounting, which the `verify` script checks.
 */
export const escrow = onchainTable(
  "escrow",
  (t) => ({
    id: t.bigint().primaryKey(),
    client: t.hex().notNull(),
    freelancer: t.hex().notNull(),
    arbiter: t.hex().notNull(),
    token: t.hex().notNull(),
    deadline: t.bigint().notNull(),
    metadataUri: t.text().notNull(),
    milestoneCount: t.integer().notNull(),
    /** Sum of all milestone amounts deposited at creation. */
    totalAmount: t.bigint().notNull(),
    /** Funds still held by the contract for this escrow. */
    locked: t.bigint().notNull(),
    /** Paid to the freelancer (approvals + the freelancer share of resolved disputes). */
    released: t.bigint().notNull(),
    /** Returned to the client (deadline refunds + the client share of resolved disputes). */
    refunded: t.bigint().notNull(),
    openDisputes: t.integer().notNull(),
    totalDisputes: t.integer().notNull(),
    createdAt: t.bigint().notNull(),
    createdBlock: t.bigint().notNull(),
    updatedAt: t.bigint().notNull(),
  }),
  (table) => ({
    clientIdx: index().on(table.client),
    freelancerIdx: index().on(table.freelancer),
    arbiterIdx: index().on(table.arbiter),
  }),
);

/** One row per milestone. `status` uses the same names as `MilestoneEscrow.Status`. */
export const milestone = onchainTable(
  "milestone",
  (t) => ({
    escrowId: t.bigint().notNull(),
    index: t.integer().notNull(),
    amount: t.bigint().notNull(),
    status: t.text().notNull(),
    deliveryUri: t.text(),
    /** Set when a dispute resolution splits the milestone. */
    freelancerAmount: t.bigint(),
    clientAmount: t.bigint(),
    updatedAt: t.bigint().notNull(),
  }),
  (table) => ({
    pk: primaryKey({ columns: [table.escrowId, table.index] }),
  }),
);

/** Append-only activity feed (one row per event log). Powers per-escrow timelines and history. */
export const escrowEvent = onchainTable(
  "escrow_event",
  (t) => ({
    /** `${txHash}-${logIndex}` */
    id: t.text().primaryKey(),
    escrowId: t.bigint().notNull(),
    milestoneIndex: t.integer(),
    kind: t.text().notNull(),
    actor: t.hex(),
    amount: t.bigint(),
    /** Second amount for `DisputeResolved` (client share; `amount` is the freelancer share). */
    counterAmount: t.bigint(),
    /** `deliveryURI` for submissions, `freelancerBps` for dispute resolutions. */
    detail: t.text(),
    blockNumber: t.bigint().notNull(),
    logIndex: t.integer().notNull(),
    timestamp: t.bigint().notNull(),
    txHash: t.hex().notNull(),
  }),
  (table) => ({
    escrowIdx: index().on(table.escrowId),
    orderIdx: index().on(table.blockNumber, table.logIndex),
  }),
);
