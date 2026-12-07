"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { RoleBadge } from "@/components/escrow/status-badge";
import { ChainGate, ConnectPrompt } from "@/components/escrow/wallet-gate";
import { useChainTime, useMyEscrows } from "@/hooks/use-escrow-data";
import { useNetwork } from "@/hooks/use-network";
import { formatUsdc } from "@/lib/amount";
import { formatDate } from "@/lib/format";
import { escrowProgress } from "@/lib/permissions";
import { rolesOf, type EscrowView } from "@/lib/data/types";
import { cn } from "@/lib/utils";

function summary(e: EscrowView, now: bigint): { text: string; tone: string } {
  const has = (s: string) => e.milestones.some((m) => m.status === s);
  if (has("Disputed")) return { text: "Dispute open", tone: "text-amber-800" };
  if (e.locked === BigInt(0)) return { text: "Completed", tone: "text-emerald-700" };
  if (now > e.deadline) return { text: "Past deadline", tone: "text-muted-foreground" };
  if (has("Submitted")) return { text: "Waiting for approval", tone: "text-primary" };
  return { text: "In progress", tone: "text-muted-foreground" };
}

export function EscrowList() {
  const net = useNetwork();
  const list = useMyEscrows();
  const now = useChainTime();

  return (
    <ChainGate>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">My escrows</h1>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">
            Pay for freelance work in USDC, milestone by milestone. Funds stay locked in the contract until you approve each delivery.
          </p>
        </div>
        <Link href="/create" className={cn(buttonVariants({ size: "lg" }))}>
          <Plus data-icon="inline-start" /> New escrow
        </Link>
      </div>

      {!net.isConnected ? (
        <ConnectPrompt body="Connect your wallet to see the escrows where you are the client, freelancer or arbiter." />
      ) : list.isLoading ? (
        <div className="space-y-3" aria-busy="true">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-20 w-full" />)}
        </div>
      ) : list.isError ? (
        <div className="rounded-lg border border-destructive/40 bg-card p-6 text-sm" role="alert">
          <p className="font-medium text-destructive">Couldn’t load your escrows</p>
          <p className="mt-1 text-muted-foreground">The RPC may be rate limiting. Try again in a moment.</p>
          <Button className="mt-3" variant="outline" size="sm" onClick={() => list.refetch()}>Retry</Button>
        </div>
      ) : !list.data || list.data.length === 0 ? (
        <div className="rounded-lg border border-dashed bg-card px-6 py-12 text-center">
          <h2 className="text-base font-semibold">No escrows yet</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">Create one to lock a budget, or ask a client to include your address.</p>
          <Link href="/create" className={cn(buttonVariants({ variant: "outline" }), "mt-4")}>Create your first escrow</Link>
        </div>
      ) : (
        <ul className="space-y-3" data-testid="escrow-list">
          {list.data.map((e) => {
            const roles = rolesOf(e, net.address);
            const p = escrowProgress(e);
            const s = summary(e, now);
            return (
              <li key={e.id.toString()}>
                <Link href={`/escrow/${e.id}`} className="block rounded-lg border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-accent/30">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="font-semibold">Escrow #{e.id.toString()}</span>
                      {roles.map((r) => <RoleBadge key={r} role={r} />)}
                    </div>
                    <span className={cn("text-sm font-medium", s.tone)}>{s.text}</span>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
                    <span className="tabular font-medium">{formatUsdc(e.total, { symbol: true })}</span>
                    <span className="text-muted-foreground">{p.done} of {e.milestones.length} milestones closed</span>
                    <span className="text-muted-foreground">Deadline {formatDate(e.deadline)}</span>
                  </div>
                  <div className="mt-3 h-1 overflow-hidden rounded-full bg-secondary">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${p.pct}%` }} />
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </ChainGate>
  );
}
