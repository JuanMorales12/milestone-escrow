import { ExternalLink } from "lucide-react";
import type { ActivityItem } from "@/lib/data/types";
import { formatUsdc } from "@/lib/amount";
import { explorerTxUrl } from "@/lib/config";
import { formatDate, shortAddress } from "@/lib/format";

export function describe(i: ActivityItem): string {
  const m = i.milestoneIndex !== undefined ? `milestone ${i.milestoneIndex + 1}` : "";
  switch (i.kind) {
    case "EscrowCreated":
      return `Escrow created and funded with ${i.amount !== undefined ? formatUsdc(i.amount, { symbol: true }) : ""}`;
    case "MilestoneSubmitted":
      return `Delivery submitted for ${m}`;
    case "MilestoneApproved":
      return `${m[0].toUpperCase()}${m.slice(1)} approved, ${i.amount !== undefined ? formatUsdc(i.amount, { symbol: true }) : ""} released`;
    case "DisputeOpened":
      return `Dispute opened on ${m}${i.actor ? ` by ${shortAddress(i.actor)}` : ""}`;
    case "DisputeResolved": {
      const split =
        i.amount !== undefined && i.counterAmount !== undefined
          ? `: ${formatUsdc(i.amount, { symbol: true })} to the freelancer, ${formatUsdc(i.counterAmount, { symbol: true })} to the client`
          : "";
      return `Dispute on ${m} resolved by the arbiter${split}`;
    }
    case "MilestoneRefunded":
      return `${m[0].toUpperCase()}${m.slice(1)} refunded to the client`;
    case "EscrowRefunded":
      return `Refund of ${i.amount !== undefined ? formatUsdc(i.amount, { symbol: true }) : ""} sent to the client`;
  }
}

export function ActivityTimeline({ items }: { items: ActivityItem[] }) {
  if (items.length === 0) return <p className="text-sm text-muted-foreground">No activity yet.</p>;
  return (
    <ol className="relative space-y-4 border-l pl-5">
      {[...items].reverse().map((i) => {
        const url = explorerTxUrl(i.txHash);
        return (
          <li key={`${i.txHash}-${i.logIndex}`} className="relative text-sm">
            <span aria-hidden className="absolute -left-[25px] top-1.5 size-2 rounded-full border bg-background" />
            <p>{describe(i)}</p>
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              {i.timestamp !== undefined && <span>{formatDate(i.timestamp)}</span>}
              <span className="font-mono">{shortAddress(i.txHash, 5)}</span>
              {url && (
                <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 hover:text-foreground">
                  Basescan <ExternalLink className="size-3" />
                </a>
              )}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
