/**
 * Pure state transitions for every `MilestoneEscrow` event. No database access here: each function
 * takes the current rows plus the decoded event and returns the rows/patches to persist. That keeps
 * the accounting unit-testable without Ponder, a database or a chain (see test/logic.test.ts).
 */

export type Hex = `0x${string}`;

export const STATUS = {
  Pending: "Pending",
  Submitted: "Submitted",
  Approved: "Approved",
  Disputed: "Disputed",
  Resolved: "Resolved",
  Refunded: "Refunded",
} as const;
export type Status = (typeof STATUS)[keyof typeof STATUS];

export type EventKind =
  | "EscrowCreated"
  | "MilestoneSubmitted"
  | "MilestoneApproved"
  | "DisputeOpened"
  | "DisputeResolved"
  | "MilestoneRefunded"
  | "EscrowRefunded";

/** Position of a log in the chain, shared by every event. */
export interface EventMeta {
  blockNumber: bigint;
  timestamp: bigint;
  txHash: Hex;
  logIndex: number;
}

export interface EscrowRow {
  id: bigint;
  client: Hex;
  freelancer: Hex;
  arbiter: Hex;
  token: Hex;
  deadline: bigint;
  metadataUri: string;
  milestoneCount: number;
  totalAmount: bigint;
  locked: bigint;
  released: bigint;
  refunded: bigint;
  openDisputes: number;
  totalDisputes: number;
  createdAt: bigint;
  createdBlock: bigint;
  updatedAt: bigint;
}

export interface MilestoneRow {
  escrowId: bigint;
  index: number;
  amount: bigint;
  status: Status;
  deliveryUri: string | null;
  freelancerAmount: bigint | null;
  clientAmount: bigint | null;
  updatedAt: bigint;
}

export interface EventRow {
  id: string;
  escrowId: bigint;
  milestoneIndex: number | null;
  kind: EventKind;
  actor: Hex | null;
  amount: bigint | null;
  counterAmount: bigint | null;
  detail: string | null;
  blockNumber: bigint;
  logIndex: number;
  timestamp: bigint;
  txHash: Hex;
}

/** Thrown when an event arrives for state the indexer never saw (wrong start block, bad address). */
export class MissingStateError extends Error {
  constructor(what: string) {
    super(`Indexer state is inconsistent: ${what} not found. Check ESCROW_START_BLOCK / ESCROW_ADDRESS.`);
    this.name = "MissingStateError";
  }
}

function eventRow(
  meta: EventMeta,
  kind: EventKind,
  escrowId: bigint,
  extra: Partial<Omit<EventRow, "id" | "escrowId" | "kind" | "blockNumber" | "logIndex" | "timestamp" | "txHash">> = {},
): EventRow {
  return {
    id: `${meta.txHash}-${meta.logIndex}`,
    escrowId,
    kind,
    milestoneIndex: null,
    actor: null,
    amount: null,
    counterAmount: null,
    detail: null,
    blockNumber: meta.blockNumber,
    logIndex: meta.logIndex,
    timestamp: meta.timestamp,
    txHash: meta.txHash,
    ...extra,
  };
}

// ---------------------------------------------------------------------------------------------
// EscrowCreated
// ---------------------------------------------------------------------------------------------

export interface EscrowCreatedArgs {
  escrowId: bigint;
  client: Hex;
  freelancer: Hex;
  arbiter: Hex;
  token: Hex;
  totalAmount: bigint;
  deadline: bigint;
  milestoneAmounts: readonly bigint[];
  metadataURI: string;
}

export function applyEscrowCreated(args: EscrowCreatedArgs, meta: EventMeta) {
  const escrow: EscrowRow = {
    id: args.escrowId,
    client: args.client,
    freelancer: args.freelancer,
    arbiter: args.arbiter,
    token: args.token,
    deadline: args.deadline,
    metadataUri: args.metadataURI,
    milestoneCount: args.milestoneAmounts.length,
    totalAmount: args.totalAmount,
    locked: args.totalAmount,
    released: 0n,
    refunded: 0n,
    openDisputes: 0,
    totalDisputes: 0,
    createdAt: meta.timestamp,
    createdBlock: meta.blockNumber,
    updatedAt: meta.timestamp,
  };
  const milestones: MilestoneRow[] = args.milestoneAmounts.map((amount, index) => ({
    escrowId: args.escrowId,
    index,
    amount,
    status: STATUS.Pending,
    deliveryUri: null,
    freelancerAmount: null,
    clientAmount: null,
    updatedAt: meta.timestamp,
  }));
  const event = eventRow(meta, "EscrowCreated", args.escrowId, {
    actor: args.client,
    amount: args.totalAmount,
  });
  return { escrow, milestones, event };
}

// ---------------------------------------------------------------------------------------------
// Milestone transitions
// ---------------------------------------------------------------------------------------------

interface Current {
  escrow: EscrowRow;
  milestone: MilestoneRow;
}

export interface Update {
  escrow: EscrowRow;
  milestone: MilestoneRow;
  event: EventRow;
}

function touch(escrow: EscrowRow, meta: EventMeta, patch: Partial<EscrowRow>): EscrowRow {
  return { ...escrow, ...patch, updatedAt: meta.timestamp };
}

export function applyMilestoneSubmitted(
  cur: Current,
  args: { escrowId: bigint; index: number; freelancer: Hex; deliveryURI: string },
  meta: EventMeta,
): Update {
  return {
    escrow: touch(cur.escrow, meta, {}),
    milestone: { ...cur.milestone, status: STATUS.Submitted, deliveryUri: args.deliveryURI, updatedAt: meta.timestamp },
    event: eventRow(meta, "MilestoneSubmitted", args.escrowId, {
      milestoneIndex: args.index,
      actor: args.freelancer,
      detail: args.deliveryURI,
    }),
  };
}

export function applyMilestoneApproved(
  cur: Current,
  args: { escrowId: bigint; index: number; freelancer: Hex; amount: bigint },
  meta: EventMeta,
): Update {
  return {
    escrow: touch(cur.escrow, meta, {
      locked: cur.escrow.locked - args.amount,
      released: cur.escrow.released + args.amount,
    }),
    milestone: { ...cur.milestone, status: STATUS.Approved, updatedAt: meta.timestamp },
    event: eventRow(meta, "MilestoneApproved", args.escrowId, {
      milestoneIndex: args.index,
      actor: args.freelancer, // the payee, as in the event itself
      amount: args.amount,
    }),
  };
}

export function applyDisputeOpened(
  cur: Current,
  args: { escrowId: bigint; index: number; openedBy: Hex; arbiter: Hex },
  meta: EventMeta,
): Update {
  return {
    escrow: touch(cur.escrow, meta, {
      openDisputes: cur.escrow.openDisputes + 1,
      totalDisputes: cur.escrow.totalDisputes + 1,
    }),
    milestone: { ...cur.milestone, status: STATUS.Disputed, updatedAt: meta.timestamp },
    event: eventRow(meta, "DisputeOpened", args.escrowId, {
      milestoneIndex: args.index,
      actor: args.openedBy,
    }),
  };
}

export function applyDisputeResolved(
  cur: Current,
  args: {
    escrowId: bigint;
    index: number;
    arbiter: Hex;
    freelancerBps: number;
    freelancerAmount: bigint;
    clientAmount: bigint;
  },
  meta: EventMeta,
): Update {
  return {
    escrow: touch(cur.escrow, meta, {
      locked: cur.escrow.locked - args.freelancerAmount - args.clientAmount,
      released: cur.escrow.released + args.freelancerAmount,
      refunded: cur.escrow.refunded + args.clientAmount,
      openDisputes: Math.max(0, cur.escrow.openDisputes - 1),
    }),
    milestone: {
      ...cur.milestone,
      status: STATUS.Resolved,
      freelancerAmount: args.freelancerAmount,
      clientAmount: args.clientAmount,
      updatedAt: meta.timestamp,
    },
    event: eventRow(meta, "DisputeResolved", args.escrowId, {
      milestoneIndex: args.index,
      actor: args.arbiter,
      amount: args.freelancerAmount,
      counterAmount: args.clientAmount,
      detail: String(args.freelancerBps),
    }),
  };
}

export function applyMilestoneRefunded(
  cur: Current,
  args: { escrowId: bigint; index: number; amount: bigint },
  meta: EventMeta,
): Update {
  return {
    escrow: touch(cur.escrow, meta, {
      locked: cur.escrow.locked - args.amount,
      refunded: cur.escrow.refunded + args.amount,
    }),
    milestone: { ...cur.milestone, status: STATUS.Refunded, clientAmount: args.amount, updatedAt: meta.timestamp },
    event: eventRow(meta, "MilestoneRefunded", args.escrowId, {
      milestoneIndex: args.index,
      amount: args.amount,
    }),
  };
}

/** `EscrowRefunded` only summarises the per-milestone refunds; it records history, no balances. */
export function applyEscrowRefunded(
  args: { escrowId: bigint; client: Hex; totalRefunded: bigint },
  meta: EventMeta,
): EventRow {
  return eventRow(meta, "EscrowRefunded", args.escrowId, { actor: args.client, amount: args.totalRefunded });
}
