// Test helpers shared by the data-layer tests.
import type { ActivityItem, ActivityKind } from "@/lib/data/types";

export const CLIENT = "0x00000000000000000000000000000000000000c1" as const;
export const FREELANCER = "0x00000000000000000000000000000000000000f1" as const;
export const ARBITER = "0x00000000000000000000000000000000000000a1" as const;
export const TOKEN = "0x0000000000000000000000000000000000000001" as const;

let n = 0;
export function ev(kind: ActivityKind, escrowId: number, over: Partial<ActivityItem> = {}): ActivityItem {
  n += 1;
  return {
    kind,
    escrowId: BigInt(escrowId),
    blockNumber: BigInt(10 + n),
    logIndex: 0,
    txHash: `0x${n.toString(16).padStart(64, "0")}`,
    ...over,
  };
}
