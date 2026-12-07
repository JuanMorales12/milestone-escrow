import { parseEventLogs, type AbiEvent, type Address, type PublicClient } from "viem";
import { escrowAbi } from "@/lib/contracts/escrow-abi";
import { deployBlock, isLocal } from "@/lib/config";
import {
  STATUS_NAMES,
  mergeActivity,
  rolesOf,
  statsFromEvents,
  type ActivityItem,
  type ActivityKind,
  type EscrowDataSource,
  type EscrowView,
  type MilestoneStatus,
} from "@/lib/data/types";

/** Public RPCs cap `eth_getLogs` ranges; stay well below the usual 10k limit. */
const LOG_CHUNK = BigInt(9_000);
/** When no deploy block is configured on a live network, only look at the recent past. */
const FALLBACK_LOOKBACK = BigInt(100_000);

const ACTIVITY_KINDS: ActivityKind[] = [
  "EscrowCreated",
  "MilestoneSubmitted",
  "MilestoneApproved",
  "DisputeOpened",
  "DisputeResolved",
  "MilestoneRefunded",
  "EscrowRefunded",
];

const events = escrowAbi.filter((x): x is Extract<(typeof escrowAbi)[number], { type: "event" }> => x.type === "event");
const eventByName = Object.fromEntries(events.map((e) => [e.name, e])) as unknown as Record<ActivityKind, AbiEvent>;

async function startBlock(latest: bigint): Promise<bigint> {
  if (deployBlock > BigInt(0)) return deployBlock;
  if (isLocal) return BigInt(0);
  return latest > FALLBACK_LOOKBACK ? latest - FALLBACK_LOOKBACK : BigInt(0);
}

function chunks(from: bigint, to: bigint): Array<[bigint, bigint]> {
  const ranges: Array<[bigint, bigint]> = [];
  while (from <= to) {
    const end = from + LOG_CHUNK - BigInt(1) > to ? to : from + LOG_CHUNK - BigInt(1);
    ranges.push([from, end]);
    from = end + BigInt(1);
  }
  return ranges;
}

type RawLog = {
  args: Record<string, unknown>;
  blockNumber: bigint;
  logIndex: number;
  transactionHash: `0x${string}`;
};

/** Maps a decoded log to the shared `ActivityItem` shape (same meaning as the indexer's rows). */
export function toActivity(kind: ActivityKind, l: RawLog): ActivityItem {
  const a = l.args;
  const base = {
    kind,
    escrowId: a.escrowId as bigint,
    milestoneIndex: a.index === undefined ? undefined : Number(a.index),
    blockNumber: l.blockNumber,
    logIndex: l.logIndex,
    txHash: l.transactionHash,
  };
  switch (kind) {
    case "EscrowCreated":
      return { ...base, actor: a.client as Address, amount: a.totalAmount as bigint };
    case "MilestoneSubmitted":
      return { ...base, actor: a.freelancer as Address, detail: a.deliveryURI as string };
    case "MilestoneApproved":
      return { ...base, actor: a.freelancer as Address, amount: a.amount as bigint };
    case "DisputeOpened":
      return { ...base, actor: a.openedBy as Address };
    case "DisputeResolved":
      return {
        ...base,
        actor: a.arbiter as Address,
        amount: a.freelancerAmount as bigint,
        counterAmount: a.clientAmount as bigint,
        detail: String(a.freelancerBps),
      };
    case "MilestoneRefunded":
      return { ...base, amount: a.amount as bigint };
    case "EscrowRefunded":
      return { ...base, actor: a.client as Address, amount: a.totalRefunded as bigint };
  }
}

/** The RPC source additionally exposes the primitives the hybrid (indexer + RPC tail) source reuses. */
export interface ChainDataSource extends EscrowDataSource {
  readonly kind: "rpc";
  getHead(): Promise<bigint>;
  /** Decoded events from `fromBlock` (inclusive) to the chain head, newest data included. */
  getEventsSince(fromBlock: bigint, escrowId?: bigint): Promise<ActivityItem[]>;
  /** `deliveryUris` skips the MilestoneSubmitted log scan when the caller already knows them. */
  getEscrow(id: bigint, deliveryUris?: ReadonlyMap<number, string>): Promise<EscrowView | null>;
  escrowCount(): Promise<bigint>;
}

export function createChainDataSource(client: PublicClient, escrow: Address): ChainDataSource {
  // cacheTime 0: viem caches block numbers for ~4s, which would hide logs from the newest blocks.
  const getHead = () => client.getBlockNumber({ cacheTime: 0 });

  async function getLogsChunked(name: ActivityKind, args?: Record<string, unknown>) {
    const latest = await getHead();
    const ranges = chunks(await startBlock(latest), latest);
    const pages = await Promise.all(
      ranges.map(([fromBlock, toBlock]) =>
        client.getLogs({ address: escrow, event: eventByName[name], args, fromBlock, toBlock } as never),
      ),
    );
    return pages.flat() as unknown as RawLog[];
  }

  async function withTimestamps(items: ActivityItem[]): Promise<ActivityItem[]> {
    const blocks = [...new Set(items.map((i) => i.blockNumber))];
    const stamps = new Map<bigint, bigint>();
    await Promise.all(
      blocks.map(async (blockNumber) => {
        const block = await client.getBlock({ blockNumber });
        stamps.set(blockNumber, block.timestamp);
      }),
    );
    return items.map((i) => ({ ...i, timestamp: stamps.get(i.blockNumber) }));
  }

  async function getEventsSince(fromBlock: bigint, escrowId?: bigint): Promise<ActivityItem[]> {
    const head = await getHead();
    if (fromBlock > head) return [];
    const pages = await Promise.all(
      chunks(fromBlock, head).map(([from, to]) => client.getLogs({ address: escrow, fromBlock: from, toBlock: to })),
    );
    const decoded = parseEventLogs({ abi: escrowAbi, logs: pages.flat() });
    const items = decoded
      .filter((l) => escrowId === undefined || (l.args as { escrowId?: bigint }).escrowId === escrowId)
      .map((l) => toActivity(l.eventName as ActivityKind, l as unknown as RawLog));
    return withTimestamps(mergeActivity(items));
  }

  async function allActivity(): Promise<ActivityItem[]> {
    const head = await getHead();
    return getEventsSince(await startBlock(head));
  }

  async function getEscrow(id: bigint, deliveryUris?: ReadonlyMap<number, string>): Promise<EscrowView | null> {
    try {
      const [e, ms, submitted] = await Promise.all([
        client.readContract({ address: escrow, abi: escrowAbi, functionName: "getEscrow", args: [id] }),
        client.readContract({ address: escrow, abi: escrowAbi, functionName: "getMilestones", args: [id] }),
        deliveryUris ? Promise.resolve([] as RawLog[]) : getLogsChunked("MilestoneSubmitted", { escrowId: id }),
      ]);
      const uriByIndex = new Map<number, string>(deliveryUris ?? []);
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

  const byIdDesc = (a: EscrowView, b: EscrowView) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

  const source: ChainDataSource = {
    kind: "rpc",
    getHead,
    getEventsSince,
    getEscrow,
    escrowCount: () => client.readContract({ address: escrow, abi: escrowAbi, functionName: "escrowCount" }),

    async listForAccount(account) {
      const created = await getLogsChunked("EscrowCreated");
      const ids = created
        .filter((l) => rolesOf(l.args as { client: Address; freelancer: Address; arbiter: Address }, account).length > 0)
        .map((l) => l.args.escrowId as bigint)
        .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
      const views = await Promise.all(ids.map((id) => getEscrow(id)));
      return views.filter((v): v is EscrowView => v !== null);
    },

    async listRecent(limit) {
      const count = await source.escrowCount();
      const ids: bigint[] = [];
      for (let id = count; id >= BigInt(1) && ids.length < limit; id -= BigInt(1)) ids.push(id);
      const views = await Promise.all(ids.map((id) => getEscrow(id)));
      return views.filter((v): v is EscrowView => v !== null).sort(byIdDesc);
    },

    async getActivity(id) {
      const perEvent = await Promise.all(
        ACTIVITY_KINDS.map(async (kind) => ({ kind, logs: await getLogsChunked(kind, { escrowId: id }) })),
      );
      const items = mergeActivity(perEvent.flatMap(({ kind, logs }) => logs.map((l) => toActivity(kind, l))));
      return withTimestamps(items);
    },

    async getStats(account) {
      const all = await allActivity();
      return { ...statsFromEvents(await scoped(all, account)), source: "rpc" };
    },

    async getRecentActivity(limit, account) {
      const all = await allActivity();
      return (await scoped(all, account)).slice(-limit).reverse();
    },
  };

  /** Restricts an event history to the escrows `account` takes part in. */
  async function scoped(all: ActivityItem[], account?: Address): Promise<ActivityItem[]> {
    if (!account) return all;
    const mine = new Set((await source.listForAccount(account)).map((e) => e.id));
    return all.filter((i) => mine.has(i.escrowId));
  }

  return source;
}

