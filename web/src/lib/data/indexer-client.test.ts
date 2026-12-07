import { describe, expect, it, vi } from "vitest";
import {
  IndexerError,
  createIndexerClient,
  mapEscrow,
  mapEvent,
  mapMilestone,
  mapStats,
  type EscrowRow,
  type EventRow,
  type MilestoneRow,
} from "@/lib/data/indexer-client";
import { ARBITER, CLIENT, FREELANCER, TOKEN } from "@/lib/data/fixtures";

const config = { url: "https://proj.supabase.co/", anonKey: "sb_publishable_x", schema: "api_base_sepolia" };

const escrowRow: EscrowRow = {
  id: 7, client: CLIENT, freelancer: FREELANCER, arbiter: ARBITER, token: TOKEN, deadline: 2_000_000_000,
  metadata_uri: "ipfs://x", milestone_count: 2, total_amount: "3000000", locked: "1000000", released: "2000000",
  refunded: "0", open_disputes: 0, total_disputes: 0, created_at: 1_800_000_000,
};
const ms = (index: number, status: string, amount: string, uri: string | null = null, escrow_id: number | string = 7): MilestoneRow => ({
  escrow_id, index, amount, status, delivery_uri: uri,
});

function jsonFetch(body: unknown, init: ResponseInit = { status: 200 }) {
  return vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), init));
}

describe("mappers", () => {
  it("maps an escrow with its milestones sorted by index, parsing amounts as bigint", () => {
    const view = mapEscrow(escrowRow, [ms(1, "Pending", "1000000"), ms(0, "Approved", "2000000", "ipfs://d"), ms(0, "Pending", "1", null, 99)]);
    expect(view).toMatchObject({ id: BigInt(7), total: BigInt(3_000_000), locked: BigInt(1_000_000), released: BigInt(2_000_000), deadline: BigInt(2_000_000_000) });
    expect(view.milestones.map((m) => [m.index, m.status, m.amount])).toEqual([
      [0, "Approved", BigInt(2_000_000)],
      [1, "Pending", BigInt(1_000_000)],
    ]);
    expect(view.milestones[0].deliveryURI).toBe("ipfs://d");
    expect(view.milestones[1].deliveryURI).toBeUndefined();
  });

  it("keeps uint256-sized amounts exact (they travel as text)", () => {
    const huge = "115792089237316195423570985008687907853269984665640564039457584007913129639935";
    expect(mapMilestone(ms(0, "Pending", huge)).amount).toBe(BigInt(huge));
  });

  it("rejects statuses the UI does not know instead of rendering garbage", () => {
    expect(() => mapMilestone(ms(0, "Exploded", "1"))).toThrow(IndexerError);
  });

  it("maps events including the dispute split and nullable fields", () => {
    const row: EventRow = {
      id: "0xabc-1", escrow_id: 7, milestone_index: 0, kind: "DisputeResolved", actor: ARBITER, amount: "50", counter_amount: "50",
      detail: "5000", block_number: 123, log_index: 1, timestamp: 1_800_000_100, tx_hash: "0xabc",
    };
    expect(mapEvent(row)).toEqual({
      kind: "DisputeResolved", escrowId: BigInt(7), milestoneIndex: 0, actor: ARBITER, amount: BigInt(50), counterAmount: BigInt(50),
      detail: "5000", blockNumber: BigInt(123), logIndex: 1, txHash: "0xabc", timestamp: BigInt(1_800_000_100),
    });
    const created = mapEvent({ ...row, kind: "EscrowCreated", milestone_index: null, counter_amount: null, detail: null, actor: null, amount: null });
    expect(created.milestoneIndex).toBeUndefined();
    expect(created.amount).toBeUndefined();
  });

  it("maps dashboard stats", () => {
    expect(
      mapStats({ escrow_count: 3, total_deposited: "11", total_locked: "9", total_released: "2", total_refunded: "0", open_disputes: 1, total_disputes: 1, last_indexed_block: 67 }),
    ).toEqual({ escrowCount: 3, totalDeposited: BigInt(11), totalLocked: BigInt(9), totalReleased: BigInt(2), totalRefunded: BigInt(0), openDisputes: 1, totalDisputes: 1, indexedBlock: BigInt(67), source: "indexer" });
  });
});

describe("createIndexerClient", () => {
  it("sends the public key and schema as PostgREST headers and lower-cases the address filter", async () => {
    const fetchImpl = jsonFetch([escrowRow]);
    const client = createIndexerClient(config, fetchImpl as unknown as typeof fetch);
    await client.escrowsForAccount("0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD");

    const [url, init] = fetchImpl.mock.calls[0];
    const u = new URL(String(url));
    expect(u.origin + u.pathname).toBe("https://proj.supabase.co/rest/v1/escrows");
    expect(u.searchParams.get("or")).toBe(
      "(client.eq.0xabcdefabcdefabcdefabcdefabcdefabcdefabcd,freelancer.eq.0xabcdefabcdefabcdefabcdefabcdefabcdefabcd,arbiter.eq.0xabcdefabcdefabcdefabcdefabcdefabcdefabcd)",
    );
    expect(u.searchParams.get("order")).toBe("id.desc");
    expect(init?.headers).toMatchObject({ apikey: "sb_publishable_x", "Accept-Profile": "api_base_sepolia" });
    // read-only: only GETs, and no Authorization of a user session
    expect(init?.method ?? "GET").toBe("GET");
    expect((init?.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("builds `in` filters from bigint ids only", async () => {
    const fetchImpl = jsonFetch([]);
    const client = createIndexerClient(config, fetchImpl as unknown as typeof fetch);
    await client.eventsForEscrows([BigInt(1), BigInt(22)], 50);
    const u = new URL(String(fetchImpl.mock.calls[0][0]));
    expect(u.searchParams.get("escrow_id")).toBe("in.(1,22)");
    expect(u.searchParams.get("limit")).toBe("50");
  });

  it("skips the network for empty id lists", async () => {
    const fetchImpl = jsonFetch([]);
    const client = createIndexerClient(config, fetchImpl as unknown as typeof fetch);
    expect(await client.milestonesFor([])).toEqual([]);
    expect(await client.eventsForEscrows([])).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("raises IndexerError with the HTTP status on failures", async () => {
    const client = createIndexerClient(config, jsonFetch({ message: "Invalid schema" }, { status: 406 }) as unknown as typeof fetch);
    await expect(client.recentEscrows(5)).rejects.toMatchObject({ name: "IndexerError", status: 406 });
  });

  it("raises IndexerError when the network is down", async () => {
    const client = createIndexerClient(config, (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch);
    await expect(client.recentEscrows(5)).rejects.toBeInstanceOf(IndexerError);
  });

  it("indexedBlock: reads the checkpoint view, and treats a missing view as unknown", async () => {
    const ok = createIndexerClient(config, jsonFetch([{ indexed_block: 319 }]) as unknown as typeof fetch);
    expect(await ok.indexedBlock()).toBe(BigInt(319));
    const missing = createIndexerClient(config, jsonFetch({ message: "not found" }, { status: 404 }) as unknown as typeof fetch);
    expect(await missing.indexedBlock()).toBeNull();
    const down = createIndexerClient(config, jsonFetch({}, { status: 503 }) as unknown as typeof fetch);
    await expect(down.indexedBlock()).rejects.toBeInstanceOf(IndexerError);
  });

  it("stats: fails loudly when the view returns no row", async () => {
    const client = createIndexerClient(config, jsonFetch([]) as unknown as typeof fetch);
    await expect(client.stats()).rejects.toBeInstanceOf(IndexerError);
  });
});
