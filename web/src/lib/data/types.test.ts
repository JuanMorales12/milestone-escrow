import { describe, expect, it } from "vitest";
import { addStats, mergeActivity, statsFromEvents } from "@/lib/data/types";
import { ev } from "@/lib/data/fixtures";

const B = (n: number) => BigInt(n);

describe("statsFromEvents", () => {
  it("is all zeros for an empty history", () => {
    expect(statsFromEvents([])).toMatchObject({ escrowCount: 0, totalLocked: B(0), openDisputes: 0 });
  });

  it("derives locked, released, refunded and disputes from events", () => {
    const stats = statsFromEvents([
      ev("EscrowCreated", 1, { amount: B(1_000) }),
      ev("EscrowCreated", 2, { amount: B(500) }),
      ev("MilestoneApproved", 1, { amount: B(300) }),
      ev("MilestoneRefunded", 2, { amount: B(100) }),
      ev("EscrowRefunded", 2, { amount: B(100) }), // history only: must not be counted twice
      ev("DisputeOpened", 1),
      ev("DisputeOpened", 2),
      ev("DisputeResolved", 1, { amount: B(150), counterAmount: B(50) }),
    ]);
    expect(stats).toMatchObject({
      escrowCount: 2,
      totalDeposited: B(1_500),
      totalReleased: B(450),
      totalRefunded: B(150),
      totalLocked: B(900),
      openDisputes: 1,
      totalDisputes: 2,
    });
    // conservation: deposited = locked + released + refunded
    expect(stats.totalLocked + stats.totalReleased + stats.totalRefunded).toBe(stats.totalDeposited);
  });

  it("is additive, so a not-yet-indexed tail can be added on top of indexed totals", () => {
    const head = [ev("EscrowCreated", 1, { amount: B(1_000) }), ev("DisputeOpened", 1)];
    const tail = [ev("DisputeResolved", 1, { amount: B(400), counterAmount: B(600) })];
    expect(addStats(statsFromEvents(head), statsFromEvents(tail))).toEqual(statsFromEvents([...head, ...tail]));
  });
});

describe("mergeActivity", () => {
  it("dedupes by tx + log index and sorts chronologically", () => {
    const a = ev("EscrowCreated", 1);
    const b = ev("MilestoneSubmitted", 1);
    const c = ev("MilestoneApproved", 1, { blockNumber: a.blockNumber, logIndex: 3 });
    const merged = mergeActivity([b, a], [a, c]);
    expect(merged).toHaveLength(3);
    expect(merged.map((i) => i.kind)).toEqual(["EscrowCreated", "MilestoneApproved", "MilestoneSubmitted"]);
  });

  it("prefers the later list for duplicates (fresher data wins)", () => {
    const a = ev("EscrowCreated", 1);
    const merged = mergeActivity([a], [{ ...a, timestamp: B(5) }]);
    expect(merged[0].timestamp).toBe(B(5));
  });
});
