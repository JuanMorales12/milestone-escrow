import { baseSepolia, foundry } from "viem/chains";
import type { Address } from "viem";

/**
 * Runtime configuration, all driven by NEXT_PUBLIC_* variables (see .env.example).
 * - NEXT_PUBLIC_NETWORK=base-sepolia (default) | local (anvil, chain 31337)
 */
export type NetworkName = "base-sepolia" | "local";

export const BASE_SEPOLIA_USDC: Address = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
export const BASE_SEPOLIA_PUBLIC_RPC = "https://sepolia.base.org";
export const LOCAL_RPC = "http://127.0.0.1:8545";

function isAddress(value: string | undefined): value is Address {
  return !!value && /^0x[0-9a-fA-F]{40}$/.test(value);
}

const network: NetworkName =
  process.env.NEXT_PUBLIC_NETWORK === "local" ? "local" : "base-sepolia";

export const chain = network === "local" ? foundry : baseSepolia;

export const rpcUrl: string =
  process.env.NEXT_PUBLIC_RPC_URL?.trim() ||
  (network === "local" ? LOCAL_RPC : BASE_SEPOLIA_PUBLIC_RPC);

/** Empty until the contract is deployed. The UI shows a "not deployed yet" state when undefined. */
export const escrowAddress: Address | undefined = isAddress(process.env.NEXT_PUBLIC_ESCROW_ADDRESS)
  ? process.env.NEXT_PUBLIC_ESCROW_ADDRESS
  : undefined;

export const usdcAddress: Address = isAddress(process.env.NEXT_PUBLIC_USDC_ADDRESS)
  ? process.env.NEXT_PUBLIC_USDC_ADDRESS
  : BASE_SEPOLIA_USDC;

/** First block to scan for events (the deployment block). Keeps getLogs ranges small. */
export const deployBlock: bigint = BigInt(process.env.NEXT_PUBLIC_ESCROW_DEPLOY_BLOCK || "0");

/** The local MockUSDC has a public `mint`, so the UI can offer a "get test USDC" button. */
export const usdcMintable = network === "local";

/** Optional: WalletConnect needs a (free) project id from https://cloud.reown.com. */
export const walletConnectProjectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim() || "";

/**
 * Optional read-only index (Ponder -> Supabase). When both variables are set the UI reads history, lists
 * and totals from it; otherwise it falls back to plain RPC reads.
 *  - NEXT_PUBLIC_SUPABASE_URL       https://<project-ref>.supabase.co
 *  - NEXT_PUBLIC_SUPABASE_ANON_KEY  publishable (or legacy anon) key: public by design, read-only via RLS
 *  - NEXT_PUBLIC_INDEXER_SCHEMA     PostgREST schema, default api_base_sepolia / api_local
 */
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

export const indexerConfig: { url: string; anonKey: string; schema: string } | undefined =
  supabaseUrl && supabaseKey && escrowAddress
    ? {
        url: supabaseUrl,
        anonKey: supabaseKey,
        schema:
          process.env.NEXT_PUBLIC_INDEXER_SCHEMA?.trim() ||
          (network === "local" ? "api_local" : "api_base_sepolia"),
      }
    : undefined;

export const isLocal = network === "local";
export const networkLabel = isLocal ? "Local anvil" : "Base Sepolia";
export const USDC_DECIMALS = 6;
/** Mirrors MilestoneEscrow.MAX_MILESTONES. */
export const MAX_MILESTONES = 20;

export function explorerTxUrl(hash: string): string | undefined {
  const base = chain.blockExplorers?.default.url;
  return base && !isLocal ? `${base}/tx/${hash}` : undefined;
}

export function explorerAddressUrl(address: string): string | undefined {
  const base = chain.blockExplorers?.default.url;
  return base && !isLocal ? `${base}/address/${address}` : undefined;
}
