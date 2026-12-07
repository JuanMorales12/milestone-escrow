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

/**
 * Data access boundary for reading escrows. Today it is backed by RPC (`getLogs` + `readContract`);
 * step 3 swaps in a Ponder/Supabase implementation without touching any component.
 */
export interface EscrowDataSource {
  /** Escrows where `account` is client, freelancer or arbiter, newest first. */
  listForAccount(account: Address): Promise<EscrowView[]>;
  getEscrow(id: bigint): Promise<EscrowView | null>;
  getActivity(id: bigint): Promise<ActivityItem[]>;
}
