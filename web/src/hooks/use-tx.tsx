"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import type { Abi, Address, Hash, TransactionReceipt } from "viem";
import { explorerTxUrl } from "@/lib/config";
import { mapError, type MappedError } from "@/lib/errors";

/**
 * One transaction at a time for the whole app. That is the double-submit guard: while `busy` is
 * true every action button is disabled.
 *
 * Phases:  simulating -> signing (wallet prompt) -> pending (tx hash known) -> confirmed | error
 */
export type TxPhase = "idle" | "simulating" | "signing" | "pending" | "confirmed" | "error";

export interface TxCall {
  address: Address;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
}

export interface TxRun {
  /** Human label, e.g. "Approve USDC". Used in toasts and the status panel. */
  label: string;
  call: TxCall;
  onConfirmed?: (receipt: TransactionReceipt) => void | Promise<void>;
}

export interface TxState {
  phase: TxPhase;
  label?: string;
  hash?: Hash;
  error?: MappedError;
  receipt?: TransactionReceipt;
}

interface TxContextValue extends TxState {
  busy: boolean;
  run: (tx: TxRun) => Promise<boolean>;
  reset: () => void;
}

const TxContext = createContext<TxContextValue | null>(null);

export function TxProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<TxState>({ phase: "idle" });
  const inFlight = useRef(false);
  const publicClient = usePublicClient();
  const { address } = useAccount();
  const { writeContractAsync } = useWriteContract();
  const queryClient = useQueryClient();

  const reset = useCallback(() => {
    if (!inFlight.current) setState({ phase: "idle" });
  }, []);

  const run = useCallback(
    async ({ label, call, onConfirmed }: TxRun): Promise<boolean> => {
      // Synchronous guard: protects against double clicks before React re-renders.
      if (inFlight.current || !publicClient || !address) return false;
      inFlight.current = true;
      const toastId = toast.loading(`${label}: preparing…`);
      try {
        setState({ phase: "simulating", label });
        // Simulate first so reverts are decoded before the wallet prompt even opens.
        const { request } = await publicClient.simulateContract({
          account: address,
          address: call.address,
          abi: call.abi,
          functionName: call.functionName,
          args: call.args,
        } as never);

        setState({ phase: "signing", label });
        toast.loading(`${label}: confirm in your wallet`, { id: toastId });
        const hash = await writeContractAsync(request as never);

        setState({ phase: "pending", label, hash });
        const url = explorerTxUrl(hash);
        toast.loading(`${label}: submitted, waiting for confirmation`, {
          id: toastId,
          action: url ? { label: "Basescan", onClick: () => window.open(url, "_blank", "noopener") } : undefined,
        });
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") throw new Error("Transaction reverted on-chain");

        setState({ phase: "confirmed", label, hash, receipt });
        toast.success(`${label}: confirmed`, {
          id: toastId,
          action: url ? { label: "Basescan", onClick: () => window.open(url, "_blank", "noopener") } : undefined,
        });
        await onConfirmed?.(receipt);
        await queryClient.invalidateQueries();
        return true;
      } catch (error) {
        const mapped = mapError(error);
        setState({ phase: "error", label, error: mapped });
        if (mapped.kind === "user_rejected") toast.info(mapped.title, { id: toastId, description: mapped.description });
        else toast.error(mapped.title, { id: toastId, description: mapped.description });
        return false;
      } finally {
        inFlight.current = false;
      }
    },
    [address, publicClient, queryClient, writeContractAsync],
  );

  const value = useMemo<TxContextValue>(
    () => ({
      ...state,
      busy: state.phase === "simulating" || state.phase === "signing" || state.phase === "pending",
      run,
      reset,
    }),
    [state, run, reset],
  );

  return <TxContext.Provider value={value}>{children}</TxContext.Provider>;
}

export function useTx(): TxContextValue {
  const ctx = useContext(TxContext);
  if (!ctx) throw new Error("useTx must be used inside <TxProvider>");
  return ctx;
}
