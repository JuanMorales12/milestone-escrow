"use client";

import { useState } from "react";
import Link from "next/link";
import { Database, Radio } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { describe } from "@/components/escrow/activity";
import { ChainGate, ConnectPrompt } from "@/components/escrow/wallet-gate";
import { useDashboard, type DashboardScope } from "@/hooks/use-escrow-data";
import { useNetwork } from "@/hooks/use-network";
import { formatUsdc } from "@/lib/amount";
import { formatDate } from "@/lib/format";
import { explorerTxUrl } from "@/lib/config";
import type { ActivityItem, DashboardStats, EscrowView } from "@/lib/data/types";
import { cn } from "@/lib/utils";

function Stat({ label, value, hint, testId }: { label: string; value: string; hint?: string; testId: string }) {
  return (
    <div className="rounded-lg border bg-card p-4" data-testid={testId}>
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Where the deposited funds are right now: still locked, paid to freelancers, or returned to clients. */
function Distribution({ stats }: { stats: DashboardStats }) {
  const total = stats.totalDeposited;
  const pct = (v: bigint) => (total === BigInt(0) ? 0 : Number((v * BigInt(10_000)) / total) / 100);
  const parts = [
    { label: "Locked", value: stats.totalLocked, tone: "bg-primary" },
    { label: "Released", value: stats.totalReleased, tone: "bg-emerald-600" },
    { label: "Refunded", value: stats.totalRefunded, tone: "bg-stone-400" },
  ];
  return (
    <div className="rounded-lg border bg-card p-4">
      <p className="text-sm font-medium">Where the money is</p>
      <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-secondary" role="img" aria-label="Distribution of deposited funds">
        {parts.map((p) => (
          <div key={p.label} className={cn("h-full", p.tone)} style={{ width: `${pct(p.value)}%` }} />
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-1.5">
            <span className={cn("size-2 rounded-full", p.tone)} aria-hidden />
            {p.label} <span className="tabular text-foreground">{pct(p.value).toFixed(1)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function escrowState(e: EscrowView): { text: string; tone: string } {
  const has = (s: string) => e.milestones.some((m) => m.status === s);
  if (has("Disputed")) return { text: "Dispute open", tone: "text-amber-800" };
  if (e.locked === BigInt(0)) return { text: "Closed", tone: "text-emerald-700" };
  if (has("Submitted")) return { text: "Awaiting approval", tone: "text-primary" };
  return { text: "In progress", tone: "text-muted-foreground" };
}

function EscrowTable({ escrows }: { escrows: EscrowView[] }) {
  if (escrows.length === 0) return <p className="text-sm text-muted-foreground">No escrows yet.</p>;
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full text-sm" data-testid="dashboard-escrows">
        <thead>
          <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
            <th className="px-3 py-2 font-medium">Escrow</th>
            <th className="px-3 py-2 text-right font-medium">Total</th>
            <th className="px-3 py-2 text-right font-medium">Locked</th>
            <th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Released</th>
            <th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Refunded</th>
            <th className="px-3 py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {escrows.map((e) => {
            const s = escrowState(e);
            return (
              <tr key={e.id.toString()} className="border-b last:border-0">
                <td className="px-3 py-2">
                  <Link href={`/escrow/${e.id}`} className="font-medium hover:underline">#{e.id.toString()}</Link>
                </td>
                <td className="px-3 py-2 text-right tabular">{formatUsdc(e.total)}</td>
                <td className="px-3 py-2 text-right tabular">{formatUsdc(e.locked)}</td>
                <td className="hidden px-3 py-2 text-right tabular sm:table-cell">{e.released !== undefined ? formatUsdc(e.released) : "—"}</td>
                <td className="hidden px-3 py-2 text-right tabular sm:table-cell">{e.refunded !== undefined ? formatUsdc(e.refunded) : "—"}</td>
                <td className={cn("px-3 py-2", s.tone)}>{s.text}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function History({ items }: { items: ActivityItem[] }) {
  if (items.length === 0) return <p className="text-sm text-muted-foreground">No activity yet.</p>;
  return (
    <ol className="space-y-3" data-testid="dashboard-history">
      {items.map((i) => {
        const url = explorerTxUrl(i.txHash);
        return (
          <li key={`${i.txHash}-${i.logIndex}`} className="rounded-lg border bg-card px-3 py-2.5 text-sm">
            <p>
              <Link href={`/escrow/${i.escrowId}`} className="font-medium hover:underline">#{i.escrowId.toString()}</Link>{" "}
              <span className="text-muted-foreground">·</span> {describe(i)}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {i.timestamp !== undefined ? formatDate(i.timestamp) : `block ${i.blockNumber}`}
              {url && (
                <>
                  {" · "}
                  <a href={url} target="_blank" rel="noreferrer" className="hover:text-foreground">Basescan</a>
                </>
              )}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

export function Dashboard() {
  const net = useNetwork();
  const [scope, setScope] = useState<DashboardScope>("all");
  const d = useDashboard(scope);
  const needsWallet = scope === "mine" && !net.isConnected;
  const stats = d.stats.data;

  return (
    <ChainGate>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Dashboard</h1>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">
            Funds locked, released and refunded, open disputes, and the full history of every escrow.
          </p>
        </div>
        <div className="inline-flex rounded-lg border bg-card p-0.5 text-sm" role="tablist" aria-label="Scope">
          {(["all", "mine"] as const).map((s) => (
            <button
              key={s}
              role="tab"
              aria-selected={scope === s}
              onClick={() => setScope(s)}
              className={cn(
                "rounded-md px-3 py-1.5 text-muted-foreground transition-colors",
                scope === s && "bg-secondary font-medium text-foreground",
              )}
            >
              {s === "all" ? "All escrows" : "Mine"}
            </button>
          ))}
        </div>
      </div>

      {needsWallet ? (
        <ConnectPrompt body="Connect your wallet to see totals for the escrows where you are client, freelancer or arbiter." />
      ) : d.stats.isError ? (
        <div className="rounded-lg border border-destructive/40 bg-card p-6 text-sm" role="alert">
          <p className="font-medium text-destructive">Couldn’t load the dashboard</p>
          <p className="mt-1 text-muted-foreground">Check the RPC and indexer connection, then retry.</p>
        </div>
      ) : !stats ? (
        <div className="space-y-4" aria-busy="true">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-20" />)}</div>
          <Skeleton className="h-24 w-full" />
        </div>
      ) : (
        <div className="space-y-6">
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="data-source">
            {stats.source === "indexer" ? <Database className="size-3.5" aria-hidden /> : <Radio className="size-3.5" aria-hidden />}
            {stats.source === "indexer"
              ? `Indexed by Ponder · Supabase${stats.indexedBlock !== undefined ? `, up to block ${stats.indexedBlock}` : ""}, plus the newest blocks over RPC`
              : "Read directly from the chain over RPC (no indexer configured or reachable)"}
          </p>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Stat testId="stat-escrows" label="Escrows" value={String(stats.escrowCount)} hint={`${formatUsdc(stats.totalDeposited, { symbol: true })} deposited`} />
            <Stat testId="stat-locked" label="Locked" value={formatUsdc(stats.totalLocked, { symbol: true })} />
            <Stat testId="stat-released" label="Released" value={formatUsdc(stats.totalReleased, { symbol: true })} hint="to freelancers" />
            <Stat testId="stat-refunded" label="Refunded" value={formatUsdc(stats.totalRefunded, { symbol: true })} hint="back to clients" />
            <Stat testId="stat-disputes" label="Disputes" value={`${stats.openDisputes} open`} hint={`${stats.totalDisputes} in total`} />
          </div>

          <Distribution stats={stats} />

          <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
            <section aria-labelledby="escrows-h">
              <h2 id="escrows-h" className="mb-3 text-base font-semibold">{scope === "mine" ? "Your escrows" : "Latest escrows"}</h2>
              {d.escrows.data ? <EscrowTable escrows={d.escrows.data} /> : <Skeleton className="h-40 w-full" />}
            </section>
            <section aria-labelledby="history-h">
              <h2 id="history-h" className="mb-3 text-base font-semibold">History</h2>
              {d.activity.data ? <History items={d.activity.data} /> : <Skeleton className="h-40 w-full" />}
            </section>
          </div>
        </div>
      )}
    </ChainGate>
  );
}
