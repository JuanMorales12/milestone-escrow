import { formatUnits, parseUnits } from "viem";
import { USDC_DECIMALS } from "@/lib/config";

const UINT128_MAX = (BigInt(1) << BigInt(128)) - BigInt(1);
export const BPS_DENOMINATOR = 10_000;

export type ParsedAmount =
  | { ok: true; value: bigint }
  | { ok: false; reason: "empty" | "invalid" | "too_many_decimals" | "zero" | "too_large" };

/**
 * Parses a human USDC amount ("1250", "1,250.50", ".5") into 6-decimal base units.
 * Rejects negatives, exponents, more than 6 decimals, zero and values above uint128.
 */
export function parseUsdcInput(input: string): ParsedAmount {
  const cleaned = input.trim().replace(/,/g, "");
  if (cleaned === "") return { ok: false, reason: "empty" };
  if (!/^\d*\.?\d*$/.test(cleaned) || cleaned === ".") return { ok: false, reason: "invalid" };

  const [, fraction = ""] = cleaned.split(".");
  if (fraction.length > USDC_DECIMALS) return { ok: false, reason: "too_many_decimals" };

  const value = parseUnits(cleaned.startsWith(".") ? `0${cleaned}` : cleaned, USDC_DECIMALS);
  if (value === BigInt(0)) return { ok: false, reason: "zero" };
  if (value > UINT128_MAX) return { ok: false, reason: "too_large" };
  return { ok: true, value };
}

export const amountErrorText: Record<Exclude<ParsedAmount, { ok: true }>["reason"], string> = {
  empty: "Enter an amount",
  invalid: "Use digits and an optional decimal point",
  too_many_decimals: "USDC has 6 decimals at most",
  zero: "Must be greater than 0",
  too_large: "Amount is too large",
};

/** 1234500000n -> "1,234.50" (always at least 2 decimals, trims the rest). */
export function formatUsdc(value: bigint, opts: { symbol?: boolean } = {}): string {
  const raw = formatUnits(value, USDC_DECIMALS);
  const [whole, frac = ""] = raw.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const trimmed = frac.replace(/0+$/, "").padEnd(2, "0");
  const text = `${grouped}.${trimmed}`;
  return opts.symbol ? `${text} USDC` : text;
}

export function sumAmounts(values: readonly bigint[]): bigint {
  return values.reduce((acc, v) => acc + v, BigInt(0));
}

/** Same arithmetic as MilestoneEscrow.resolveDispute: freelancer rounds down, dust to client. */
export function splitByBps(amount: bigint, freelancerBps: number): { freelancer: bigint; client: bigint } {
  if (!Number.isInteger(freelancerBps) || freelancerBps < 0 || freelancerBps > BPS_DENOMINATOR) {
    throw new RangeError("freelancerBps must be an integer between 0 and 10000");
  }
  const freelancer = (amount * BigInt(freelancerBps)) / BigInt(BPS_DENOMINATOR);
  return { freelancer, client: amount - freelancer };
}
