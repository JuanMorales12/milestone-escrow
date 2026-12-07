import { cn } from "@/lib/utils";
import type { MilestoneStatus, Role } from "@/lib/data/types";

const styles: Record<MilestoneStatus, string> = {
  Pending: "bg-secondary text-muted-foreground ring-border",
  Submitted: "bg-accent text-accent-foreground ring-primary/20",
  Approved: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  Disputed: "bg-amber-50 text-amber-900 ring-amber-300",
  Resolved: "bg-slate-100 text-slate-700 ring-slate-300",
  Refunded: "bg-secondary text-muted-foreground ring-border",
};

const labels: Record<MilestoneStatus, string> = {
  Pending: "Awaiting delivery",
  Submitted: "Delivered",
  Approved: "Paid",
  Disputed: "In dispute",
  Resolved: "Resolved",
  Refunded: "Refunded",
};

export function StatusBadge({ status, className }: { status: MilestoneStatus; className?: string }) {
  return (
    <span
      data-status={status}
      className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", styles[status], className)}
    >
      {labels[status]}
    </span>
  );
}

export function RoleBadge({ role }: { role: Role }) {
  return (
    <span className="inline-flex items-center rounded-full bg-primary px-2 py-0.5 text-[11px] font-medium capitalize text-primary-foreground">
      {role}
    </span>
  );
}
