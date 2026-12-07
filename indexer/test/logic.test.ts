import { describe, expect, it } from "vitest";
import {
  STATUS,
  applyDisputeOpened,
  applyDisputeResolved,
  applyEscrowCreated,
  applyEscrowRefunded,
  applyMilestoneApproved,
  applyMilestoneRefunded,
  applyMilestoneSubmitted,
  type EscrowRow,
  type EventMeta,
  type Hex,
  type MilestoneRow,
} from "../src/logic";

const CLIENT = "0x1111111111111111111111111111111111111111" as Hex;
const FREELANCER = "0x2222222222222222222222222222222222222222" as Hex;
const ARBITER = "0x3333333333333333333333333333333333333333" as Hex;
const TOKEN = "0x4444444444444444444444444444444444444444" as Hex;

let counter = 0;
const meta = (over: Partial<EventMeta> = {}): EventMeta => ({
  blockNumber: BigInt(100 + counter),
  timestamp: BigInt(1_800_000_000 + counter * 12),
  txHash: `0x${(++counter).toString(16).padStart(64, "0")}` as Hex,
  logIndex: 0,
  ...over,
});

/** A tiny in-memory model of the two tables, driven only through the pure transitions. */
function world(amounts: bigint[]) {
  const created = applyEscrowCreated(
    {
      escrowId: 1n,
      client: CLIENT,
      freelancer: FREELANCER,
      arbiter: ARBITER,
      token: TOKEN,
      totalAmount: amounts.reduce((a, b) => a + b, 0n),
      deadline: 2_000_000_000n,
      milestoneAmounts: amounts,
      metadataURI: "ipfs://scope",
    },
    meta(),
  );
  const state = { escrow: created.escrow, milestones: created.milestones, events: [created.event] };
  const cur = (index: number) => ({ escrow: state.escrow, milestone: state.milestones[index] });
  const commit = (index: number, u: { escrow: EscrowRow; milestone: MilestoneRow; event: (typeof state.events)[number] }) => {
    state.escrow = u.escrow;
    state.milestones[index] = u.milestone;
    state.events.push(u.event);
  };
  return { state, cur, commit };
}

const conserved = (e: EscrowRow) => e.locked + e.released + e.refunded === e.totalAmount;

describe("applyEscrowCreated", () => {
  it("creates the escrow fully locked with one pending milestone per amount", () => {
    const { state } = world([100n, 250n, 50n]);
    expect(state.escrow).toMatchObject({
      id: 1n,
      client: CLIENT,
      milestoneCount: 3,
      totalAmount: 400n,
      locked: 400n,
      released: 0n,
      refunded: 0n,
      openDisputes: 0,
      metadataUri: "ipfs://scope",
    });
    expect(state.milestones.map((m) => [m.index, m.amount, m.status])).toEqual([
      [0, 100n, STATUS.Pending],
      [1, 250n, STATUS.Pending],
      [2, 50n, STATUS.Pending],
    ]);
    expect(state.events[0]).toMatchObject({ kind: "EscrowCreated", actor: CLIENT, amount: 400n, milestoneIndex: null });
  });

  it("derives a unique, stable event id from tx hash and log index", () => {
    const m = meta({ logIndex: 7 });
    const { event } = applyEscrowCreated(
      {
        escrowId: 9n, client: CLIENT, freelancer: FREELANCER, arbiter: ARBITER, token: TOKEN,
        totalAmount: 1n, deadline: 1n, milestoneAmounts: [1n], metadataURI: "",
      },
      m,
    );
    expect(event.id).toBe(`${m.txHash}-7`);
  });
});

describe("milestone lifecycle", () => {
  it("submit stores the delivery URI and marks the milestone Submitted", () => {
    const w = world([100n]);
    w.commit(0, applyMilestoneSubmitted(w.cur(0), { escrowId: 1n, index: 0, freelancer: FREELANCER, deliveryURI: "ipfs://delivery" }, meta()));
    expect(w.state.milestones[0]).toMatchObject({ status: STATUS.Submitted, deliveryUri: "ipfs://delivery" });
    expect(w.state.escrow.locked).toBe(100n);
    expect(w.state.events.at(-1)).toMatchObject({ kind: "MilestoneSubmitted", actor: FREELANCER, detail: "ipfs://delivery", milestoneIndex: 0 });
  });

  it("approve moves the amount from locked to released", () => {
    const w = world([100n, 50n]);
    w.commit(0, applyMilestoneApproved(w.cur(0), { escrowId: 1n, index: 0, freelancer: FREELANCER, amount: 100n }, meta()));
    expect(w.state.escrow).toMatchObject({ locked: 50n, released: 100n, refunded: 0n });
    expect(w.state.milestones[0].status).toBe(STATUS.Approved);
    expect(conserved(w.state.escrow)).toBe(true);
  });

  it("a deadline refund moves the amount from locked to refunded", () => {
    const w = world([100n, 50n]);
    w.commit(1, applyMilestoneRefunded(w.cur(1), { escrowId: 1n, index: 1, amount: 50n }, meta()));
    expect(w.state.escrow).toMatchObject({ locked: 100n, refunded: 50n });
    expect(w.state.milestones[1]).toMatchObject({ status: STATUS.Refunded, clientAmount: 50n });
    expect(conserved(w.state.escrow)).toBe(true);
  });

  it("opening a dispute counts it as open and total", () => {
    const w = world([100n]);
    w.commit(0, applyDisputeOpened(w.cur(0), { escrowId: 1n, index: 0, openedBy: CLIENT, arbiter: ARBITER }, meta()));
    expect(w.state.escrow).toMatchObject({ openDisputes: 1, totalDisputes: 1, locked: 100n });
    expect(w.state.milestones[0].status).toBe(STATUS.Disputed);
  });

  it.each([
    [0, 0n, 100n],
    [5_000, 50n, 50n],
    [10_000, 100n, 0n],
  ])("resolving a dispute at %i bps splits %s / %s and closes it", (bps, f, c) => {
    const w = world([100n]);
    w.commit(0, applyDisputeOpened(w.cur(0), { escrowId: 1n, index: 0, openedBy: FREELANCER, arbiter: ARBITER }, meta()));
    w.commit(0, applyDisputeResolved(w.cur(0), { escrowId: 1n, index: 0, arbiter: ARBITER, freelancerBps: bps, freelancerAmount: f, clientAmount: c }, meta()));
    expect(w.state.escrow).toMatchObject({ locked: 0n, released: f, refunded: c, openDisputes: 0, totalDisputes: 1 });
    expect(w.state.milestones[0]).toMatchObject({ status: STATUS.Resolved, freelancerAmount: f, clientAmount: c });
    expect(w.state.events.at(-1)).toMatchObject({ kind: "DisputeResolved", amount: f, counterAmount: c, detail: String(bps) });
    expect(conserved(w.state.escrow)).toBe(true);
  });

  it("EscrowRefunded is history only (the per-milestone events carry the balances)", () => {
    const event = applyEscrowRefunded({ escrowId: 1n, client: CLIENT, totalRefunded: 150n }, meta());
    expect(event).toMatchObject({ kind: "EscrowRefunded", actor: CLIENT, amount: 150n, milestoneIndex: null });
  });

  it("does not mutate its inputs (handlers may be replayed after a reorg)", () => {
    const w = world([100n]);
    const before = structuredClone({ e: w.state.escrow, m: w.state.milestones[0] }, { });
    applyMilestoneApproved(w.cur(0), { escrowId: 1n, index: 0, freelancer: FREELANCER, amount: 100n }, meta());
    expect({ e: w.state.escrow, m: w.state.milestones[0] }).toEqual(before);
  });
});

describe("a full story keeps the books balanced after every event", () => {
  it("approve + dispute(50%) + refund", () => {
    const w = world([300n, 200n, 100n, 40n]);
    const check = () => expect(conserved(w.state.escrow)).toBe(true);
    w.commit(0, applyMilestoneSubmitted(w.cur(0), { escrowId: 1n, index: 0, freelancer: FREELANCER, deliveryURI: "u0" }, meta())); check();
    w.commit(0, applyMilestoneApproved(w.cur(0), { escrowId: 1n, index: 0, freelancer: FREELANCER, amount: 300n }, meta())); check();
    w.commit(1, applyDisputeOpened(w.cur(1), { escrowId: 1n, index: 1, openedBy: CLIENT, arbiter: ARBITER }, meta())); check();
    w.commit(1, applyDisputeResolved(w.cur(1), { escrowId: 1n, index: 1, arbiter: ARBITER, freelancerBps: 5_000, freelancerAmount: 100n, clientAmount: 100n }, meta())); check();
    w.commit(2, applyMilestoneRefunded(w.cur(2), { escrowId: 1n, index: 2, amount: 100n }, meta())); check();
    w.commit(3, applyMilestoneRefunded(w.cur(3), { escrowId: 1n, index: 3, amount: 40n }, meta())); check();

    expect(w.state.escrow).toMatchObject({ locked: 0n, released: 400n, refunded: 240n, openDisputes: 0, totalDisputes: 1 });
    expect(w.state.milestones.map((m) => m.status)).toEqual([STATUS.Approved, STATUS.Resolved, STATUS.Refunded, STATUS.Refunded]);
    expect(w.state.events.map((e) => e.kind)).toEqual([
      "EscrowCreated", "MilestoneSubmitted", "MilestoneApproved", "DisputeOpened", "DisputeResolved", "MilestoneRefunded", "MilestoneRefunded",
    ]);
    // every event id is unique
    expect(new Set(w.state.events.map((e) => e.id)).size).toBe(w.state.events.length);
  });
});
