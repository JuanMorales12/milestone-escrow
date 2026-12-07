/**
 * Headless end-to-end test against a live anvil. It drives the same call builders (`calls`), data
 * source (`createChainDataSource`), error mapper and permission rules the UI uses, signing with anvil's
 * unlocked dev accounts. Run with: npm run e2e   (starts anvil, deploys, runs this, stops anvil)
 */
import { beforeAll, describe, expect, it } from "vitest";
import { parseEventLogs, type Address, type PublicClient } from "viem";
import { clients, deployLocal, usdc } from "../scripts/local-lib.mjs";
import { calls } from "@/lib/calls";
import { createChainDataSource } from "@/lib/data/chain-source";
import { mapError } from "@/lib/errors";
import { escrowAbi } from "@/lib/contracts/escrow-abi";
import { mintableErc20Abi } from "@/lib/contracts/tokens";
import { formatUsdc, parseUsdcInput, splitByBps } from "@/lib/amount";
import { milestoneActions, refundState } from "@/lib/permissions";
import { rolesOf } from "@/lib/data/types";
import type { TxCall } from "@/hooks/use-tx";

const { publicClient, walletFor } = clients();
const pc = publicClient as PublicClient;

let usdcAddr: Address;
let escrowAddr: Address;
let who: { client: Address; freelancer: Address; arbiter: Address; stranger: Address };
let source: ReturnType<typeof createChainDataSource>;

/** Same sequence as the UI's `tx.run`: simulate (decodes reverts), then send, then wait for the receipt. */
async function exec(account: Address, call: TxCall) {
  const { request } = await publicClient.simulateContract({ account, ...call } as never);
  const hash = await walletFor(account).writeContract(request as never);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  expect(receipt.status).toBe("success");
  return receipt;
}

const balanceOf = (a: Address) =>
  publicClient.readContract({ address: usdcAddr, abi: mintableErc20Abi, functionName: "balanceOf", args: [a] }) as Promise<bigint>;

async function chainNow() {
  return (await publicClient.getBlock()).timestamp;
}

async function warp(seconds: number) {
  await publicClient.request({ method: "evm_increaseTime" as never, params: [seconds] as never });
  await publicClient.request({ method: "evm_mine" as never, params: [] as never });
}

/** Mirrors the create screen: parse amounts, approve exactly the total if needed, then create. */
async function createEscrow(amountsText: string[], days = 14): Promise<bigint> {
  const amounts = amountsText.map((t) => {
    const p = parseUsdcInput(t);
    if (!p.ok) throw new Error(`bad amount ${t}`);
    return p.value;
  });
  const total = amounts.reduce((a, b) => a + b, BigInt(0));
  const allowance = (await publicClient.readContract({ address: usdcAddr, abi: mintableErc20Abi, functionName: "allowance", args: [who.client, escrowAddr] })) as bigint;
  if (allowance < total) await exec(who.client, calls.approveUsdc(usdcAddr, escrowAddr, total));
  const receipt = await exec(
    who.client,
    calls.createEscrow(escrowAddr, {
      freelancer: who.freelancer,
      arbiter: who.arbiter,
      token: usdcAddr,
      amounts,
      deadline: (await chainNow()) + BigInt(days * 86_400),
      metadataURI: "https://example.com/agreement",
    }),
  );
  const [log] = parseEventLogs({ abi: escrowAbi, eventName: "EscrowCreated", logs: receipt.logs });
  return log.args.escrowId;
}

beforeAll(async () => {
  const ctx = await deployLocal();
  usdcAddr = ctx.usdcAddress;
  escrowAddr = ctx.escrowAddress;
  who = ctx.accounts;
  source = createChainDataSource(pc, escrowAddr);
});

describe("create flow (approve -> createEscrow)", () => {
  it("locks the funds, emits EscrowCreated and is visible to every party through the data source", async () => {
    const before = await balanceOf(who.client);
    const id = await createEscrow(["1,000", "2000.50", "0.25"]);
    const total = usdc(1000) + usdc("2000.5") + usdc("0.25");

    expect(await balanceOf(escrowAddr)).toBe(total);
    expect(before - (await balanceOf(who.client))).toBe(total);

    const view = await source.getEscrow(id);
    expect(view?.total).toBe(total);
    expect(view?.locked).toBe(total);
    expect(view?.milestones.map((m) => m.status)).toEqual(["Pending", "Pending", "Pending"]);
    expect(view?.metadataURI).toBe("https://example.com/agreement");

    for (const account of [who.client, who.freelancer, who.arbiter]) {
      const mine = await source.listForAccount(account);
      expect(mine.some((e) => e.id === id)).toBe(true);
    }
    expect((await source.listForAccount(who.stranger)).some((e) => e.id === id)).toBe(false);
  });

  it("surfaces a missing allowance as a decoded, human error before any signature", async () => {
    const stranger = who.stranger;
    // A fresh allowance of 0 for the escrow: simulate must fail with ERC20InsufficientAllowance.
    const call = calls.createEscrow(escrowAddr, {
      freelancer: who.freelancer,
      arbiter: who.arbiter,
      token: usdcAddr,
      amounts: [usdc(10)],
      deadline: (await chainNow()) + BigInt(86_400),
      metadataURI: "",
    });
    const err = await publicClient.simulateContract({ account: stranger, ...call } as never).catch((e) => e);
    const mapped = mapError(err);
    expect(mapped.kind).toBe("insufficient_allowance");
    expect(mapped.description).toContain("10 USDC");
  });

  it("surfaces insufficient USDC as a decoded, human error", async () => {
    const poor = ((await publicClient.request({ method: "eth_accounts" } as never)) as unknown as Address[]).at(-1)!; // never funded
    await exec(poor, calls.approveUsdc(usdcAddr, escrowAddr, usdc(50)));
    const call = calls.createEscrow(escrowAddr, {
      freelancer: who.freelancer,
      arbiter: who.arbiter,
      token: usdcAddr,
      amounts: [usdc(50)],
      deadline: (await chainNow()) + BigInt(86_400),
      metadataURI: "",
    });
    const err = await publicClient.simulateContract({ account: poor, ...call } as never).catch((e) => e);
    const mapped = mapError(err);
    expect(mapped.kind).toBe("insufficient_usdc");
    expect(mapped.errorName).toBe("ERC20InsufficientBalance");
  });

  it("maps contract validation errors (same party, past deadline)", async () => {
    const same = calls.createEscrow(escrowAddr, { freelancer: who.client, arbiter: who.arbiter, token: usdcAddr, amounts: [usdc(1)], deadline: (await chainNow()) + BigInt(1000), metadataURI: "" });
    expect(mapError(await publicClient.simulateContract({ account: who.client, ...same } as never).catch((e) => e)).errorName).toBe("SameParty");
    const past = calls.createEscrow(escrowAddr, { freelancer: who.freelancer, arbiter: who.arbiter, token: usdcAddr, amounts: [usdc(1)], deadline: (await chainNow()) - BigInt(1), metadataURI: "" });
    expect(mapError(await publicClient.simulateContract({ account: who.client, ...past } as never).catch((e) => e)).errorName).toBe("DeadlineNotInFuture");
  });
});

describe("delivery and approval", () => {
  it("submit -> approve pays the freelancer, updates status, locked funds and the activity log", async () => {
    const id = await createEscrow(["300", "700"]);
    const start = await balanceOf(who.freelancer);

    await exec(who.freelancer, calls.submitMilestone(escrowAddr, id, 1, "ipfs://bafy/notes"));
    let view = await source.getEscrow(id);
    expect(view?.milestones[1].status).toBe("Submitted");
    expect(view?.milestones[1].deliveryURI).toBe("ipfs://bafy/notes");

    await exec(who.client, calls.approveMilestone(escrowAddr, id, 1)); // out of order on purpose
    expect((await balanceOf(who.freelancer)) - start).toBe(usdc(700));

    view = await source.getEscrow(id);
    expect(view?.milestones.map((m) => m.status)).toEqual(["Pending", "Approved"]);
    expect(view?.locked).toBe(usdc(300));

    const activity = await source.getActivity(id);
    expect(activity.map((a) => a.kind)).toEqual(["EscrowCreated", "MilestoneSubmitted", "MilestoneApproved"]);
    expect(activity.every((a) => a.timestamp !== undefined)).toBe(true);
  });

  it("rejects calls from the wrong role with a readable error (and the UI rules agree)", async () => {
    const id = await createEscrow(["100"]);
    const notFreelancer = await publicClient.simulateContract({ account: who.client, ...calls.submitMilestone(escrowAddr, id, 0, "x") } as never).catch((e) => e);
    expect(mapError(notFreelancer).errorName).toBe("NotFreelancer");

    await exec(who.freelancer, calls.submitMilestone(escrowAddr, id, 0, "x"));
    const wrongSigner = await publicClient.simulateContract({ account: who.freelancer, ...calls.approveMilestone(escrowAddr, id, 0) } as never).catch((e) => e);
    expect(mapError(wrongSigner).errorName).toBe("NotClient");

    const view = (await source.getEscrow(id))!;
    expect(milestoneActions(view, view.milestones[0], rolesOf(view, who.freelancer), await chainNow()).approve.visible).toBe(false);
  });

  it("UI permission rules match what the contract accepts", async () => {
    const id = await createEscrow(["100", "100"]);
    await exec(who.freelancer, calls.submitMilestone(escrowAddr, id, 0, "x"));
    const view = (await source.getEscrow(id))!;
    const now = await chainNow();
    const sim = (account: Address, call: TxCall) => publicClient.simulateContract({ account, ...call } as never).then(() => true, () => false);

    // milestone 0 is Submitted, milestone 1 is Pending
    const m0 = milestoneActions(view, view.milestones[0], ["client"], now);
    expect(m0.approve.enabled).toBe(await sim(who.client, calls.approveMilestone(escrowAddr, id, 0)));
    const m1 = milestoneActions(view, view.milestones[1], ["client"], now);
    expect(m1.approve.enabled).toBe(await sim(who.client, calls.approveMilestone(escrowAddr, id, 1)));
    const f1 = milestoneActions(view, view.milestones[1], ["freelancer"], now);
    expect(f1.submit.enabled).toBe(await sim(who.freelancer, calls.submitMilestone(escrowAddr, id, 1, "y")));
    const f0 = milestoneActions(view, view.milestones[0], ["freelancer"], now);
    expect(f0.submit.enabled).toBe(await sim(who.freelancer, calls.submitMilestone(escrowAddr, id, 0, "y")));
    expect(m0.dispute.enabled).toBe(await sim(who.client, calls.openDispute(escrowAddr, id, 0)));
  });
});

describe("disputes", () => {
  for (const pct of [0, 50, 100]) {
    it(`arbiter resolves at ${pct}% and the UI split preview matches the payout`, async () => {
      const id = await createEscrow(["1000.01"]);
      await exec(who.freelancer, calls.submitMilestone(escrowAddr, id, 0, "ipfs://x"));
      await exec(who.freelancer, calls.openDispute(escrowAddr, id, 0));
      expect((await source.getEscrow(id))?.milestones[0].status).toBe("Disputed");

      // Everyone but the arbiter is rejected; the approve button is blocked by status.
      const intruder = await publicClient.simulateContract({ account: who.client, ...calls.resolveDispute(escrowAddr, id, 0, pct * 100) } as never).catch((e) => e);
      expect(mapError(intruder).errorName).toBe("NotArbiter");
      const approveFrozen = await publicClient.simulateContract({ account: who.client, ...calls.approveMilestone(escrowAddr, id, 0) } as never).catch((e) => e);
      expect(mapError(approveFrozen).errorName).toBe("InvalidStatus");

      const fBefore = await balanceOf(who.freelancer);
      const cBefore = await balanceOf(who.client);
      await exec(who.arbiter, calls.resolveDispute(escrowAddr, id, 0, pct * 100));

      const expected = splitByBps(usdc("1000.01"), pct * 100);
      expect((await balanceOf(who.freelancer)) - fBefore).toBe(expected.freelancer);
      expect((await balanceOf(who.client)) - cBefore).toBe(expected.client);
      const view = (await source.getEscrow(id))!;
      expect(view.milestones[0].status).toBe("Resolved");
      expect(view.locked).toBe(BigInt(0));
    });
  }
});

describe("refund after the deadline", () => {
  it("is rejected before the deadline, works after, and excludes disputed milestones", async () => {
    const id = await createEscrow(["400", "600", "1000"], 7);

    const early = await publicClient.simulateContract({ account: who.client, ...calls.refund(escrowAddr, id) } as never).catch((e) => e);
    expect(mapError(early).errorName).toBe("DeadlineNotPassed");
    let view = (await source.getEscrow(id))!;
    expect(refundState(view, ["client"], await chainNow()).enabled).toBe(false);

    await exec(who.freelancer, calls.submitMilestone(escrowAddr, id, 0, "x"));
    await exec(who.client, calls.approveMilestone(escrowAddr, id, 0)); // 400 paid
    await exec(who.freelancer, calls.openDispute(escrowAddr, id, 2)); // 1000 frozen

    await warp(8 * 86_400);
    view = (await source.getEscrow(id))!;
    const rs = refundState(view, ["client"], await chainNow());
    expect(rs.enabled).toBe(true);
    expect(rs.refundable).toBe(usdc(600));

    const before = await balanceOf(who.client);
    await exec(who.client, calls.refund(escrowAddr, id));
    expect((await balanceOf(who.client)) - before).toBe(usdc(600));

    view = (await source.getEscrow(id))!;
    expect(view.milestones.map((m) => m.status)).toEqual(["Approved", "Refunded", "Disputed"]);
    expect(view.locked).toBe(usdc(1000));
    expect(formatUsdc(view.locked)).toBe("1,000.00");

    const again = await publicClient.simulateContract({ account: who.client, ...calls.refund(escrowAddr, id) } as never).catch((e) => e);
    expect(mapError(again).errorName).toBe("NothingToRefund");

    // The arbiter can still settle the frozen milestone after the deadline.
    await exec(who.arbiter, calls.resolveDispute(escrowAddr, id, 2, 10_000));
    expect((await source.getEscrow(id))?.locked).toBe(BigInt(0));
  });
});

describe("conservation", () => {
  it("contract balance equals the sum of locked funds across every escrow", async () => {
    const count = (await publicClient.readContract({ address: escrowAddr, abi: escrowAbi, functionName: "escrowCount" })) as bigint;
    let locked = BigInt(0);
    for (let id = BigInt(1); id <= count; id++) locked += (await source.getEscrow(id))!.locked;
    expect(await balanceOf(escrowAddr)).toBe(locked);
  });
});
