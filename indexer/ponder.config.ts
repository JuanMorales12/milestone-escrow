import { createConfig } from "ponder";
import type { Address } from "viem";
import { MilestoneEscrowAbi } from "./abis/MilestoneEscrowAbi";

/**
 * Network selection is env-driven so the same code indexes anvil today and Base Sepolia after the
 * deploy, without touching this file:
 *
 *   PONDER_NETWORK=local         (default)  anvil, chain 31337
 *   PONDER_NETWORK=base-sepolia              Base Sepolia, chain 84532
 *
 *   ESCROW_ADDRESS      MilestoneEscrow address (required)
 *   ESCROW_START_BLOCK  block the contract was deployed in (recommended on live networks)
 *   PONDER_RPC_URL_<chainId>  RPC override (defaults: http://127.0.0.1:8545 / https://sepolia.base.org)
 */
const NETWORKS = {
  local: {
    id: 31337,
    rpc: process.env.PONDER_RPC_URL_31337 ?? "http://127.0.0.1:8545",
    pollingInterval: 500,
    // anvil is wiped between runs: cached RPC responses from a previous chain would be wrong.
    cacheRpcRequests: false,
  },
  "base-sepolia": {
    id: 84532,
    rpc: process.env.PONDER_RPC_URL_84532 ?? "https://sepolia.base.org",
    pollingInterval: 2_000,
    cacheRpcRequests: true,
  },
} as const;

type NetworkName = keyof typeof NETWORKS;

const networkName = (process.env.PONDER_NETWORK ?? "local") as NetworkName;
const network = NETWORKS[networkName];
if (!network) {
  throw new Error(`Unknown PONDER_NETWORK "${networkName}". Use one of: ${Object.keys(NETWORKS).join(", ")}.`);
}

const address = process.env.ESCROW_ADDRESS as Address | undefined;
if (!address || !/^0x[0-9a-fA-F]{40}$/.test(address)) {
  throw new Error(
    "ESCROW_ADDRESS is not set (or is not a 20-byte hex address). " +
      "Local: run `npm run local:seed` in ../web and copy the address from the output. " +
      "Base Sepolia: use the address printed by contracts/script/Deploy.s.sol.",
  );
}

const startBlock = Number(process.env.ESCROW_START_BLOCK ?? 0);
if (!Number.isInteger(startBlock) || startBlock < 0) {
  throw new Error("ESCROW_START_BLOCK must be a non-negative integer.");
}

/**
 * DATABASE_URL set -> Postgres (Supabase session pooler). Otherwise embedded PGlite;
 * PONDER_PGLITE_DIR=memory:// keeps it in RAM.
 *
 * Remote hosts use TLS. Supabase's pooler certificate is issued by Supabase's own CA, which Node does not
 * trust by default, so verification is relaxed there (the connection is still encrypted).
 * The pool is small on purpose: the free-tier session pooler only has ~15 server connections.
 */
function databaseConfig() {
  const url = process.env.DATABASE_URL;
  if (!url) return { kind: "pglite", directory: process.env.PONDER_PGLITE_DIR ?? ".ponder/pglite" } as const;
  const host = new URL(url).hostname;
  const isLocalHost = host === "localhost" || host === "127.0.0.1" || host === "::1";
  return {
    kind: "postgres",
    connectionString: url,
    poolConfig: {
      max: Number(process.env.PONDER_DB_POOL_MAX ?? 10),
      ssl: isLocalHost ? false : { rejectUnauthorized: false },
    },
  } as const;
}

const database = databaseConfig();

export default createConfig({
  database,
  chains: {
    [networkName]: network,
  },
  contracts: {
    MilestoneEscrow: {
      chain: networkName,
      abi: MilestoneEscrowAbi,
      address,
      startBlock,
    },
  },
});
