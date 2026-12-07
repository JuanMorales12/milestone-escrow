"use client";

import { useMemo, useSyncExternalStore } from "react";
import { useAccount, useBlock, usePublicClient, useReadContract } from "wagmi";
import { useQuery } from "@tanstack/react-query";
import type { PublicClient } from "viem";
import { chain, escrowAddress, indexerConfig, usdcAddress } from "@/lib/config";
import { createDataSource } from "@/lib/data/create-source";
import type { EscrowDataSource } from "@/lib/data/types";
import { mintableErc20Abi } from "@/lib/contracts/tokens";

/**
 * The single place where the data source is chosen: the Ponder/Supabase index (plus an RPC tail) when
 * NEXT_PUBLIC_SUPABASE_* is configured, plain RPC reads otherwise.
 */
export function useDataSource(): EscrowDataSource | undefined {
  const client = usePublicClient();
  return useMemo(
    () =>
      client && escrowAddress
        ? createDataSource({ client: client as PublicClient, escrow: escrowAddress, indexer: indexerConfig })
        : undefined,
    [client],
  );
}

export function useMyEscrows() {
  const { address } = useAccount();
  const source = useDataSource();
  return useQuery({
    queryKey: ["escrows", chain.id, address],
    queryFn: () => source!.listForAccount(address!),
    enabled: !!source && !!address,
    refetchInterval: 15_000,
  });
}

export function useEscrow(id: bigint | undefined) {
  const source = useDataSource();
  return useQuery({
    queryKey: ["escrow", chain.id, id?.toString()],
    queryFn: () => source!.getEscrow(id!),
    enabled: !!source && id !== undefined,
    refetchInterval: 10_000,
  });
}

export type DashboardScope = "all" | "mine";

export function useDashboard(scope: DashboardScope) {
  const { address } = useAccount();
  const source = useDataSource();
  const account = scope === "mine" ? address : undefined;
  const enabled = !!source && (scope === "all" || !!address);
  const key = [chain.id, scope, account];
  return {
    kind: source?.kind,
    stats: useQuery({
      queryKey: ["stats", ...key],
      queryFn: () => source!.getStats(account),
      enabled,
      refetchInterval: 15_000,
    }),
    escrows: useQuery({
      queryKey: ["dashboard-escrows", ...key],
      queryFn: () => (account ? source!.listForAccount(account) : source!.listRecent(20)),
      enabled,
      refetchInterval: 15_000,
    }),
    activity: useQuery({
      queryKey: ["recent-activity", ...key],
      queryFn: () => source!.getRecentActivity(30, account),
      enabled,
      refetchInterval: 15_000,
    }),
  };
}

export function useEscrowActivity(id: bigint | undefined) {
  const source = useDataSource();
  return useQuery({
    queryKey: ["activity", chain.id, id?.toString()],
    queryFn: () => source!.getActivity(id!),
    enabled: !!source && id !== undefined,
    refetchInterval: 15_000,
  });
}

const subscribeNever = () => () => {};
let browserNow: bigint | undefined;
const browserNowSeconds = () => (browserNow ??= BigInt(Math.floor(Date.now() / 1000)));
const serverNowSeconds = () => BigInt(0);

/** Chain time (latest block timestamp) is the source of truth for deadlines, not the browser clock. */
export function useChainTime(): bigint {
  const { data } = useBlock({ query: { refetchInterval: 6_000 } });
  // Until the first block arrives, fall back to the browser clock (0 during prerender).
  const fallback = useSyncExternalStore(subscribeNever, browserNowSeconds, serverNowSeconds);
  return data?.timestamp ?? fallback;
}

export function useUsdc() {
  const { address } = useAccount();
  const enabled = !!address;
  const balance = useReadContract({
    address: usdcAddress,
    abi: mintableErc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled, refetchInterval: 10_000 },
  });
  const allowance = useReadContract({
    address: usdcAddress,
    abi: mintableErc20Abi,
    functionName: "allowance",
    args: address && escrowAddress ? [address, escrowAddress] : undefined,
    query: { enabled: enabled && !!escrowAddress, refetchInterval: 10_000 },
  });
  return { balance: balance.data, allowance: allowance.data, refetch: () => Promise.all([balance.refetch(), allowance.refetch()]) };
}
