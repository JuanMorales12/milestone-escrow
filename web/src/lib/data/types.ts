import type { Address, Hash } from "viem";

/** Mirrors `MilestoneEscrow.Status` (same order as the enum on-chain). */
export const STATUS_NAMES = ["Pending", "Submitted", "Approved", "Disputed", "Resolved", "Refunded"] as const;
export type MilestoneStatus = (typeof STATUS_NAMES)[number];

/** Statuses that still hold funds inside the contract. */
export const OPEN_STATUSES: readonly MilestoneStatus[] = ["Pending", "Submitted", "Disputed"];

export interface MilestoneView {
  index: number;
  amount: bigint;
  status: MilestoneStatus;
  /** Latest delivery URI emitted by `MilestoneSubmitted` (not stored on-chain). */
  deliveryURI?: string;
}

export interface EscrowView {
  id: bigint;
  client: Address;
  freelancer: Address;
  arbiter: Address;
  token: Address;
  deadline: bigint;
  metadataURI: string;
  /** Funds still held for this escrow. */
  locked: bigint;
  /** Sum of all milestone amounts. */
  total: bigint;
  milestones: MilestoneView[];
  /** Paid to the freelancer so far. Only present when the indexer provides it. */
  released?: bigint;
  /** Returned to the client so far (refunds + client share of disputes). Indexer only. */
  refunded?: bigint;
  /** Unix seconds when the escrow was created. Indexer only. */
  createdAt?: bigint;
}

export type ActivityKind =
  | "EscrowCreated"
  | "MilestoneSubmitted"
  | "MilestoneApproved"
  | "DisputeOpened"
  | "DisputeResolved"
  | "MilestoneRefunded"
  | "EscrowRefunded";

export interface ActivityItem {
  kind: ActivityKind;
  escrowId: bigint;
  milestoneIndex?: number;
  actor?: Address;
  amount?: bigint;
  /** Second amount of `DisputeResolved`: `amount` is the freelancer share, this is the client share. */
  counterAmount?: bigint;
  /** `deliveryURI` for submissions, `freelancerBps` (as text) for dispute resolutions. */
  detail?: string;
  blockNumber: bigint;
  logIndex: number;
  txHash: Hash;
  /** Unix seconds, when the block could be fetched. */
  timestamp?: bigint;
}

export type Role = "client" | "freelancer" | "arbiter";

export function rolesOf(escrow: Pick<EscrowView, "client" | "freelancer" | "arbiter">, account?: Address): Role[] {
  if (!account) return [];
  const a = account.toLowerCase();
  const roles: Role[] = [];
  if (escrow.client.toLowerCase() === a) roles.push("client");
  if (escrow.freelancer.toLowerCase() === a) roles.push("freelancer");
  if (escrow.arbiter.toLowerCase() === a) roles.push("arbiter");
  return roles;
}

/** Totals shown on the dashboard. Amounts are raw token units (USDC, 6 decimals). */
export interface DashboardStats {
  escrowCount: number;
  totalDeposited: bigint;
  totalLocked: bigint;
  totalReleased: bigint;
  totalRefunded: bigint;
  openDisputes: number;
  totalDisputes: number;
  /** Which backend produced the numbers (set by the data source, not by `statsFromEvents`). */
  source?: DataSourceKind;
  /** Last block the indexer has processed (indexer source only). */
  indexedBlock?: bigint;
}

/** Where the data of a source ultimately comes from. */
export type DataSourceKind = "indexer" | "rpc";

/**
 * Data access boundary for reading escrows. Components only talk to this interface:
 *  - `indexer`: Ponder -> Supabase (PostgREST), topped up with an RPC "tail" for blocks not indexed yet
 *  - `rpc`: viem `getLogs` + `readContract` (fallback when no indexer is configured or it is down)
 */
export interface EscrowDataSource {
  readonly kind: DataSourceKind;
  /** Escrows where `account` is client, freelancer or arbiter, newest first. */
  listForAccount(account: Address): Promise<EscrowView[]>;
  /** The most recent escrows across the whole contract (dashboard), newest first. */
  listRecent(limit: number): Promise<EscrowView[]>;
  getEscrow(id: bigint): Promise<EscrowView | null>;
  getActivity(id: bigint): Promise<ActivityItem[]>;
  /** Protocol-wide totals, or totals restricted to the escrows `account` takes part in. */
  getStats(account?: Address): Promise<DashboardStats>;
  /** Newest events first, across all escrows or only those `account` takes part in. */
  getRecentActivity(limit: number, account?: Address): Promise<ActivityItem[]>;
}

const ZERO = BigInt(0);

export const EMPTY_STATS: DashboardStats = {
  escrowCount: 0,
  totalDeposited: ZERO,
  totalLocked: ZERO,
  totalReleased: ZERO,
  totalRefunded: ZERO,
  openDisputes: 0,
  totalDisputes: 0,
};

/**
 * Derives dashboard totals from a complete event history. Used by the RPC source and to apply the
 * not-yet-indexed tail on top of the indexed totals (the totals are additive over events).
 */
export function statsFromEvents(items: readonly ActivityItem[]): DashboardStats {
  const s = { ...EMPTY_STATS };
  for (const e of items) {
    switch (e.kind) {
      case "EscrowCreated":
        s.escrowCount += 1;
        s.totalDeposited += e.amount ?? ZERO;
        break;
      case "MilestoneApproved":
        s.totalReleased += e.amount ?? ZERO;
        break;
      case "MilestoneRefunded":
        s.totalRefunded += e.amount ?? ZERO;
        break;
      case "DisputeOpened":
        s.openDisputes += 1;
        s.totalDisputes += 1;
        break;
      case "DisputeResolved":
        s.openDisputes -= 1;
        s.totalReleased += e.amount ?? ZERO;
        s.totalRefunded += e.counterAmount ?? ZERO;
        break;
      default:
        break;
    }
  }
  s.totalLocked = s.totalDeposited - s.totalReleased - s.totalRefunded;
  return s;
}

export function addStats(a: DashboardStats, b: DashboardStats): DashboardStats {
  return {
    escrowCount: a.escrowCount + b.escrowCount,
    totalDeposited: a.totalDeposited + b.totalDeposited,
    totalLocked: a.totalLocked + b.totalLocked,
    totalReleased: a.totalReleased + b.totalReleased,
    totalRefunded: a.totalRefunded + b.totalRefunded,
    openDisputes: a.openDisputes + b.openDisputes,
    totalDisputes: a.totalDisputes + b.totalDisputes,
  };
}

/** Merges activity lists (dedupe by tx + log index) and sorts them chronologically. */
export function mergeActivity(...lists: ActivityItem[][]): ActivityItem[] {
  const byKey = new Map<string, ActivityItem>();
  for (const item of lists.flat()) byKey.set(`${item.txHash}-${item.logIndex}`, item);
  return [...byKey.values()].sort((a, b) => Number(a.blockNumber - b.blockNumber) || a.logIndex - b.logIndex);
}
