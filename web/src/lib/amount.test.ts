import { describe, expect, it } from "vitest";
import { formatUsdc, parseUsdcInput, splitByBps, sumAmounts } from "@/lib/amount";

describe("parseUsdcInput", () => {
  it.each([
    ["1", BigInt(1_000_000)],
    ["1000", BigInt(1_000_000_000)],
    ["0.5", BigInt(500_000)],
    [".5", BigInt(500_000)],
    ["1.", BigInt(1_000_000)],
    ["1,250.50", BigInt(1_250_500_000)],
    ["  12.345678  ", BigInt(12_345_678)],
    ["0.000001", BigInt(1)],
    ["007", BigInt(7_000_000)],
  ])("parses %j", (input, expected) => {
    expect(parseUsdcInput(input)).toEqual({ ok: true, value: expected });
  });

  it.each([
    ["", "empty"],
    ["   ", "empty"],
    [".", "invalid"],
    ["abc", "invalid"],
    ["-5", "invalid"],
    ["1e6", "invalid"],
    ["1.2.3", "invalid"],
    ["0x10", "invalid"],
    ["1.1234567", "too_many_decimals"],
    ["0", "zero"],
    ["0.000000", "zero"],
    ["340282366920938463463374607431768211456", "too_large"],
  ])("rejects %j as %s", (input, reason) => {
    expect(parseUsdcInput(input)).toEqual({ ok: false, reason });
  });

  it("accepts the largest uint128 amount in base units", () => {
    const max = "340282366920938463463374607431768.211455"; // (2^128 - 1) / 1e6
    expect(parseUsdcInput(max)).toEqual({ ok: true, value: (BigInt(1) << BigInt(128)) - BigInt(1) });
  });
});

describe("formatUsdc", () => {
  it("formats with grouping and at least two decimals", () => {
    expect(formatUsdc(BigInt(0))).toBe("0.00");
    expect(formatUsdc(BigInt(1_000_000))).toBe("1.00");
    expect(formatUsdc(BigInt(1_234_500_000))).toBe("1,234.50");
    expect(formatUsdc(BigInt(1))).toBe("0.000001");
    expect(formatUsdc(BigInt(1_000_000_000_000))).toBe("1,000,000.00");
  });

  it("can append the symbol", () => {
    expect(formatUsdc(BigInt(2_500_000), { symbol: true })).toBe("2.50 USDC");
  });

  it("round-trips with parseUsdcInput", () => {
    for (const v of [BigInt(1), BigInt(999_999), BigInt(1_000_001), BigInt(123_456_789_012)]) {
      const parsed = parseUsdcInput(formatUsdc(v));
      expect(parsed).toEqual({ ok: true, value: v });
    }
  });
});

describe("sumAmounts and splitByBps", () => {
  it("sums bigints", () => {
    expect(sumAmounts([])).toBe(BigInt(0));
    expect(sumAmounts([BigInt(1), BigInt(2), BigInt(3)])).toBe(BigInt(6));
  });

  it("splits like the contract (freelancer rounds down, dust to client)", () => {
    expect(splitByBps(BigInt(1_000), 0)).toEqual({ freelancer: BigInt(0), client: BigInt(1_000) });
    expect(splitByBps(BigInt(1_000), 5_000)).toEqual({ freelancer: BigInt(500), client: BigInt(500) });
    expect(splitByBps(BigInt(1_000), 10_000)).toEqual({ freelancer: BigInt(1_000), client: BigInt(0) });
    expect(splitByBps(BigInt(3), 5_000)).toEqual({ freelancer: BigInt(1), client: BigInt(2) });
  });

  it("never creates or loses funds", () => {
    for (const amount of [BigInt(1), BigInt(7), BigInt(1_000_003)]) {
      for (const bps of [0, 1, 3_333, 5_000, 9_999, 10_000]) {
        const s = splitByBps(amount, bps);
        expect(s.freelancer + s.client).toBe(amount);
      }
    }
  });

  it("rejects out-of-range basis points", () => {
    expect(() => splitByBps(BigInt(1), -1)).toThrow(RangeError);
    expect(() => splitByBps(BigInt(1), 10_001)).toThrow(RangeError);
    expect(() => splitByBps(BigInt(1), 1.5)).toThrow(RangeError);
  });
});
