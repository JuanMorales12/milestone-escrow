import { describe, expect, it } from "vitest";
import { escrowProgress, milestoneActions, refundState } from "@/lib/permissions";
import { rolesOf, type EscrowView, type MilestoneStatus, type MilestoneView } from "@/lib/data/types";

const CLIENT = "0x00000000000000000000000000000000000000c1";
const FREELANCER = "0x00000000000000000000000000000000000000f1";
const ARBITER = "0x00000000000000000000000000000000000000a1";
const DEADLINE = BigInt(1_000);

const ms = (status: MilestoneStatus, amount = 100, index = 0): MilestoneView => ({ index, status, amount: BigInt(amount) });
const escrow = (milestones: MilestoneView[]): EscrowView => ({
  id: BigInt(1),
  client: CLIENT,
  freelancer: FREELANCER,
  arbiter: ARBITER,
  token: "0x0000000000000000000000000000000000000001",
  deadline: DEADLINE,
  metadataURI: "",
  locked: milestones.filter((m) => ["Pending", "Submitted", "Disputed"].includes(m.status)).reduce((a, m) => a + m.amount, BigInt(0)),
  total: milestones.reduce((a, m) => a + m.amount, BigInt(0)),
  milestones,
});

describe("rolesOf", () => {
  it("is case-insensitive and empty for strangers", () => {
    const e = escrow([ms("Pending")]);
    expect(rolesOf(e, CLIENT.toUpperCase().replace("0X", "0x") as `0x${string}`)).toEqual(["client"]);
    expect(rolesOf(e, "0x00000000000000000000000000000000000000ff")).toEqual([]);
    expect(rolesOf(e, undefined)).toEqual([]);
  });
});

describe("milestoneActions", () => {
  const e = escrow([ms("Pending")]);

  it("freelancer can submit only a pending milestone before the deadline", () => {
    expect(milestoneActions(e, ms("Pending"), ["freelancer"], BigInt(10)).submit.enabled).toBe(true);
    expect(milestoneActions(e, ms("Submitted"), ["freelancer"], BigInt(10)).submit.enabled).toBe(false);
    expect(milestoneActions(e, ms("Pending"), ["freelancer"], DEADLINE).submit.enabled).toBe(true); // `>` deadline reverts
    const late = milestoneActions(e, ms("Pending"), ["freelancer"], DEADLINE + BigInt(1)).submit;
    expect(late.enabled).toBe(false);
    expect(late.reason).toMatch(/deadline/i);
  });

  it("client can approve only a submitted milestone, even after the deadline", () => {
    expect(milestoneActions(e, ms("Pending"), ["client"], BigInt(10)).approve.enabled).toBe(false);
    expect(milestoneActions(e, ms("Submitted"), ["client"], BigInt(10)).approve.enabled).toBe(true);
    expect(milestoneActions(e, ms("Submitted"), ["client"], DEADLINE + BigInt(500)).approve.enabled).toBe(true);
    expect(milestoneActions(e, ms("Approved"), ["client"], BigInt(10)).approve.enabled).toBe(false);
  });

  it("both parties can dispute open milestones until the deadline", () => {
    for (const role of ["client", "freelancer"] as const) {
      expect(milestoneActions(e, ms("Pending"), [role], BigInt(10)).dispute.enabled).toBe(true);
      expect(milestoneActions(e, ms("Submitted"), [role], BigInt(10)).dispute.enabled).toBe(true);
      expect(milestoneActions(e, ms("Disputed"), [role], BigInt(10)).dispute.enabled).toBe(false);
      expect(milestoneActions(e, ms("Pending"), [role], DEADLINE + BigInt(1)).dispute.enabled).toBe(false);
    }
  });

  it("only the arbiter can resolve, and only disputed milestones, at any time", () => {
    expect(milestoneActions(e, ms("Disputed"), ["arbiter"], DEADLINE + BigInt(999)).resolve.enabled).toBe(true);
    expect(milestoneActions(e, ms("Pending"), ["arbiter"], BigInt(1)).resolve.enabled).toBe(false);
    expect(milestoneActions(e, ms("Disputed"), ["client"], BigInt(1)).resolve.visible).toBe(false);
  });

  it("strangers see no actions", () => {
    const a = milestoneActions(e, ms("Submitted"), [], BigInt(1));
    expect([a.submit, a.approve, a.dispute, a.resolve].some((x) => x.visible)).toBe(false);
  });
});

describe("refundState", () => {
  const e = escrow([ms("Approved", 100, 0), ms("Submitted", 200, 1), ms("Pending", 300, 2), ms("Disputed", 400, 3)]);

  it("sums only pending + submitted, and only after the deadline", () => {
    const before = refundState(e, ["client"], DEADLINE);
    expect(before.enabled).toBe(false);
    expect(before.refundable).toBe(BigInt(500));
    const after = refundState(e, ["client"], DEADLINE + BigInt(1));
    expect(after.enabled).toBe(true);
    expect(after.refundable).toBe(BigInt(500));
  });

  it("is hidden for non-clients and disabled when nothing is refundable", () => {
    expect(refundState(e, ["freelancer"], DEADLINE + BigInt(1)).visible).toBe(false);
    const done = escrow([ms("Approved"), ms("Refunded", 50, 1)]);
    expect(refundState(done, ["client"], DEADLINE + BigInt(1)).enabled).toBe(false);
  });
});

describe("escrowProgress", () => {
  it("computes paid share and closed milestones", () => {
    const e = escrow([ms("Approved", 250, 0), ms("Pending", 750, 1)]);
    const p = escrowProgress(e);
    expect(p.paid).toBe(BigInt(250));
    expect(p.pct).toBe(25);
    expect(p.done).toBe(1);
    expect(p.open).toBe(1);
  });
});
