"use client";

import type { ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useNetwork } from "@/hooks/use-network";
import { chain, escrowAddress, networkLabel } from "@/lib/config";
import { NotDeployed } from "@/components/escrow/not-deployed";
import { toast } from "sonner";
import { mapError } from "@/lib/errors";

/** Shows the "not deployed" state, or a wrong-network banner with a switch button above the page. */
export function ChainGate({ children }: { children: ReactNode }) {
  const net = useNetwork();
  if (!escrowAddress) return <NotDeployed />;
  return (
    <div className="space-y-6">
      {net.isWrongNetwork && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <AlertTriangle className="size-4 shrink-0" />
          <p className="flex-1">
            Your wallet is on the wrong network. This app runs on <strong>{networkLabel}</strong> (chain {chain.id}).
          </p>
          <Button
            size="sm"
            disabled={net.isSwitching}
            onClick={() => net.switchNetwork().catch((e) => toast.error(mapError(e).title, { description: mapError(e).description }))}
          >
            {net.isSwitching ? "Switching…" : `Switch to ${networkLabel}`}
          </Button>
        </div>
      )}
      {children}
    </div>
  );
}

export function ConnectPrompt({ title = "Connect your wallet", body }: { title?: string; body: string }) {
  return (
    <div className="rounded-lg border border-dashed bg-card px-6 py-12 text-center">
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{body}</p>
    </div>
  );
}
