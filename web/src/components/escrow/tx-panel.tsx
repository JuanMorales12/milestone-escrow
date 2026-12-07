"use client";

import { AlertCircle, CheckCircle2, ExternalLink, Loader2 } from "lucide-react";
import { useTx } from "@/hooks/use-tx";
import { explorerTxUrl } from "@/lib/config";
import { shortAddress } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const steps = [
  { id: "signing", label: "Confirm in wallet" },
  { id: "pending", label: "Submitted" },
  { id: "confirmed", label: "Confirmed" },
] as const;

/** Live status of the current transaction: wallet signature -> submitted (+ explorer link) -> confirmed. */
export function TxPanel({ className }: { className?: string }) {
  const tx = useTx();
  if (tx.phase === "idle") return null;

  const url = tx.hash ? explorerTxUrl(tx.hash) : undefined;
  const rank = { simulating: 0, signing: 0, pending: 1, confirmed: 2, error: -1, idle: -1 }[tx.phase];

  return (
    <div
      role="status"
      aria-live="polite"
      data-phase={tx.phase}
      className={cn("rounded-lg border bg-card p-4 text-sm", tx.phase === "error" && "border-destructive/40", className)}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="font-medium">{tx.label}</p>
        {tx.phase !== "pending" && tx.phase !== "signing" && tx.phase !== "simulating" && (
          <Button variant="ghost" size="xs" onClick={tx.reset}>Dismiss</Button>
        )}
      </div>

      {tx.phase === "error" && tx.error ? (
        <div className="mt-2 flex gap-2 text-destructive">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <div>
            <p className="font-medium">{tx.error.title}</p>
            <p className="text-destructive/90">{tx.error.description}</p>
          </div>
        </div>
      ) : (
        <ol className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
          {steps.map((s, i) => {
            const done = rank > i || (tx.phase === "confirmed" && i <= 2);
            const active = rank === i && tx.phase !== "confirmed";
            return (
              <li key={s.id} className={cn("flex items-center gap-1.5", done ? "text-emerald-700" : active ? "text-foreground" : "text-muted-foreground")}>
                {done ? <CheckCircle2 className="size-4" /> : active ? <Loader2 className="size-4 animate-spin" /> : <span className="size-4 rounded-full border" />}
                {i === 0 && tx.phase === "simulating" ? "Checking…" : s.label}
              </li>
            );
          })}
        </ol>
      )}

      {tx.hash && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
          Tx <span className="font-mono">{shortAddress(tx.hash, 6)}</span>
          {url && (
            <a className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline" href={url} target="_blank" rel="noreferrer">
              View on Basescan <ExternalLink className="size-3" />
            </a>
          )}
        </p>
      )}
    </div>
  );
}
