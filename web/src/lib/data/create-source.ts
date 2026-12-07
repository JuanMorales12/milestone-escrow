import type { Address, PublicClient } from "viem";
import { createChainDataSource } from "@/lib/data/chain-source";
import { createHybridDataSource } from "@/lib/data/hybrid-source";
import { createIndexerClient, type IndexerConfig } from "@/lib/data/indexer-client";
import type { EscrowDataSource } from "@/lib/data/types";

export interface CreateSourceOptions {
  client: PublicClient;
  escrow: Address;
  /** When undefined, the index is not configured and everything is read over RPC. */
  indexer?: IndexerConfig;
  fetchImpl?: typeof fetch;
}

/** Chooses the data source: Ponder/Supabase index (with an RPC tail) if configured, plain RPC otherwise. */
export function createDataSource({ client, escrow, indexer, fetchImpl }: CreateSourceOptions): EscrowDataSource {
  const chain = createChainDataSource(client, escrow);
  if (!indexer) return chain;
  let warned = false;
  return createHybridDataSource(createIndexerClient(indexer, fetchImpl), chain, (error) => {
    if (warned) return;
    warned = true;
    console.warn("[escrow] Indexer unavailable, falling back to RPC reads:", error);
  });
}
