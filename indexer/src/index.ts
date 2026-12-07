import { ponder, type Context } from "ponder:registry";
import { escrow, escrowEvent, milestone } from "ponder:schema";
import {
  MissingStateError,
  applyDisputeOpened,
  applyDisputeResolved,
  applyEscrowCreated,
  applyEscrowRefunded,
  applyMilestoneApproved,
  applyMilestoneRefunded,
  applyMilestoneSubmitted,
  type EventMeta,
} from "./logic";

/**
 * Thin database wiring. All accounting lives in ./logic.ts (unit tested); each handler loads the
 * current rows, runs the pure transition and writes the result back.
 */

const metaOf = (event: {
  block: { number: bigint; timestamp: bigint };
  transaction: { hash: `0x${string}` };
  log: { logIndex: number };
}): EventMeta => ({
  blockNumber: event.block.number,
  timestamp: event.block.timestamp,
  txHash: event.transaction.hash,
  logIndex: event.log.logIndex,
});

ponder.on("MilestoneEscrow:EscrowCreated", async ({ event, context }) => {
  const { escrow: e, milestones, event: row } = applyEscrowCreated(event.args as never, metaOf(event));
  await context.db.insert(escrow).values(e);
  await context.db.insert(milestone).values(milestones);
  await context.db.insert(escrowEvent).values(row);
});

/** Shared loader: both rows must exist or the indexer started from the wrong block. */
async function load(db: Context["db"], escrowId: bigint, index: bigint) {
  const e = await db.find(escrow, { id: escrowId });
  const m = await db.find(milestone, { escrowId, index: Number(index) });
  if (!e) throw new MissingStateError(`escrow ${escrowId}`);
  if (!m) throw new MissingStateError(`milestone ${escrowId}/${index}`);
  return { escrow: e, milestone: m } as Parameters<typeof applyMilestoneApproved>[0];
}

async function save(db: Context["db"], update: ReturnType<typeof applyMilestoneApproved>) {
  await db.update(escrow, { id: update.escrow.id }).set(update.escrow);
  await db
    .update(milestone, { escrowId: update.milestone.escrowId, index: update.milestone.index })
    .set(update.milestone);
  await db.insert(escrowEvent).values(update.event);
}

ponder.on("MilestoneEscrow:MilestoneSubmitted", async ({ event, context }) => {
  const cur = await load(context.db, event.args.escrowId, event.args.index);
  await save(context.db, applyMilestoneSubmitted(cur, { ...event.args, index: Number(event.args.index) }, metaOf(event)));
});

ponder.on("MilestoneEscrow:MilestoneApproved", async ({ event, context }) => {
  const cur = await load(context.db, event.args.escrowId, event.args.index);
  await save(context.db, applyMilestoneApproved(cur, { ...event.args, index: Number(event.args.index) }, metaOf(event)));
});

ponder.on("MilestoneEscrow:DisputeOpened", async ({ event, context }) => {
  const cur = await load(context.db, event.args.escrowId, event.args.index);
  await save(context.db, applyDisputeOpened(cur, { ...event.args, index: Number(event.args.index) }, metaOf(event)));
});

ponder.on("MilestoneEscrow:DisputeResolved", async ({ event, context }) => {
  const cur = await load(context.db, event.args.escrowId, event.args.index);
  await save(
    context.db,
    applyDisputeResolved(
      cur,
      { ...event.args, index: Number(event.args.index), freelancerBps: Number(event.args.freelancerBps) },
      metaOf(event),
    ),
  );
});

ponder.on("MilestoneEscrow:MilestoneRefunded", async ({ event, context }) => {
  const cur = await load(context.db, event.args.escrowId, event.args.index);
  await save(context.db, applyMilestoneRefunded(cur, { ...event.args, index: Number(event.args.index) }, metaOf(event)));
});

ponder.on("MilestoneEscrow:EscrowRefunded", async ({ event, context }) => {
  const e = await context.db.find(escrow, { id: event.args.escrowId });
  if (!e) throw new MissingStateError(`escrow ${event.args.escrowId}`);
  await context.db.insert(escrowEvent).values(applyEscrowRefunded(event.args, metaOf(event)));
});
