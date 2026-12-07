"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ActivityTimeline } from "@/components/escrow/activity";
import { AddressChip } from "@/components/escrow/address-chip";
import { MilestoneCard } from "@/components/escrow/milestone-card";
import { RoleBadge } from "@/components/escrow/status-badge";
import { TxPanel } from "@/components/escrow/tx-panel";
import { ChainGate } from "@/components/escrow/wallet-gate";
import { useChainTime, useEscrow, useEscrowActivity } from "@/hooks/use-escrow-data";
import { useNetwork } from "@/hooks/use-network";
import { useTx } from "@/hooks/use-tx";
import { formatUsdc } from "@/lib/amount";
import { escrowAddress } from "@/lib/config";
import { calls } from "@/lib/calls";
import { formatDate, formatDuration } from "@/lib/format";
import { escrowProgress, refundState } from "@/lib/permissions";
import { rolesOf } from "@/lib/data/types";

export function EscrowDetail({ rawId }: { rawId: string }) {
  const id = /^\d+$/.test(rawId) ? BigInt(rawId) : undefined;
  const net = useNetwork();
  const tx = useTx();
  const escrow = useEscrow(id);
  const activity = useEscrowActivity(id);
  const now = useChainTime();

  const data = escrow.data;
  const roles = useMemo(() => (data ? rolesOf(data, net.address) : []), [data, net.address]);
  const refund = data ? refundState(data, roles, now) : undefined;
  const progress = data ? escrowProgress(data) : undefined;

  return (
    <ChainGate>
      <Link href="/" className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> My escrows
      </Link>

      {id === undefined || (escrow.isSuccess && data === null) ? (
        <div className="rounded-lg border border-dashed bg-card px-6 py-12 text-center">
          <h1 className="text-lg font-semibold">Escrow not found</h1>
          <p className="mt-1 text-sm text-muted-foreground">There is no escrow with id “{rawId}” on this network.</p>
        </div>
      ) : escrow.isError ? (
        <div className="rounded-lg border border-destructive/40 bg-card p-6 text-sm" role="alert">
          <p className="font-medium text-destructive">Couldn’t load this escrow</p>
          <p className="mt-1 text-muted-foreground">Check the network connection or RPC URL, then retry.</p>
          <Button className="mt-3" variant="outline" size="sm" onClick={() => escrow.refetch()}>Retry</Button>
        </div>
      ) : !data || !progress || !refund ? (
        <div className="space-y-4" aria-busy="true">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
          <div className="space-y-6">
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-2xl font-semibold">Escrow #{data.id.toString()}</h1>
                {roles.map((r) => <RoleBadge key={r} role={r} />)}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {now > data.deadline
                  ? `Deadline passed on ${formatDate(data.deadline)}`
                  : `Deadline ${formatDate(data.deadline)} · ${formatDuration(Number(data.deadline - now))} left`}
              </p>
            </div>

            <Card>
              <CardContent className="space-y-3 pt-4">
                <div className="flex items-end justify-between">
                  <div>
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">Paid out</p>
                    <p className="text-xl font-semibold tabular">{formatUsdc(progress.paid)} <span className="text-sm font-normal text-muted-foreground">of {formatUsdc(data.total, { symbol: true })}</span></p>
                  </div>
                  <p className="text-sm text-muted-foreground tabular">Locked: {formatUsdc(data.locked, { symbol: true })}</p>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-valuenow={progress.pct} aria-valuemin={0} aria-valuemax={100} aria-label="Share of the budget paid out">
                  <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${progress.pct}%` }} />
                </div>
              </CardContent>
            </Card>

            <section aria-labelledby="ms">
              <h2 id="ms" className="mb-3 text-base font-semibold">Milestones</h2>
              <ul className="space-y-3">
                {data.milestones.map((m) => (
                  <MilestoneCard key={m.index} escrow={data} milestone={m} roles={roles} now={now} blockReason={net.blockReason} />
                ))}
              </ul>
              {net.blockReason && roles.length > 0 && (
                <p className="mt-3 text-xs text-muted-foreground">{net.blockReason} to act on this escrow.</p>
              )}
            </section>

            {refund.visible && (
              <Card>
                <CardHeader><CardTitle>Refund</CardTitle></CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <p className="text-muted-foreground">
                    After the deadline you can take back everything not yet paid and not in dispute:{" "}
                    <strong className="text-foreground tabular">{formatUsdc(refund.refundable, { symbol: true })}</strong>.
                  </p>
                  <Button
                    variant="outline"
                    disabled={!refund.enabled || tx.busy || !!net.blockReason}
                    onClick={() => tx.run({ label: "Refund unreleased funds", call: calls.refund(escrowAddress!, data.id) })}
                  >
                    Refund {formatUsdc(refund.refundable)} USDC
                  </Button>
                  {!refund.enabled && refund.reason && <p className="text-xs text-muted-foreground">{refund.reason}</p>}
                </CardContent>
              </Card>
            )}
          </div>

          <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <TxPanel />
            <Card>
              <CardHeader><CardTitle>Parties</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-sm">
                <div className="flex items-center justify-between gap-2"><span className="text-muted-foreground">Client</span><AddressChip address={data.client} /></div>
                <div className="flex items-center justify-between gap-2"><span className="text-muted-foreground">Freelancer</span><AddressChip address={data.freelancer} /></div>
                <div className="flex items-center justify-between gap-2"><span className="text-muted-foreground">Arbiter</span><AddressChip address={data.arbiter} /></div>
                {data.metadataURI && (
                  <div className="flex items-start justify-between gap-2 pt-1">
                    <span className="text-muted-foreground">Agreement</span>
                    <span className="max-w-[22ch] truncate text-right text-xs" title={data.metadataURI}>{data.metadataURI}</span>
                  </div>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Activity</CardTitle></CardHeader>
              <CardContent>
                {activity.isLoading ? <Skeleton className="h-16 w-full" /> : <ActivityTimeline items={activity.data ?? []} />}
              </CardContent>
            </Card>
          </aside>
        </div>
      )}
    </ChainGate>
  );
}
