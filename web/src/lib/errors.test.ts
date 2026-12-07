import { describe, expect, it } from "vitest";
import {
  ChainMismatchError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  UserRejectedRequestError,
  encodeErrorResult,
} from "viem";
import { foundry } from "viem/chains";
import { escrowAbi } from "@/lib/contracts/escrow-abi";
import { externalErrorsAbi } from "@/lib/contracts/tokens";
import { mapError } from "@/lib/errors";

const A = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as const;

/** What viem throws from simulateContract when the call reverts with `errorName`. */
function revert(errorName: string, args: readonly unknown[] = []) {
  const data = encodeErrorResult({ abi: [...escrowAbi, ...externalErrorsAbi] as never, errorName, args } as never);
  const cause = new ContractFunctionRevertedError({ abi: escrowAbi, data, functionName: "approveMilestone" });
  return new ContractFunctionExecutionError(cause, { abi: escrowAbi, functionName: "approveMilestone", args: [BigInt(1), BigInt(0)] });
}

describe("mapError: wallet and network", () => {
  it("maps a rejected wallet prompt", () => {
    const m = mapError(new UserRejectedRequestError(new Error("User rejected the request.")));
    expect(m.kind).toBe("user_rejected");
    expect(m.title).toBe("Request cancelled");
  });

  it("recognises EIP-1193 code 4001 and ethers-style rejections", () => {
    expect(mapError({ code: 4001, message: "nope" }).kind).toBe("user_rejected");
    expect(mapError({ message: "user rejected transaction", code: "ACTION_REJECTED" }).kind).toBe("user_rejected");
  });

  it("maps a chain mismatch and asks for a network switch", () => {
    const m = mapError(new ChainMismatchError({ chain: foundry, currentChainId: 1 }));
    expect(m.kind).toBe("wrong_network");
    expect(m.needsNetworkSwitch).toBe(true);
    expect(mapError({ name: "ConnectorChainMismatchError", message: "x" }).needsNetworkSwitch).toBe(true);
  });

  it("maps insufficient gas funds", () => {
    const m = mapError(new Error("insufficient funds for gas * price + value"));
    expect(m.kind).toBe("insufficient_gas");
  });

  it("maps connectivity problems", () => {
    expect(mapError(new Error("HTTP request failed.")).kind).toBe("network");
    expect(mapError(new TypeError("Failed to fetch")).kind).toBe("network");
  });

  it("falls back to the first line of an unknown error", () => {
    const m = mapError(new Error("boom\nstack line"));
    expect(m.kind).toBe("unknown");
    expect(m.description).toBe("boom");
  });

  it("handles non-error values", () => {
    expect(mapError(undefined).kind).toBe("unknown");
    expect(mapError("string").kind).toBe("unknown");
  });
});

describe("mapError: token errors decoded from revert data", () => {
  it("maps insufficient USDC with amounts", () => {
    const m = mapError(revert("ERC20InsufficientBalance", [A, BigInt(5_000_000), BigInt(12_500_000)]));
    expect(m.kind).toBe("insufficient_usdc");
    expect(m.errorName).toBe("ERC20InsufficientBalance");
    expect(m.description).toContain("5 USDC");
    expect(m.description).toContain("12.5 USDC");
  });

  it("maps insufficient allowance with amounts", () => {
    const m = mapError(revert("ERC20InsufficientAllowance", [A, BigInt(0), BigInt(3_000_000)]));
    expect(m.kind).toBe("insufficient_allowance");
    expect(m.description).toContain("3 USDC");
    expect(m.description).toMatch(/approve/i);
  });
});

describe("mapError: escrow custom errors decoded via the ABI", () => {
  const cases: Array<[string, readonly unknown[], RegExp]> = [
    ["NotClient", [A], /client/i],
    ["NotFreelancer", [A], /freelancer/i],
    ["NotArbiter", [A], /arbiter/i],
    ["NotParty", [A], /client or freelancer/i],
    ["InvalidStatus", [1], /right state/i],
    ["DeadlinePassed", [BigInt(1)], /deadline has passed/i],
    ["DeadlineNotPassed", [BigInt(1)], /after the deadline/i],
    ["DeadlineNotInFuture", [BigInt(1)], /future/i],
    ["InvalidBps", [10_001], /0% and 100%/],
    ["NothingToRefund", [], /nothing to refund/i],
    ["EscrowNotFound", [BigInt(42)], /42/],
    ["MilestoneNotFound", [BigInt(1), BigInt(9)], /milestone 9/i],
    ["ZeroAmount", [2], /Milestone 3/],
    ["TooManyMilestones", [BigInt(21), BigInt(20)], /at most 20/],
    ["SameParty", [], /three different/i],
    ["TransferAmountMismatch", [BigInt(1), BigInt(2)], /fee-on-transfer/i],
  ];

  it.each(cases)("%s", (name, args, text) => {
    const m = mapError(revert(name, args));
    expect(m.kind).toBe("contract");
    expect(m.errorName).toBe(name);
    expect(`${m.title} ${m.description}`).toMatch(text);
  });

  it("decodes raw revert data that has no decoded wrapper", () => {
    const data = encodeErrorResult({ abi: escrowAbi, errorName: "NothingToRefund" });
    const m = mapError({ name: "RawContractError", message: "reverted", data });
    expect(m.errorName).toBe("NothingToRefund");
  });

  it("does not misread unknown revert data as a known error", () => {
    const m = mapError({ message: "execution reverted", data: "0xdeadbeef" });
    expect(m.kind).toBe("unknown");
  });
});
