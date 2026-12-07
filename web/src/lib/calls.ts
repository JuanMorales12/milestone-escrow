import type { Address } from "viem";
import { escrowAbi } from "@/lib/contracts/escrow-abi";
import { mintableErc20Abi } from "@/lib/contracts/tokens";
import type { TxCall } from "@/hooks/use-tx";

/**
 * Every contract write the UI can issue, as plain data. The components, the e2e tests and any future
 * script all build calls here, so what the tests prove is exactly what the UI sends.
 */
export const calls = {
  approveUsdc: (token: Address, escrow: Address, amount: bigint): TxCall => ({
    address: token,
    abi: mintableErc20Abi,
    functionName: "approve",
    args: [escrow, amount],
  }),

  mintTestUsdc: (token: Address, to: Address, amount: bigint): TxCall => ({
    address: token,
    abi: mintableErc20Abi,
    functionName: "mint",
    args: [to, amount],
  }),

  createEscrow: (
    escrow: Address,
    p: { freelancer: Address; arbiter: Address; token: Address; amounts: readonly bigint[]; deadline: bigint; metadataURI: string },
  ): TxCall => ({
    address: escrow,
    abi: escrowAbi,
    functionName: "createEscrow",
    args: [p.freelancer, p.arbiter, p.token, p.amounts, p.deadline, p.metadataURI],
  }),

  submitMilestone: (escrow: Address, id: bigint, index: number, deliveryURI: string): TxCall => ({
    address: escrow,
    abi: escrowAbi,
    functionName: "submitMilestone",
    args: [id, BigInt(index), deliveryURI],
  }),

  approveMilestone: (escrow: Address, id: bigint, index: number): TxCall => ({
    address: escrow,
    abi: escrowAbi,
    functionName: "approveMilestone",
    args: [id, BigInt(index)],
  }),

  openDispute: (escrow: Address, id: bigint, index: number): TxCall => ({
    address: escrow,
    abi: escrowAbi,
    functionName: "openDispute",
    args: [id, BigInt(index)],
  }),

  resolveDispute: (escrow: Address, id: bigint, index: number, freelancerBps: number): TxCall => ({
    address: escrow,
    abi: escrowAbi,
    functionName: "resolveDispute",
    args: [id, BigInt(index), freelancerBps],
  }),

  refund: (escrow: Address, id: bigint): TxCall => ({
    address: escrow,
    abi: escrowAbi,
    functionName: "refund",
    args: [id],
  }),
};
