// Shared helpers for the local anvil workflow (setup script, e2e tests, screenshots).
// Uses anvil's unlocked dev accounts through JSON-RPC, so no private key is read or stored anywhere.
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, http, parseUnits } from "viem";
import { foundry } from "viem/chains";

const here = dirname(fileURLToPath(import.meta.url));
export const contractsOut = resolve(here, "../../contracts/out");
export const RPC_URL = process.env.LOCAL_RPC_URL ?? "http://127.0.0.1:8545";
export const usdc = (n) => parseUnits(String(n), 6);

export function loadArtifact(file, name) {
  const path = resolve(contractsOut, file, `${name}.json`);
  if (!existsSync(path)) {
    throw new Error(`Missing ${path}. Run: (cd contracts && forge build)`);
  }
  const json = JSON.parse(readFileSync(path, "utf8"));
  return { abi: json.abi, bytecode: json.bytecode.object };
}

export function clients(rpc = RPC_URL) {
  const transport = http(rpc);
  return {
    publicClient: createPublicClient({ chain: foundry, transport }),
    walletFor: (account) => createWalletClient({ chain: foundry, transport, account }),
  };
}

/** Deploys MockUSDC + MilestoneEscrow and funds the first accounts with test USDC. */
export async function deployLocal(rpc = RPC_URL) {
  const { publicClient, walletFor } = clients(rpc);
  let accounts;
  try {
    accounts = await publicClient.request({ method: "eth_accounts" });
  } catch {
    throw new Error(`Can't reach anvil at ${rpc}. Start it first: npm run anvil`);
  }
  const [deployer, client, freelancer, arbiter, stranger] = accounts;
  const wallet = walletFor(deployer);

  const usdcArt = loadArtifact("MockUSDC.sol", "MockUSDC");
  const escrowArt = loadArtifact("MilestoneEscrow.sol", "MilestoneEscrow");

  const usdcHash = await wallet.deployContract({ abi: usdcArt.abi, bytecode: usdcArt.bytecode });
  const usdcRcpt = await publicClient.waitForTransactionReceipt({ hash: usdcHash });
  const escrowHash = await wallet.deployContract({ abi: escrowArt.abi, bytecode: escrowArt.bytecode });
  const escrowRcpt = await publicClient.waitForTransactionReceipt({ hash: escrowHash });

  const usdcAddress = usdcRcpt.contractAddress;
  const escrowAddress = escrowRcpt.contractAddress;

  for (const who of [client, freelancer, arbiter, stranger]) {
    const h = await wallet.writeContract({ address: usdcAddress, abi: usdcArt.abi, functionName: "mint", args: [who, usdc(100_000)] });
    await publicClient.waitForTransactionReceipt({ hash: h });
  }

  return {
    usdcAddress,
    escrowAddress,
    deployBlock: escrowRcpt.blockNumber,
    accounts: { deployer, client, freelancer, arbiter, stranger },
    usdcAbi: usdcArt.abi,
    escrowAbi: escrowArt.abi,
  };
}

async function send(publicClient, wallet, req) {
  const hash = await wallet.writeContract(req);
  return publicClient.waitForTransactionReceipt({ hash });
}

/** Seeds three escrows that cover the interesting UI states. */
export async function seedDemo(ctx, rpc = RPC_URL) {
  const { publicClient, walletFor } = clients(rpc);
  const { accounts, usdcAddress, escrowAddress, usdcAbi, escrowAbi } = ctx;
  const clientW = walletFor(accounts.client);
  const freelancerW = walletFor(accounts.freelancer);
  const latest = await publicClient.getBlock();
  const deadline = (days) => latest.timestamp + BigInt(days * 86_400);

  const create = async (amounts, days, meta) => {
    const total = amounts.reduce((a, b) => a + b, 0n);
    await send(publicClient, clientW, { address: usdcAddress, abi: usdcAbi, functionName: "approve", args: [escrowAddress, total] });
    await send(publicClient, clientW, {
      address: escrowAddress,
      abi: escrowAbi,
      functionName: "createEscrow",
      args: [accounts.freelancer, accounts.arbiter, usdcAddress, amounts, deadline(days), meta],
    });
    return await publicClient.readContract({ address: escrowAddress, abi: escrowAbi, functionName: "escrowCount" });
  };
  const call = (w, functionName, args) => send(publicClient, w, { address: escrowAddress, abi: escrowAbi, functionName, args });

  // 1) Website redesign: one paid, one waiting for approval, one pending.
  const a = await create([usdc(1500), usdc(2500), usdc(3000)], 21, "https://example.com/agreements/website-redesign");
  await call(freelancerW, "submitMilestone", [a, 0n, "https://example.com/deliveries/redesign-wireframes"]);
  await call(clientW, "approveMilestone", [a, 0n]);
  await call(freelancerW, "submitMilestone", [a, 1n, "ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/homepage-build"]);

  // 2) Mobile app audit: a milestone in dispute (the arbiter has work to do).
  const b = await create([usdc(800), usdc(1200)], 30, "https://example.com/agreements/app-audit");
  await call(freelancerW, "submitMilestone", [b, 0n, "https://example.com/deliveries/audit-report-v1"]);
  await call(clientW, "openDispute", [b, 0n]);

  // 3) Fresh escrow: everything pending.
  await create([usdc(500), usdc(500), usdc(1000)], 14, "https://example.com/agreements/logo-pack");
  return { escrows: 3n };
}
