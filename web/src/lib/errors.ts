import { decodeErrorResult, formatUnits, isHex, type Hex } from "viem";
import { escrowAbi } from "@/lib/contracts/escrow-abi";
import { externalErrorsAbi } from "@/lib/contracts/tokens";
import { USDC_DECIMALS } from "@/lib/config";

export type ErrorKind =
  | "user_rejected"
  | "wrong_network"
  | "insufficient_usdc"
  | "insufficient_allowance"
  | "insufficient_gas"
  | "contract"
  | "network"
  | "unknown";

export interface MappedError {
  kind: ErrorKind;
  title: string;
  description: string;
  /** Custom error name when the revert could be decoded from the ABI. */
  errorName?: string;
  /** The UI shows a "Switch network" button when set. */
  needsNetworkSwitch?: boolean;
}

const allErrorsAbi = [...escrowAbi, ...externalErrorsAbi] as const;

type Chained = { name?: string; code?: number; message?: string; shortMessage?: string; cause?: unknown; walk?: unknown };

/** Flattens an error and all its `cause`s (viem errors also expose `walk`). */
function chainOf(error: unknown): Chained[] {
  const out: Chained[] = [];
  let current: unknown = error;
  for (let i = 0; i < 12 && current && typeof current === "object"; i++) {
    out.push(current as Chained);
    current = (current as Chained).cause;
  }
  return out;
}

function usdc(value: unknown): string {
  return typeof value === "bigint" ? `${formatUnits(value, USDC_DECIMALS)} USDC` : "the required amount";
}

/** Tries to find revert data (hex) anywhere in the error chain and decode it with the ABIs. */
function decodeRevert(chain: Chained[]): { errorName: string; args?: readonly unknown[] } | undefined {
  for (const link of chain) {
    const candidate = (link as { data?: unknown; raw?: unknown });
    // viem's ContractFunctionRevertedError already decoded it
    const data = candidate.data as { errorName?: string; args?: readonly unknown[] } | Hex | undefined;
    if (data && typeof data === "object" && typeof data.errorName === "string") {
      return { errorName: data.errorName, args: data.args };
    }
    for (const raw of [candidate.raw, candidate.data]) {
      if (typeof raw === "string" && isHex(raw) && raw.length >= 10) {
        try {
          const decoded = decodeErrorResult({ abi: allErrorsAbi, data: raw });
          return { errorName: decoded.errorName, args: decoded.args as readonly unknown[] | undefined };
        } catch {
          // not decodable with our ABIs, keep looking
        }
      }
    }
  }
  return undefined;
}

function contractMessage(name: string, args: readonly unknown[] = []): { title: string; description: string; kind: ErrorKind } {
  const t = (title: string, description: string, kind: ErrorKind = "contract") => ({ title, description, kind });
  switch (name) {
    case "ERC20InsufficientBalance":
      return t("Not enough USDC", `Your wallet holds ${usdc(args[1])} but ${usdc(args[2])} is needed.`, "insufficient_usdc");
    case "ERC20InsufficientAllowance":
      return t(
        "USDC allowance too low",
        `The escrow may only spend ${usdc(args[1])} of your USDC but needs ${usdc(args[2])}. Approve USDC first.`,
        "insufficient_allowance",
      );
    case "SafeERC20FailedOperation":
      return t("Token transfer failed", "The token rejected the transfer. Check your USDC balance and approval.");
    case "ReentrancyGuardReentrantCall":
      return t("Re-entrant call blocked", "The contract rejected a nested call.");
    case "ZeroAddress":
      return t("Missing address", "Freelancer, arbiter and token must be non-zero addresses.");
    case "SameParty":
      return t("Roles must be different", "Client, freelancer and arbiter must be three different addresses.");
    case "NoMilestones":
      return t("No milestones", "Add at least one milestone.");
    case "TooManyMilestones":
      return t("Too many milestones", `An escrow supports at most ${String(args[1] ?? 20)} milestones.`);
    case "ZeroAmount":
      return t("Milestone amount is zero", `Milestone ${Number(args[0] ?? 0) + 1} must be greater than 0.`);
    case "AmountTooLarge":
      return t("Milestone amount too large", `Milestone ${Number(args[0] ?? 0) + 1} exceeds the maximum.`);
    case "DeadlineNotInFuture":
      return t("Deadline must be in the future", "Pick a deadline later than the current block time.");
    case "EscrowNotFound":
      return t("Escrow not found", `There is no escrow with id ${String(args[0] ?? "?")}.`);
    case "MilestoneNotFound":
      return t("Milestone not found", `Escrow ${String(args[0] ?? "?")} has no milestone ${String(args[1] ?? "?")}.`);
    case "NotClient":
      return t("Only the client can do this", "Switch to the client wallet for this escrow.");
    case "NotFreelancer":
      return t("Only the freelancer can do this", "Switch to the freelancer wallet for this escrow.");
    case "NotArbiter":
      return t("Only the arbiter can do this", "Switch to the arbiter wallet for this escrow.");
    case "NotParty":
      return t("Only the client or freelancer can do this", "Disputes can only be opened by the two parties.");
    case "InvalidStatus":
      return t("Milestone is not in the right state", "Its status changed or doesn't allow this action. Refresh and try again.");
    case "DeadlinePassed":
      return t("The deadline has passed", "Deliveries and new disputes are closed after the deadline.");
    case "DeadlineNotPassed":
      return t("Deadline not reached yet", "A refund is only possible after the deadline has passed.");
    case "InvalidBps":
      return t("Invalid split", "The freelancer share must be between 0% and 100%.");
    case "NothingToRefund":
      return t("Nothing to refund", "Every milestone is already paid, disputed or refunded.");
    case "TransferAmountMismatch":
      return t("Token not supported", "The token did not deliver the exact amount (fee-on-transfer tokens are rejected).");
    default:
      return t("Transaction would fail", `The contract rejected the call (${name}).`);
  }
}

/** Turns anything thrown by wagmi/viem/wallets into text a user can act on. */
export function mapError(error: unknown): MappedError {
  const chain = chainOf(error);
  const names = chain.map((c) => c.name ?? "");
  const messages = chain.map((c) => `${c.shortMessage ?? ""} ${c.message ?? ""}`.toLowerCase()).join(" | ");
  const hasCode = (...codes: number[]) => chain.some((c) => typeof c.code === "number" && codes.includes(c.code));

  // 1. The user closed the wallet prompt.
  if (
    names.some((n) => n === "UserRejectedRequestError") ||
    hasCode(4001) ||
    /user rejected|user denied|rejected the request|request rejected|action_rejected/.test(messages)
  ) {
    return {
      kind: "user_rejected",
      title: "Request cancelled",
      description: "You rejected the request in your wallet. Nothing was sent.",
    };
  }

  // 2. Wrong network.
  if (
    names.some((n) => n === "ChainMismatchError" || n === "ConnectorChainMismatchError" || n === "SwitchChainError") ||
    /does not match the target chain|chain mismatch|wrong network|unrecognized chain/.test(messages)
  ) {
    return {
      kind: "wrong_network",
      title: "Wrong network",
      description: "Your wallet is connected to a different network. Switch network and try again.",
      needsNetworkSwitch: true,
    };
  }

  // 3. Contract revert (escrow custom errors + token errors).
  const revert = decodeRevert(chain);
  if (revert) {
    const m = contractMessage(revert.errorName, revert.args);
    return { ...m, errorName: revert.errorName };
  }

  // 4. Gas.
  if (/insufficient funds for gas|insufficient funds for transfer|exceeds the balance of the account/.test(messages)) {
    return {
      kind: "insufficient_gas",
      title: "Not enough ETH for gas",
      description: "Your wallet needs a little ETH on this network to pay for gas. On Base Sepolia, use a free faucet.",
    };
  }

  // 5. RPC / connectivity.
  if (/http request failed|failed to fetch|network request failed|timeout|timed out|fetch failed|econnrefused/.test(messages)) {
    return {
      kind: "network",
      title: "Can't reach the network",
      description: "The RPC endpoint did not respond. Check your connection or set NEXT_PUBLIC_RPC_URL.",
    };
  }

  const first = chain.find((c) => c.shortMessage || c.message);
  return {
    kind: "unknown",
    title: "Something went wrong",
    description: (first?.shortMessage ?? first?.message ?? "Unknown error").split("\n")[0].slice(0, 200),
  };
}
