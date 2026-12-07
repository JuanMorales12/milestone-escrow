import type { Address } from "viem";
import type { ChainDataSource } from "@/lib/data/chain-source";
import {
  IndexerError,
  mapEscrow,
  mapEvent,
  mapStats,
  type EscrowRow,
  type IndexerClient,
  type MilestoneRow,
} from "@/lib/data/indexer-client";
import {
  addStats,
  mergeActivity,
  rolesOf,
  statsFromEvents,
  type ActivityItem,
  type DashboardStats,
  type EscrowDataSource,
  type EscrowView,
} from "@/lib/data/types";

/**
 * Indexed reads (Ponder -> Supabase) plus an RPC "tail".
 *
 * An indexer is always a little behind the chain. To keep the UI correct right after a transaction,
 * every read takes what the index has up to block B and then asks the RPC for the events after B
 * (a single `eth_getLogs`, usually empty). Escrows touched in that tail are re-read from the contract,
 * which is the source of truth for state. Balances shown in the detail view always come from the
 * contract; the index only supplies history, delivery URIs, lists and totals.
 *
 * If the indexer is unreachable, every method transparently falls back to the pure RPC source.
 */
export function createHybridDataSource(
  indexer: IndexerClient,
  chain: ChainDataSource,
  onFallback: (error: unknown) => void = () => {},
): EscrowDataSource {
  /** Last indexed block B. Falls back to the newest indexed event when the status view is missing. */
  async function indexedBlock(): Promise<bigint> {
    const status = await indexer.indexedBlock();
    if (status !== null) return status;
    return mapStats(await indexer.stats()).indexedBlock ?? BigInt(0);
  }

  async function tailAfter(block: bigint, escrowId?: bigint) {
    return chain.getEventsSince(block + BigInt(1), escrowId);
  }

  /**
   * Overlays chain state on indexed rows: escrows with events in the tail are re-read from the contract
   * (also brand-new ones that the index has not seen yet). `keep` filters the re-read views.
   */
  async function overlay(
    rows: EscrowRow[],
    milestones: MilestoneRow[],
    tail: ActivityItem[],
    keep: (e: EscrowView) => boolean,
  ): Promise<EscrowView[]> {
    const indexed = new Set(rows.map((r) => BigInt(r.id)));
    const created = new Set(tail.filter((t) => t.kind === "EscrowCreated").map((t) => t.escrowId));
    const touched = new Set(tail.map((t) => t.escrowId));

    const fromIndex = rows.filter((r) => !touched.has(BigInt(r.id))).map((r) => mapEscrow(r, milestones));

    const candidates = [...touched].filter((id) => indexed.has(id) || created.has(id));
    const fresh = await Promise.all(
      candidates.map((id) => {
        const uris = new Map<number, string>();
        milestones
          .filter((m) => String(m.escrow_id) === id.toString() && m.delivery_uri)
          .forEach((m) => uris.set(m.index, m.delivery_uri as string));
        tail.filter((t) => t.escrowId === id && t.kind === "MilestoneSubmitted" && t.detail !== undefined)
          .forEach((t) => uris.set(t.milestoneIndex as number, t.detail as string));
        return chain.getEscrow(id, uris);
      }),
    );
    const views = [...fromIndex, ...fresh.filter((v): v is EscrowView => v !== null && keep(v))];
    return views.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  }

  const hybrid: EscrowDataSource = {
    kind: "indexer",

    async listForAccount(account: Address) {
      const [block, rows] = await Promise.all([indexedBlock(), indexer.escrowsForAccount(account)]);
      const [milestones, tail] = await Promise.all([
        indexer.milestonesFor(rows.map((r) => BigInt(r.id))),
        tailAfter(block),
      ]);
      return overlay(rows, milestones, tail, (e) => rolesOf(e, account).length > 0);
    },

    async listRecent(limit) {
      const [block, rows] = await Promise.all([indexedBlock(), indexer.recentEscrows(limit)]);
      const [milestones, tail] = await Promise.all([
        indexer.milestonesFor(rows.map((r) => BigInt(r.id))),
        tailAfter(block),
      ]);
      return (await overlay(rows, milestones, tail, () => true)).slice(0, limit);
    },

    async getEscrow(id) {
      const [block, milestones] = await Promise.all([indexedBlock(), indexer.milestonesFor([id])]);
      const tail = await tailAfter(block, id);
      const uris = new Map<number, string>();
      milestones.filter((m) => m.delivery_uri).forEach((m) => uris.set(m.index, m.delivery_uri as string));
      tail
        .filter((t) => t.kind === "MilestoneSubmitted" && t.detail !== undefined)
        .forEach((t) => uris.set(t.milestoneIndex as number, t.detail as string));
      return chain.getEscrow(id, uris);
    },

    async getActivity(id) {
      const [block, rows] = await Promise.all([indexedBlock(), indexer.eventsForEscrows([id])]);
      const tail = await tailAfter(block, id);
      return mergeActivity(rows.map(mapEvent), tail);
    },

    async getStats(account) {
      if (account) {
        const mine = await hybrid.listForAccount(account);
        const ids = mine.map((e) => e.id);
        const [block, rows] = await Promise.all([indexedBlock(), indexer.eventsForEscrows(ids)]);
        const tail = (await tailAfter(block)).filter((t) => ids.includes(t.escrowId));
        const stats = statsFromEvents(mergeActivity(rows.map(mapEvent), tail));
        return { ...stats, source: "indexer", indexedBlock: block };
      }
      const row = await indexer.stats();
      const base = mapStats(row);
      const block = (await indexer.indexedBlock()) ?? base.indexedBlock ?? BigInt(0);
      const tail = await tailAfter(block);
      return { ...addStats(base, statsFromEvents(tail)), source: "indexer", indexedBlock: block } satisfies DashboardStats;
    },

    async getRecentActivity(limit, account) {
      const block = await indexedBlock();
      let rows;
      let ids: bigint[] | undefined;
      if (account) {
        ids = (await hybrid.listForAccount(account)).map((e) => e.id);
        rows = await indexer.eventsForEscrows(ids, limit);
      } else {
        rows = await indexer.recentEvents(limit);
      }
      const tail = (await tailAfter(block)).filter((t) => !ids || ids.includes(t.escrowId));
      return mergeActivity(rows.map(mapEvent), tail).slice(-limit).reverse();
    },
  };

  /** Wraps every read: any indexer failure falls back to the RPC source for that call. */
  const guard =
    <A extends unknown[], R>(fn: (...args: A) => Promise<R>, fallback: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      try {
        return await fn(...args);
      } catch (error) {
        if (!(error instanceof IndexerError) && !isNetworkError(error)) throw error;
        onFallback(error);
        return fallback(...args);
      }
    };

  return {
    kind: "indexer",
    listForAccount: guard(hybrid.listForAccount, chain.listForAccount),
    listRecent: guard(hybrid.listRecent, chain.listRecent),
    getEscrow: guard(hybrid.getEscrow, (id) => chain.getEscrow(id)),
    getActivity: guard(hybrid.getActivity, chain.getActivity),
    getStats: guard(hybrid.getStats, chain.getStats),
    getRecentActivity: guard(hybrid.getRecentActivity, chain.getRecentActivity),
  };
}

function isNetworkError(error: unknown): boolean {
  return error instanceof TypeError; // fetch() rejects with TypeError on network failure
}
