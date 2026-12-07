"use client";

import { useAccount, useSwitchChain } from "wagmi";
import { chain, networkLabel } from "@/lib/config";

/** Connection + network state used to gate every write action. */
export function useNetwork() {
  const { address, isConnected, chainId, isReconnecting, isConnecting } = useAccount();
  const { switchChainAsync, isPending: isSwitching } = useSwitchChain();
  const isWrongNetwork = isConnected && chainId !== chain.id;

  return {
    address,
    isConnected,
    isConnecting: isConnecting || isReconnecting,
    isWrongNetwork,
    isSwitching,
    switchNetwork: () => switchChainAsync({ chainId: chain.id }),
    /** Why write actions are disabled (undefined = they can run). */
    blockReason: !isConnected ? "Connect your wallet" : isWrongNetwork ? `Switch to ${networkLabel}` : undefined,
  };
}
