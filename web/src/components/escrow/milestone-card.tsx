"use client";

import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { StatusBadge } from "@/components/escrow/status-badge";
import { useTx } from "@/hooks/use-tx";
import { formatUsdc, splitByBps } from "@/lib/amount";
import { escrowAddress } from "@/lib/config";
import { calls } from "@/lib/calls";
import type { EscrowView, MilestoneView, Role } from "@/lib/data/types";
import { milestoneActions } from "@/lib/permissions";

function toHref(uri: string): string | undefined {
  if (uri.startsWith("ipfs://")) return `https://ipfs.io/ipfs/${uri.slice(7)}`;
  if (/^https?:\/\//i.test(uri)) return uri;
  return undefined;
}

/** Two-click confirm for irreversible actions. */
function ConfirmButton({
  label,
  confirmLabel,
  disabled,
  variant = "default",
  onConfirm,
}: {
  label: string;
  confirmLabel: string;
  disabled: boolean;
  variant?: "default" | "outline" | "destructive";
  onConfirm: () => void;
}) {
  const [armed, setArmed] = useState(false);
  if (!armed) {
    return (
      <Button variant={variant} size="sm" disabled={disabled} onClick={() => setArmed(true)}>
        {label}
      </Button>
    );
  }
  return (
    <span className="inline-flex items-center gap-2">
      <Button
        variant={variant}
        size="sm"
        disabled={disabled}
        onClick={() => {
          setArmed(false);
          onConfirm();
        }}
      >
        {confirmLabel}
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setArmed(false)}>Cancel</Button>
    </span>
  );
}

export function MilestoneCard({
  escrow,
  milestone,
  roles,
  now,
  blockReason,
}: {
  escrow: EscrowView;
  milestone: MilestoneView;
  roles: Role[];
  now: bigint;
  /** Wallet-level reason actions are blocked (not connected / wrong network). */
  blockReason?: string;
}) {
  const tx = useTx();
  const [uri, setUri] = useState("");
  const [pct, setPct] = useState(50);
  const actions = milestoneActions(escrow, milestone, roles, now);
  const locked = tx.busy || !!blockReason;
  const href = milestone.deliveryURI ? toHref(milestone.deliveryURI) : undefined;
  const split = splitByBps(milestone.amount, pct * 100);
  const n = milestone.index + 1;

  return (
    <li data-testid={`milestone-${milestone.index}`} data-status={milestone.status} className="rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid size-7 place-items-center rounded-full bg-secondary text-xs font-medium tabular">{n}</span>
          <div>
            <p className="font-semibold tabular">{formatUsdc(milestone.amount, { symbol: true })}</p>
            <p className="text-xs text-muted-foreground">Milestone {n}</p>
          </div>
        </div>
        <StatusBadge status={milestone.status} />
      </div>

      {milestone.deliveryURI && (
        <p className="mt-3 flex items-center gap-1.5 text-sm">
          <span className="text-muted-foreground">Delivery:</span>
          {href ? (
            <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline">
              <span className="max-w-[28ch] truncate sm:max-w-[48ch]">{milestone.deliveryURI}</span>
              <ExternalLink className="size-3" />
            </a>
          ) : (
            <span className="break-all">{milestone.deliveryURI}</span>
          )}
        </p>
      )}

      {/* Freelancer: submit delivery */}
      {actions.submit.visible && (
        <div className="mt-4 flex flex-wrap items-start gap-2">
          <Input
            aria-label={`Delivery link for milestone ${n}`}
            value={uri}
            onChange={(e) => setUri(e.target.value)}
            placeholder="Link to the delivery notes (ipfs://… or https://…)"
            className="min-w-60 flex-1"
            disabled={!actions.submit.enabled || locked}
          />
          <Button
            size="lg"
            disabled={!actions.submit.enabled || locked || uri.trim() === ""}
            onClick={() =>
              tx.run({
                label: `Submit delivery for milestone ${n}`,
                call: calls.submitMilestone(escrowAddress!, escrow.id, milestone.index, uri.trim()),
                onConfirmed: () => setUri(""),
              })
            }
          >
            Submit delivery
          </Button>
          {!actions.submit.enabled && actions.submit.reason && <p className="basis-full text-xs text-muted-foreground">{actions.submit.reason}</p>}
        </div>
      )}

      {/* Client: approve / parties: dispute */}
      {(milestone.status === "Pending" || milestone.status === "Submitted") && (actions.approve.visible || actions.dispute.visible) && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {actions.approve.visible && (
            <ConfirmButton
              label="Approve and release"
              confirmLabel={`Release ${formatUsdc(milestone.amount)} USDC`}
              disabled={!actions.approve.enabled || locked}
              onConfirm={() =>
                tx.run({
                  label: `Approve milestone ${n}`,
                  call: calls.approveMilestone(escrowAddress!, escrow.id, milestone.index),
                })
              }
            />
          )}
          {actions.dispute.visible && actions.dispute.enabled && (
            <ConfirmButton
              label="Open dispute"
              confirmLabel="Freeze and escalate"
              variant="outline"
              disabled={locked}
              onConfirm={() =>
                tx.run({
                  label: `Open dispute on milestone ${n}`,
                  call: calls.openDispute(escrowAddress!, escrow.id, milestone.index),
                })
              }
            />
          )}
          {(() => {
            const reason = !actions.approve.enabled && actions.approve.visible ? actions.approve.reason : !actions.dispute.enabled && actions.dispute.visible && !actions.approve.visible ? actions.dispute.reason : undefined;
            return reason ? <span className="text-xs text-muted-foreground">{reason}</span> : null;
          })()}
        </div>
      )}

      {/* Arbiter: resolve */}
      {actions.resolve.visible && actions.resolve.enabled && (
        <div className="mt-4 space-y-3 rounded-md bg-amber-50 p-3">
          <p className="text-sm font-medium text-amber-950">This milestone is frozen. Decide how to split it.</p>
          <div className="flex items-center gap-4">
            <span className="w-24 text-xs text-amber-950">Freelancer {pct}%</span>
            <Slider
              aria-label="Freelancer share"
              min={0}
              max={100}
              step={1}
              value={[pct]}
              onValueChange={(v) => setPct(Array.isArray(v) ? v[0] : v)}
              disabled={locked}
            />
            <span className="w-24 text-right text-xs text-amber-950">Client {100 - pct}%</span>
          </div>
          <p className="text-sm tabular text-amber-950" data-testid="split-preview">
            Freelancer receives {formatUsdc(split.freelancer)} USDC · Client receives {formatUsdc(split.client)} USDC
          </p>
          <ConfirmButton
            label="Resolve dispute"
            confirmLabel={`Confirm ${pct}% to freelancer`}
            disabled={locked}
            onConfirm={() =>
              tx.run({
                label: `Resolve milestone ${n} (${pct}% to freelancer)`,
                call: calls.resolveDispute(escrowAddress!, escrow.id, milestone.index, pct * 100),
              })
            }
          />
        </div>
      )}
      {milestone.status === "Disputed" && !actions.resolve.visible && (
        <p className="mt-3 text-sm text-amber-900">Frozen until the arbiter resolves the dispute.</p>
      )}
    </li>
  );
}
