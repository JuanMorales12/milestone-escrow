import { type AbiEvent, type Address, type PublicClient } from "viem";
import { escrowAbi } from "@/lib/contracts/escrow-abi";
import { deployBlock, isLocal } from "@/lib/config";
import {
  STATUS_NAMES,
  type ActivityItem,
  type ActivityKind,
  type EscrowDataSource,
  type EscrowView,
  type MilestoneStatus,
  rolesOf,
} from "@/lib/data/types";

/** Public RPCs cap `eth_getLogs` ranges; stay well below the usual 10k limit. */
const LOG_CHUNK = BigInt(9_000);
/** When no deploy block is configured on a live network, only look at the recent past. */
const FALLBACK_LOOKBACK = BigInt(100_000);

const events = escrowAbi.filter((x): x is Extract<(typeof escrowAbi)[number], { type: "event" }> => x.type === "event");
const eventByName = Object.fromEntries(events.map((e) => [e.name, e])) as unknown as Record<ActivityKind, AbiEvent>;

async function startBlock(client: PublicClient, latest: bigint): Promise<bigint> {
  if (deployBlock > BigInt(0)) return deployBlock;
  if (isLocal) return BigInt(0);
  return latest > FALLBACK_LOOKBACK ? latest - FALLBACK_LOOKBACK : BigInt(0);
}

/** `getLogs` split into chunks so public RPC range limits are respected. */
async function getLogsChunked(
  client: PublicClient,
  address: Address,
  name: ActivityKind,
  args?: Record<string, unknown>,
) {
  // cacheTime 0: viem caches block numbers for ~4s, which would hide logs from the newest blocks.
  const latest = await client.getBlockNumber({ cacheTime: 0 });
  let from = await startBlock(client, latest);
  const ranges: Array<[bigint, bigint]> = [];
  while (from <= latest) {
    const to = from + LOG_CHUNK - BigInt(1) > latest ? latest : from + LOG_CHUNK - BigInt(1);
    ranges.push([from, to]);
    from = to + BigInt(1);
  }
  const pages = await Promise.all(
    ranges.map(([fromBlock, toBlock]) =>
      client.getLogs({ address, event: eventByName[name], args, fromBlock, toBlock } as never),
    ),
  );
  return pages.flat() as unknown as Array<{
    args: Record<string, unknown>;
    blockNumber: bigint;
    logIndex: number;
    transactionHash: `0x${string}`;
  }>;
}

export function createChainDataSource(client: PublicClient, escrow: Address): EscrowDataSource {
  async function getEscrow(id: bigint): Promise<EscrowView | null> {
    try {
      const [e, ms, submitted] = await Promise.all([
        client.readContract({ address: escrow, abi: escrowAbi, functionName: "getEscrow", args: [id] }),
        client.readContract({ address: escrow, abi: escrowAbi, functionName: "getMilestones", args: [id] }),
        getLogsChunked(client, escrow, "MilestoneSubmitted", { escrowId: id }),
      ]);
      const uriByIndex = new Map<number, string>();
      submitted
        .sort((a, b) => Number(a.blockNumber - b.blockNumber) || a.logIndex - b.logIndex)
        .forEach((l) => uriByIndex.set(Number(l.args.index), String(l.args.deliveryURI)));

      const milestones = ms.map((m, index) => ({
        index,
        amount: m.amount,
        status: STATUS_NAMES[m.status] as MilestoneStatus,
        deliveryURI: uriByIndex.get(index),
      }));
      return {
        id,
        client: e.client,
        freelancer: e.freelancer,
        arbiter: e.arbiter,
        token: e.token,
        deadline: BigInt(e.deadline),
        metadataURI: e.metadataURI,
        locked: e.locked,
        total: milestones.reduce((acc, m) => acc + m.amount, BigInt(0)),
        milestones,
      };
    } catch (error) {
      // `EscrowNotFound` is an expected outcome for a bad id; anything else is a real failure.
      if (String((error as { message?: string }).message).includes("EscrowNotFound")) return null;
      throw error;
    }
  }

  return {
    getEscrow,

    async listForAccount(account) {
      const created = await getLogsChunked(client, escrow, "EscrowCreated");
      const ids = created
        .filter((l) => rolesOf(l.args as { client: Address; freelancer: Address; arbiter: Address }, account).length > 0)
        .map((l) => l.args.escrowId as bigint)
        .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
      const views = await Promise.all(ids.map((id) => getEscrow(id)));
      return views.filter((v): v is EscrowView => v !== null);
    },

    async getActivity(id) {
      const names: ActivityKind[] = [
        "EscrowCreated",
        "MilestoneSubmitted",
        "MilestoneApproved",
        "DisputeOpened",
        "DisputeResolved",
        "MilestoneRefunded",
        "EscrowRefunded",
      ];
      const perEvent = await Promise.all(
        names.map(async (kind) => ({ kind, logs: await getLogsChunked(client, escrow, kind, { escrowId: id }) })),
      );
      const items: ActivityItem[] = perEvent.flatMap(({ kind, logs }) =>
        logs.map((l) => ({
          kind,
          escrowId: id,
          milestoneIndex: l.args.index === undefined ? undefined : Number(l.args.index),
          actor: (l.args.client ?? l.args.freelancer ?? l.args.openedBy ?? l.args.arbiter) as Address | undefined,
          amount: (l.args.amount ?? l.args.totalAmount ?? l.args.totalRefunded) as bigint | undefined,
          detail: (l.args.deliveryURI ?? undefined) as string | undefined,
          blockNumber: l.blockNumber,
          logIndex: l.logIndex,
          txHash: l.transactionHash,
        })),
      );
      items.sort((a, b) => Number(a.blockNumber - b.blockNumber) || a.logIndex - b.logIndex);

      const blocks = [...new Set(items.map((i) => i.blockNumber))];
      const stamps = new Map<bigint, bigint>();
      await Promise.all(
        blocks.map(async (blockNumber) => {
          const block = await client.getBlock({ blockNumber });
          stamps.set(blockNumber, block.timestamp);
        }),
      );
      return items.map((i) => ({ ...i, timestamp: stamps.get(i.blockNumber) }));
    },
  };
}
