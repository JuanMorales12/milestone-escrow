import { describe, expect, it } from "vitest";
import { toActivity } from "@/lib/data/chain-source";
import { ARBITER, CLIENT, FREELANCER } from "@/lib/data/fixtures";

const B = (n: number) => BigInt(n);
const log = (args: Record<string, unknown>) => ({ args, blockNumber: B(5), logIndex: 2, transactionHash: "0xabc" as const });

describe("toActivity (same meaning as the indexer's rows)", () => {
  it("maps creation, delivery, approval and refund events", () => {
    expect(toActivity("EscrowCreated", log({ escrowId: B(1), client: CLIENT, totalAmount: B(10) }))).toMatchObject({ actor: CLIENT, amount: B(10), milestoneIndex: undefined });
    expect(toActivity("MilestoneSubmitted", log({ escrowId: B(1), index: B(0), freelancer: FREELANCER, deliveryURI: "u" }))).toMatchObject({ actor: FREELANCER, detail: "u", milestoneIndex: 0 });
    expect(toActivity("MilestoneApproved", log({ escrowId: B(1), index: B(1), freelancer: FREELANCER, amount: B(4) }))).toMatchObject({ actor: FREELANCER, amount: B(4), milestoneIndex: 1 });
    const refunded = toActivity("MilestoneRefunded", log({ escrowId: B(1), index: B(1), amount: B(4) }));
    expect(refunded.amount).toBe(B(4));
    expect(refunded.actor).toBeUndefined();
    expect(toActivity("EscrowRefunded", log({ escrowId: B(1), client: CLIENT, totalRefunded: B(9) }))).toMatchObject({ actor: CLIENT, amount: B(9) });
  });

  it("maps dispute events, keeping the split of a resolution", () => {
    expect(toActivity("DisputeOpened", log({ escrowId: B(1), index: B(0), openedBy: CLIENT, arbiter: ARBITER }))).toMatchObject({ actor: CLIENT });
    expect(
      toActivity("DisputeResolved", log({ escrowId: B(1), index: B(0), arbiter: ARBITER, freelancerBps: 2_500, freelancerAmount: B(25), clientAmount: B(75) })),
    ).toMatchObject({ actor: ARBITER, amount: B(25), counterAmount: B(75), detail: "2500" });
  });

  it("carries the chain position through", () => {
    expect(toActivity("EscrowCreated", log({ escrowId: B(1), client: CLIENT, totalAmount: B(1) }))).toMatchObject({ blockNumber: B(5), logIndex: 2, txHash: "0xabc" });
  });
});
