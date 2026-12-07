// Cross-checks the indexed read model against the contract's own state (the source of truth).
//   - every escrow: parties, deadline, locked amount, milestone amounts + statuses
//   - global: sum(indexed locked) === contract.totalLocked(token)
// Usage (indexer running): ESCROW_ADDRESS=0x… npm run verify
// Env: PONDER_RPC_URL_31337 | PONDER_RPC_URL_84532 (by PONDER_NETWORK), INDEXER_URL (default http://localhost:42069)
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, http } from "viem";

const here = dirname(fileURLToPath(import.meta.url));
const { abi } = JSON.parse(
  readFileSync(resolve(here, "../../contracts/out/MilestoneEscrow.sol/MilestoneEscrow.json"), "utf8"),
);
const STATUS = ["Pending", "Submitted", "Approved", "Disputed", "Resolved", "Refunded"];

const network = process.env.PONDER_NETWORK ?? "local";
const rpc =
  network === "local"
    ? (process.env.PONDER_RPC_URL_31337 ?? "http://127.0.0.1:8545")
    : (process.env.PONDER_RPC_URL_84532 ?? "https://sepolia.base.org");
const address = process.env.ESCROW_ADDRESS;
if (!address) throw new Error("Set ESCROW_ADDRESS");
const indexerUrl = process.env.INDEXER_URL ?? "http://localhost:42069";

const client = createPublicClient({ transport: http(rpc) });

async function gql(query) {
  const res = await fetch(`${indexerUrl}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query }),
  });
  const body = await res.json();
  if (body.errors) throw new Error(JSON.stringify(body.errors));
  return body.data;
}

const data = await gql(`{
  escrows(limit: 1000) { items { id client freelancer arbiter token deadline locked totalAmount released refunded } }
  milestones(limit: 1000) { items { escrowId index amount status } }
}`);

const count = await client.readContract({ address, abi, functionName: "escrowCount" });
const problems = [];
const check = (label, indexed, chain) => {
  if (String(indexed).toLowerCase() !== String(chain).toLowerCase()) {
    problems.push(`${label}: indexed=${indexed} chain=${chain}`);
  }
};

check("escrow count", data.escrows.items.length, count);

let lockedSum = 0n;
let token;
for (const row of data.escrows.items) {
  const id = BigInt(row.id);
  const [e, ms] = await Promise.all([
    client.readContract({ address, abi, functionName: "getEscrow", args: [id] }),
    client.readContract({ address, abi, functionName: "getMilestones", args: [id] }),
  ]);
  token = e.token;
  lockedSum += BigInt(row.locked);
  check(`#${id} client`, row.client, e.client);
  check(`#${id} freelancer`, row.freelancer, e.freelancer);
  check(`#${id} arbiter`, row.arbiter, e.arbiter);
  check(`#${id} deadline`, row.deadline, e.deadline);
  check(`#${id} locked`, row.locked, e.locked);
  check(`#${id} total`, row.totalAmount, ms.reduce((a, m) => a + m.amount, 0n));
  check(`#${id} conservation (locked + released + refunded = total)`, BigInt(row.locked) + BigInt(row.released) + BigInt(row.refunded), row.totalAmount);
  const indexed = data.milestones.items.filter((m) => m.escrowId === row.id).sort((a, b) => a.index - b.index);
  check(`#${id} milestone count`, indexed.length, ms.length);
  ms.forEach((m, i) => {
    check(`#${id}/${i} amount`, indexed[i]?.amount, m.amount);
    check(`#${id}/${i} status`, indexed[i]?.status, STATUS[m.status]);
  });
}
if (token) {
  const totalLocked = await client.readContract({ address, abi, functionName: "totalLocked", args: [token] });
  check("sum(locked) vs contract.totalLocked", lockedSum, totalLocked);
}

if (problems.length) {
  console.error(`MISMATCH (${problems.length}):\n - ${problems.join("\n - ")}`);
  process.exit(1);
}
console.log(`OK: ${data.escrows.items.length} escrows, ${data.milestones.items.length} milestones match the chain; sum(locked) = ${lockedSum}`);
