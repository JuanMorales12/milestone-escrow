import type { Address } from "viem";
import {
  STATUS_NAMES,
  type ActivityItem,
  type ActivityKind,
  type DashboardStats,
  type EscrowView,
  type MilestoneStatus,
  type MilestoneView,
} from "@/lib/data/types";

/**
 * Thin client for the read-only API in front of the Ponder index: Supabase PostgREST views
 * (`supabase/sql/expose_network.sql`). Uses plain `fetch` with the public publishable/anon key; RLS and
 * grants make the views read-only for that key.
 */
export interface IndexerConfig {
  /** https://<project-ref>.supabase.co */
  url: string;
  /** Publishable (or legacy anon) key. Public by design. */
  anonKey: string;
  /** PostgREST schema holding the views, e.g. `api_base_sepolia`. */
  schema: string;
}

export class IndexerError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "IndexerError";
  }
}

// ---- Row shapes returned by the views (see supabase/sql/expose_network.sql) -------------------

export interface EscrowRow {
  id: number | string;
  client: Address;
  freelancer: Address;
  arbiter: Address;
  token: Address;
  deadline: number | string;
  metadata_uri: string;
  milestone_count: number;
  total_amount: string;
  locked: string;
  released: string;
  refunded: string;
  open_disputes: number;
  total_disputes: number;
  created_at: number | string;
}

export interface MilestoneRow {
  escrow_id: number | string;
  index: number;
  amount: string;
  status: string;
  delivery_uri: string | null;
}

export interface EventRow {
  id: string;
  escrow_id: number | string;
  milestone_index: number | null;
  kind: string;
  actor: Address | null;
  amount: string | null;
  counter_amount: string | null;
  detail: string | null;
  block_number: number | string;
  log_index: number;
  timestamp: number | string;
  tx_hash: `0x${string}`;
}

export interface StatsRow {
  escrow_count: number;
  total_deposited: string;
  total_locked: string;
  total_released: string;
  total_refunded: string;
  open_disputes: number;
  total_disputes: number;
  last_indexed_block: number | string;
}

export interface StatusRow {
  indexed_block: number | string;
}

// ---- Mappers (pure, unit tested) --------------------------------------------------------------

const big = (v: number | string | null | undefined) => (v === null || v === undefined ? undefined : BigInt(v));

export function mapMilestone(r: MilestoneRow): MilestoneView {
  if (!STATUS_NAMES.includes(r.status as MilestoneStatus)) {
    throw new IndexerError(`Unknown milestone status "${r.status}" in the index`);
  }
  return {
    index: r.index,
    amount: BigInt(r.amount),
    status: r.status as MilestoneStatus,
    deliveryURI: r.delivery_uri ?? undefined,
  };
}

export function mapEscrow(r: EscrowRow, milestones: MilestoneRow[]): EscrowView {
  return {
    id: BigInt(r.id),
    client: r.client,
    freelancer: r.freelancer,
    arbiter: r.arbiter,
    token: r.token,
    deadline: BigInt(r.deadline),
    metadataURI: r.metadata_uri,
    locked: BigInt(r.locked),
    total: BigInt(r.total_amount),
    released: BigInt(r.released),
    refunded: BigInt(r.refunded),
    createdAt: BigInt(r.created_at),
    milestones: milestones
      .filter((m) => String(m.escrow_id) === String(r.id))
      .sort((a, b) => a.index - b.index)
      .map(mapMilestone),
  };
}

export function mapEvent(r: EventRow): ActivityItem {
  return {
    kind: r.kind as ActivityKind,
    escrowId: BigInt(r.escrow_id),
    milestoneIndex: r.milestone_index ?? undefined,
    actor: r.actor ?? undefined,
    amount: big(r.amount),
    counterAmount: big(r.counter_amount),
    detail: r.detail ?? undefined,
    blockNumber: BigInt(r.block_number),
    logIndex: r.log_index,
    txHash: r.tx_hash,
    timestamp: BigInt(r.timestamp),
  };
}

export function mapStats(r: StatsRow): DashboardStats {
  return {
    escrowCount: r.escrow_count,
    totalDeposited: BigInt(r.total_deposited),
    totalLocked: BigInt(r.total_locked),
    totalReleased: BigInt(r.total_released),
    totalRefunded: BigInt(r.total_refunded),
    openDisputes: r.open_disputes,
    totalDisputes: r.total_disputes,
    indexedBlock: BigInt(r.last_indexed_block),
    source: "indexer",
  };
}

// ---- Client -----------------------------------------------------------------------------------

type Fetch = typeof fetch;

/** Escrow ids go straight into a PostgREST filter, so only plain digits are accepted. */
const idList = (ids: readonly bigint[]) => ids.map((i) => i.toString()).join(",");
const lower = (a: Address) => a.toLowerCase();

export function createIndexerClient(config: IndexerConfig, fetchImpl: Fetch = (...a) => fetch(...a)) {
  async function get<T>(view: string, params: Record<string, string>): Promise<T[]> {
    const url = new URL(`${config.url.replace(/\/$/, "")}/rest/v1/${view}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    let res: Response;
    try {
      res = await fetchImpl(url, {
        headers: { apikey: config.anonKey, "Accept-Profile": config.schema, Accept: "application/json" },
      });
    } catch (cause) {
      throw new IndexerError(`Indexer unreachable: ${(cause as Error).message}`);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new IndexerError(`Indexer request failed (${res.status}) on ${view}: ${body.slice(0, 200)}`, res.status);
    }
    return (await res.json()) as T[];
  }

  return {
    escrowsForAccount(account: Address, limit = 200) {
      const a = lower(account);
      return get<EscrowRow>("escrows", {
        select: "*",
        or: `(client.eq.${a},freelancer.eq.${a},arbiter.eq.${a})`,
        order: "id.desc",
        limit: String(limit),
      });
    },
    recentEscrows(limit: number) {
      return get<EscrowRow>("escrows", { select: "*", order: "id.desc", limit: String(limit) });
    },
    milestonesFor(ids: readonly bigint[]) {
      if (ids.length === 0) return Promise.resolve([] as MilestoneRow[]);
      return get<MilestoneRow>("milestones", {
        select: "*",
        escrow_id: `in.(${idList(ids)})`,
        order: "escrow_id.desc,index.asc",
        limit: "1000",
      });
    },
    eventsForEscrows(ids: readonly bigint[], limit = 1000) {
      if (ids.length === 0) return Promise.resolve([] as EventRow[]);
      return get<EventRow>("escrow_events", {
        select: "*",
        escrow_id: `in.(${idList(ids)})`,
        order: "block_number.desc,log_index.desc",
        limit: String(limit),
      });
    },
    recentEvents(limit: number) {
      return get<EventRow>("escrow_events", { select: "*", order: "block_number.desc,log_index.desc", limit: String(limit) });
    },
    async stats(): Promise<StatsRow> {
      const [row] = await get<StatsRow>("dashboard_stats", { select: "*" });
      if (!row) throw new IndexerError("dashboard_stats returned no row");
      return row;
    },
    /** Last block the indexer fully processed, or `null` when the status view is unavailable. */
    async indexedBlock(): Promise<bigint | null> {
      try {
        const [row] = await get<StatusRow>("indexer_status", { select: "indexed_block", limit: "1" });
        return row ? BigInt(row.indexed_block) : null;
      } catch (error) {
        if (error instanceof IndexerError && error.status && error.status < 500) return null;
        throw error;
      }
    },
  };
}

export type IndexerClient = ReturnType<typeof createIndexerClient>;
