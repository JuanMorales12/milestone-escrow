import { OPEN_STATUSES, type EscrowView, type MilestoneView, type Role } from "@/lib/data/types";

export interface ActionState {
  /** The role can ever perform this action on this escrow (otherwise the button is not rendered). */
  visible: boolean;
  /** The action is allowed right now. */
  enabled: boolean;
  /** Why it is disabled (shown as helper text). */
  reason?: string;
}

const hidden: ActionState = { visible: false, enabled: false };
const ok: ActionState = { visible: true, enabled: true };
const no = (reason: string): ActionState => ({ visible: true, enabled: false, reason });

export interface MilestoneActions {
  submit: ActionState;
  approve: ActionState;
  dispute: ActionState;
  resolve: ActionState;
}

/** Mirrors the contract's rules so the UI never offers a call that would revert. `now` = chain time. */
export function milestoneActions(
  escrow: Pick<EscrowView, "deadline">,
  milestone: Pick<MilestoneView, "status">,
  roles: readonly Role[],
  now: bigint,
): MilestoneActions {
  const isClient = roles.includes("client");
  const isFreelancer = roles.includes("freelancer");
  const isArbiter = roles.includes("arbiter");
  const beforeDeadline = now <= escrow.deadline;
  const { status } = milestone;

  const submit: ActionState = !isFreelancer
    ? hidden
    : status !== "Pending"
      ? no(status === "Submitted" ? "Already delivered" : "Not available in this state")
      : !beforeDeadline
        ? no("The deadline has passed")
        : ok;

  const approve: ActionState = !isClient
    ? hidden
    : status !== "Submitted"
      ? no(status === "Pending" ? "Waiting for the freelancer's delivery" : "Not available in this state")
      : ok;

  const dispute: ActionState =
    !isClient && !isFreelancer
      ? hidden
      : status !== "Pending" && status !== "Submitted"
        ? no("Only open milestones can be disputed")
        : !beforeDeadline
          ? no("Disputes close at the deadline")
          : ok;

  const resolve: ActionState = !isArbiter ? hidden : status !== "Disputed" ? no("No dispute to resolve") : ok;

  return { submit, approve, dispute, resolve };
}

export interface RefundState extends ActionState {
  /** Funds the client would get back (Pending + Submitted milestones). */
  refundable: bigint;
}

export function refundState(escrow: EscrowView, roles: readonly Role[], now: bigint): RefundState {
  const refundable = escrow.milestones
    .filter((m) => m.status === "Pending" || m.status === "Submitted")
    .reduce((acc, m) => acc + m.amount, BigInt(0));
  if (!roles.includes("client")) return { ...hidden, refundable };
  if (now <= escrow.deadline) return { ...no("Available after the deadline"), refundable };
  if (refundable === BigInt(0)) return { ...no("Nothing left to refund"), refundable };
  return { ...ok, refundable };
}

export function escrowProgress(escrow: EscrowView) {
  const open = escrow.milestones.filter((m) => OPEN_STATUSES.includes(m.status)).length;
  const done = escrow.milestones.length - open;
  const paid = escrow.total - escrow.locked;
  return { open, done, paid, pct: escrow.total === BigInt(0) ? 0 : Number((paid * BigInt(10_000)) / escrow.total) / 100 };
}
