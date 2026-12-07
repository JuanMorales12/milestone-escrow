import { createConfig, http } from "wagmi";
import { coinbaseWallet, injected, walletConnect } from "wagmi/connectors";
import { chain, rpcUrl, walletConnectProjectId } from "@/lib/config";

/**
 * wagmi config. Connectors:
 *  - injected (MetaMask, Rabby, Brave, ...)
 *  - Coinbase Wallet (works without any key)
 *  - WalletConnect, only when NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID is set
 */
export function makeWagmiConfig() {
  return createConfig({
    chains: [chain],
    ssr: true,
    connectors: [
      injected(),
      coinbaseWallet({ appName: "MilestoneEscrow" }),
      ...(walletConnectProjectId ? [walletConnect({ projectId: walletConnectProjectId })] : []),
    ],
    transports: { [chain.id]: http(rpcUrl) } as Record<number, ReturnType<typeof http>>,
  });
}

declare module "wagmi" {
  interface Register {
    config: ReturnType<typeof makeWagmiConfig>;
  }
}
