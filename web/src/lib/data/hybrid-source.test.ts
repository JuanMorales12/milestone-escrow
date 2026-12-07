import { describe, expect, it, vi } from "vitest";
import type { ChainDataSource } from "@/lib/data/chain-source";
import { createHybridDataSource } from "@/lib/data/hybrid-source";
import { IndexerError, type EscrowRow, type EventRow, type IndexerClient, type MilestoneRow } from "@/lib/data/indexer-client";
import type { EscrowView } from "@/lib/data/types";
import { ARBITER, CLIENT, FREELANCER, TOKEN, ev } from "@/lib/data/fixtures";

const B = (n: number) => BigInt(n);
const OTHER = "0x00000000000000000000000000000000000000ee" as const;

const row = (id: number, client: `0x${string}` = CLIENT): EscrowRow => ({
  id, client, freelancer: FREELANCER, arbiter: ARBITER, token: TOKEN, deadline: 2_000_000_000, metadata_uri: "", milestone_count: 1,
  total_amount: "100", locked: "100", released: "0", refunded: "0", open_disputes: 0, total_disputes: 0, created_at: 1,
});
const msRow = (escrow_id: number, uri: string | null = null): MilestoneRow => ({ escrow_id, index: 0, amount: "100", status: "Pending", delivery_uri: uri });
const evRow = (id: string, escrow_id: number, kind: string, block: number): EventRow => ({
  id, escrow_id, milestone_index: null, kind, actor: CLIENT, amount: "100", counter_amount: null, detail: null,
  block_number: block, log_index: 0, timestamp: 1_800_000_000 + block, tx_hash: `0x${id.padStart(64, "0")}`,
});

function chainView(id: number, over: Partial<EscrowView> = {}): EscrowView {
  return { id: B(id), client: CLIENT, freelancer: FREELANCER, arbiter: ARBITER, token: TOKEN, deadline: B(2_000_000_000), metadataURI: "", locked: B(100), total: B(100), milestones: [{ index: 0, amount: B(100), status: "Pending" }], ...over };
}

function fakes(opts: { indexedBlock?: number | null; tail?: ReturnType<typeof ev>[] } = {}) {
  const indexer = {
    escrowsForAccount: vi.fn(async () => [row(2), row(1)]),
    recentEscrows: vi.fn(async () => [row(2), row(1)]),
    milestonesFor: vi.fn(async () => [msRow(1, "ipfs://old"), msRow(2)]),
    eventsForEscrows: vi.fn(async () => [evRow("a", 1, "EscrowCreated", 10)]),
    recentEvents: vi.fn(async () => [evRow("b", 2, "EscrowCreated", 20), evRow("a", 1, "EscrowCreated", 10)]),
    stats: vi.fn(async () => ({
      escrow_count: 2, total_deposited: "200", total_locked: "200", total_released: "0", total_refunded: "0",
      open_disputes: 0, total_disputes: 0, last_indexed_block: 20,
    })),
    indexedBlock: vi.fn(async () => (opts.indexedBlock === undefined ? BigInt(20) : opts.indexedBlock === null ? null : BigInt(opts.indexedBlock))),
  } satisfies Record<keyof IndexerClient, unknown>;

  const chain: ChainDataSource = {
    kind: "rpc",
    getHead: vi.fn(async () => B(25)),
    getEventsSince: vi.fn(async (_from: bigint, escrowId?: bigint) => (opts.tail ?? []).filter((t) => escrowId === undefined || t.escrowId === escrowId)),
    getEscrow: vi.fn(async (id: bigint) => chainView(Number(id))),
    escrowCount: vi.fn(async () => B(3)),
    listForAccount: vi.fn(async () => [chainView(9)]),
    listRecent: vi.fn(async () => [chainView(9)]),
    getActivity: vi.fn(async () => [ev("EscrowCreated", 9)]),
    getStats: vi.fn(async () => ({ escrowCount: 9, totalDeposited: B(0), totalLocked: B(0), totalReleased: B(0), totalRefunded: B(0), openDisputes: 0, totalDisputes: 0, source: "rpc" as const })),
    getRecentActivity: vi.fn(async () => [ev("EscrowCreated", 9)]),
  };
  const source = createHybridDataSource(indexer as unknown as IndexerClient, chain);
  return { source, indexer, chain };
}

describe("indexed reads with nothing new on chain", () => {
  it("lists from the index without touching the contract", async () => {
    const { source, chain } = fakes();
    const list = await source.listForAccount(CLIENT);
    expect(list.map((e) => e.id)).toEqual([B(2), B(1)]);
    expect(list[1].milestones[0].deliveryURI).toBe("ipfs://old");
    expect(chain.getEscrow).not.toHaveBeenCalled();
    // the tail starts right after the last indexed block
    expect(chain.getEventsSince).toHaveBeenCalledWith(B(21), undefined);
  });

  it("serves activity from the index with its stored timestamps", async () => {
    const { source } = fakes();
    const items = await source.getActivity(B(1));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "EscrowCreated", timestamp: B(1_800_000_010) });
  });

  it("falls back to the newest indexed event when the checkpoint view is unavailable", async () => {
    const { source, chain } = fakes({ indexedBlock: null });
    await source.getActivity(B(1));
    expect(chain.getEventsSince).toHaveBeenCalledWith(B(21), B(1)); // dashboard_stats.last_indexed_block = 20
  });
});

describe("the RPC tail covers what the indexer has not seen", () => {
  it("shows an escrow created after the last indexed block, if the account takes part in it", async () => {
    const tail = [ev("EscrowCreated", 3, { blockNumber: B(23) })];
    const { source, chain } = fakes({ tail });
    chain.getEscrow = vi.fn(async (id: bigint) => chainView(Number(id)));
    const list = await source.listForAccount(CLIENT);
    expect(list.map((e) => e.id)).toEqual([B(3), B(2), B(1)]);
    expect(chain.getEscrow).toHaveBeenCalledTimes(1);
  });

  it("drops a brand-new escrow the account has no role in", async () => {
    const tail = [ev("EscrowCreated", 3, { blockNumber: B(23) })];
    const { source, chain } = fakes({ tail });
    chain.getEscrow = vi.fn(async (id: bigint) => chainView(Number(id), { client: OTHER }));
    const list = await source.listForAccount(CLIENT);
    expect(list.map((e) => e.id)).toEqual([B(2), B(1)]);
  });

  it("re-reads an indexed escrow touched in the tail from the contract (state is authoritative)", async () => {
    const tail = [ev("MilestoneApproved", 1, { blockNumber: B(24), amount: B(100) })];
    const { source, chain } = fakes({ tail });
    chain.getEscrow = vi.fn(async (id: bigint) => chainView(Number(id), { locked: B(0), milestones: [{ index: 0, amount: B(100), status: "Approved" }] }));
    const list = await source.listForAccount(CLIENT);
    const e1 = list.find((e) => e.id === B(1))!;
    expect(e1.milestones[0].status).toBe("Approved");
    expect(e1.locked).toBe(B(0));
    // delivery URI known from the index is passed along, no log scan needed
    expect((chain.getEscrow as ReturnType<typeof vi.fn>).mock.calls[0][1]).toEqual(new Map([[0, "ipfs://old"]]));
    // untouched escrow #2 still comes from the index
    expect(list.find((e) => e.id === B(2))!.milestones[0].status).toBe("Pending");
  });

  it("getEscrow merges indexed and tail delivery URIs but reads state from the chain", async () => {
    const tail = [ev("MilestoneSubmitted", 1, { milestoneIndex: 0, detail: "ipfs://new" })];
    const { source, chain } = fakes({ tail });
    await source.getEscrow(B(1));
    const uris = (chain.getEscrow as ReturnType<typeof vi.fn>).mock.calls[0][1] as Map<number, string>;
    expect(uris.get(0)).toBe("ipfs://new"); // the tail is newer than the index
  });

  it("appends tail events to the escrow timeline", async () => {
    const tail = [ev("MilestoneApproved", 1, { blockNumber: B(24), amount: B(100) })];
    const { source } = fakes({ tail });
    const items = await source.getActivity(B(1));
    expect(items.map((i) => i.kind)).toEqual(["EscrowCreated", "MilestoneApproved"]);
  });

  it("adds tail events on top of the indexed totals", async () => {
    const tail = [ev("MilestoneApproved", 1, { blockNumber: B(24), amount: B(60) })];
    const { source } = fakes({ tail });
    const stats = await source.getStats();
    expect(stats).toMatchObject({ source: "indexer", indexedBlock: B(20), escrowCount: 2, totalDeposited: B(200), totalReleased: B(60), totalLocked: B(140) });
  });

  it("scopes recent activity to the account's escrows", async () => {
    const tail = [ev("MilestoneApproved", 1, { blockNumber: B(24) }), ev("MilestoneApproved", 77, { blockNumber: B(24) })];
    const { source } = fakes({ tail });
    const items = await source.getRecentActivity(10, CLIENT);
    expect(items.every((i) => [B(1), B(2)].includes(i.escrowId))).toBe(true);
    expect(items[0].kind).toBe("MilestoneApproved"); // newest first
  });
});

describe("falling back to RPC", () => {
  it("uses the chain source when the indexer errors", async () => {
    const { source, indexer, chain } = fakes();
    indexer.escrowsForAccount.mockRejectedValue(new IndexerError("down", 503));
    const onFallback = vi.fn();
    const guarded = createHybridDataSource(indexer as unknown as IndexerClient, chain, onFallback);
    expect((await guarded.listForAccount(CLIENT)).map((e) => e.id)).toEqual([B(9)]);
    expect(onFallback).toHaveBeenCalledTimes(1);
    expect(source.kind).toBe("indexer");
  });

  it("falls back on network errors (fetch rejects with TypeError)", async () => {
    const { indexer, chain } = fakes();
    indexer.stats.mockRejectedValue(new TypeError("Failed to fetch"));
    const guarded = createHybridDataSource(indexer as unknown as IndexerClient, chain);
    expect((await guarded.getStats()).source).toBe("rpc");
  });

  it("does not hide real bugs behind the fallback", async () => {
    const { indexer, chain } = fakes();
    indexer.recentEscrows.mockRejectedValue(new RangeError("bug"));
    const guarded = createHybridDataSource(indexer as unknown as IndexerClient, chain);
    await expect(guarded.listRecent(5)).rejects.toBeInstanceOf(RangeError);
  });
});
